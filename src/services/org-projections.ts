import type { Plugin } from "siyuan";
import { deleteBlock, markedBlockContent, normalizeLuteComparableMarkdown, readMarkedBlocks, upsertMarkedBlock } from "../api/blocks";
import { loadOrgMembershipStore, ORG_MEMBERSHIP_STORAGE_KEY } from "../data/org-membership";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage";
import { buildOrgProjectionTargets, orgProjectionSourceSnapshot, parseOrgProjectionOperationStore } from "../domain/org-projections.ts";
import type { OrgProjectionOperation, OrgProjectionSource, OrgProjectionTarget } from "../domain/org-projections.ts";
import { KernelPermissionError, KernelResponseError, newNodeId } from "../api/client";
import type { ContactsSettings } from "../domain/model";
import { getRoster, invalidateRoster } from "./roster";
import { scanOrganizations } from "./org";
import { withDocLock } from "../libs/lv-notice-kit";

export const ORG_PROJECTION_CHECKPOINT_STORAGE_KEY = "org-projection-checkpoints.json";

export interface OrgProjectionPreviewTarget extends OrgProjectionTarget {
    state: "unchanged" | "missing" | "different" | "unknown";
    existing: Array<{ id: string; markdown: string }> | null;
    message?: string;
    checkpointPending?: boolean;
}

export interface OrgProjectionPreview {
    anchorKey: string;
    sourceSnapshot: string;
    targets: OrgProjectionPreviewTarget[];
}

export interface OrgProjectionRepairResult {
    docId: string;
    retryKey: string;
    status: "applied" | "unchanged" | "failed" | "unknown";
    message?: string;
}

function anchorKey(settings: ContactsSettings): string {
    return JSON.stringify([settings.notebookId, settings.avId, settings.dbBlockId]);
}

async function readSource(plugin: Plugin, settings: ContactsSettings): Promise<OrgProjectionSource> {
    invalidateRoster();
    const [organizations, store, people] = await Promise.all([scanOrganizations(), loadOrgMembershipStore(plugin), getRoster(settings)]);
    return { organizations, memberships: store.memberships, people: people.map((person) => ({ docId: person.docId, name: person.name })) };
}

function projectionComparable(markdown: string, attrName?: string): string {
    return normalizeLuteComparableMarkdown(markedBlockContent(markdown, attrName));
}

function matchesProjection(markdown: string, existing: readonly { markdown: string }[], attrName?: string): boolean {
    if (!markdown) return existing.length === 0;
    const expected = projectionComparable(markdown);
    return existing.length === 1 && projectionComparable(existing[0].markdown, attrName) === expected;
}

/** 仅当每个重复块都与预期等价时才允许自动清理副本；任意异构/手改块交人工。 */
function allProjectionBlocksMatch(markdown: string, existing: readonly { markdown: string }[], attrName?: string): boolean {
    if (!markdown || existing.length === 0) return false;
    const expected = projectionComparable(markdown);
    return existing.every((block) => projectionComparable(block.markdown, attrName) === expected);
}

export async function previewOrganizationProjections(
    plugin: Plugin,
    settings: ContactsSettings,
    docIds?: readonly string[],
): Promise<OrgProjectionPreview> {
    const source = await readSource(plugin, settings);
    const operations = parseOrgProjectionOperationStore(await loadJsonStrict(plugin, ORG_PROJECTION_CHECKPOINT_STORAGE_KEY)).operations;
    const targets = buildOrgProjectionTargets(source);
    const scope = docIds ? new Set(docIds) : null;
    if (scope && [...scope].some((docId) => !targets.some((target) => target.docId === docId))) throw new Error("核对范围含未登记文档，请重新核实组织和人物身份");
    const preview: OrgProjectionPreview = { anchorKey: anchorKey(settings), sourceSnapshot: orgProjectionSourceSnapshot(source), targets: [] };
    for (const target of targets) {
        if (scope && !scope.has(target.docId)) continue;
        if (target.blockers.length) {
            preview.targets.push({ ...target, state: "unknown", existing: null, message: target.blockers.join("；") });
            continue;
        }
        try {
            const existing = await readMarkedBlocks(target.docId, target.attrName);
            const operation = operations.find((entry) => entry.docId === target.docId && entry.attrName === target.attrName);
            // 历史 pending 自愈：规范化回读已与当前预期（或全部重复块等价）时不再阻塞。
            if (operation?.state === "pending" && !matchesProjection(operation.markdown, existing, target.attrName)) {
                const currentMatches = matchesProjection(target.markdown, existing, target.attrName);
                const canonicalMatches = existing.length > 1 && allProjectionBlocksMatch(target.markdown, existing, target.attrName);
                if (!currentMatches && !canonicalMatches) {
                    preview.targets.push({ ...target, state: "unknown", existing: null, checkpointPending: true, message: "原投影请求结果尚未核实，未发送新的修复；请人工核对文档后重新预览" });
                    continue;
                }
            }
            if (existing.length > 1) {
                if (!target.markdown || !allProjectionBlocksMatch(target.markdown, existing, target.attrName)) {
                    preview.targets.push({ ...target, state: "unknown", existing: null, message: "存在多个投影标记且内容不一致或无法确认全部等价；请在文档中人工保留一个正确区块后重试" });
                    continue;
                }
                preview.targets.push({ ...target, state: "different", existing, checkpointPending: operation?.state === "pending" });
                continue;
            }
            preview.targets.push({ ...target, state: matchesProjection(target.markdown, existing, target.attrName) ? "unchanged" : existing.length ? "different" : "missing", existing,
                checkpointPending: operation?.state === "pending" });
        } catch (error) {
            preview.targets.push({ ...target, state: "unknown", existing: null, message: error instanceof Error ? error.message : String(error) });
        }
    }
    if (orgProjectionSourceSnapshot(await readSource(plugin, settings)) !== preview.sourceSnapshot) throw new Error("核对期间组织、成员或人物发生变化，请重新预览；未修复文档");
    return preview;
}

export async function repairOrganizationProjection(
    plugin: Plugin,
    settings: ContactsSettings,
    preview: OrgProjectionPreview,
    retryKey: string,
): Promise<OrgProjectionRepairResult> {
    const proposed = preview.targets.filter((target) => target.retryKey === retryKey);
    if (proposed.length !== 1 || proposed[0].state === "unknown" || proposed[0].existing === null) throw new Error("目标投影尚未唯一核实，未修复");
    const expected = proposed[0];
    return withStoreLock(ORG_MEMBERSHIP_STORAGE_KEY, () => withStoreLock(ORG_PROJECTION_CHECKPOINT_STORAGE_KEY, async () => {
        const source = await readSource(plugin, settings);
        if (preview.anchorKey !== anchorKey(settings) || preview.sourceSnapshot !== orgProjectionSourceSnapshot(source)) throw new Error("来源或锚点已变化，请重新预览；未修复文档");
        const current = buildOrgProjectionTargets(source).find((target) => target.retryKey === retryKey);
        if (!current || current.docId !== expected.docId || current.attrName !== expected.attrName || current.markdown !== expected.markdown || current.blockers.length) throw new Error("目标或预期内容已变化，请重新预览；未修复文档");
        let existing: Array<{ id: string; markdown: string }>;
        try { existing = await readMarkedBlocks(current.docId, current.attrName); }
        catch (error) { return { docId: current.docId, retryKey, status: "unknown", message: error instanceof Error ? error.message : String(error) }; }
        let checkpointStore = parseOrgProjectionOperationStore(await loadJsonStrict(plugin, ORG_PROJECTION_CHECKPOINT_STORAGE_KEY));
        const previous = checkpointStore.operations.find((entry) => entry.docId === current.docId && entry.attrName === current.attrName);
        const saveCheckpoint = async (operation: OrgProjectionOperation): Promise<void> => {
            checkpointStore = parseOrgProjectionOperationStore({ schemaVersion: 1, operations: [
                ...checkpointStore.operations.filter((entry) => entry.docId !== operation.docId || entry.attrName !== operation.attrName), operation,
            ] });
            await saveJsonVerified(plugin, ORG_PROJECTION_CHECKPOINT_STORAGE_KEY, checkpointStore);
        };
        // 已收敛（含重复核实）先于任何基线/删块判断，保证“再次修复”零写入。
        if (matchesProjection(current.markdown, existing, current.attrName)) {
            if (previous?.state === "pending") {
                try { await saveCheckpoint({ ...previous, state: "verified", updatedAt: Date.now() }); }
                catch (error) { return { docId: current.docId, retryKey, status: "unknown", message: `文档已核实，断点收口未知：${error instanceof Error ? error.message : String(error)}` }; }
            }
            return { docId: current.docId, retryKey, status: "unchanged" };
        }
        const canonicalMatchesExisting = existing.length > 1 && allProjectionBlocksMatch(current.markdown, existing, current.attrName);
        const previousMatchesExisting = previous?.state === "pending"
            && (matchesProjection(previous.markdown, existing, current.attrName)
                || (existing.length > 1 && allProjectionBlocksMatch(previous.markdown, existing, current.attrName)));
        if (previous?.state === "pending" && !previousMatchesExisting && !canonicalMatchesExisting) {
            return { docId: current.docId, retryKey, status: "unknown", message: "原修复请求仍未核实，未发送新的更新、追加或删除；请人工核对文档后重新预览" };
        }
        // 基线校验必须先于任何删块：预览后文档一旦变化，宁可交人工也不误删。
        if (JSON.stringify(existing) !== JSON.stringify(expected.existing)) throw new Error("原投影区块在预览后变化，请重新预览；未覆盖新内容");
        if (existing.length > 1) {
            const allMatchCurrent = allProjectionBlocksMatch(current.markdown, existing, current.attrName);
            const allMatchPrevious = previous?.state === "pending"
                && allProjectionBlocksMatch(previous.markdown, existing, current.attrName);
            if (!allMatchCurrent && !allMatchPrevious) {
                // 异构/手改副本无法证明等价：零删块，交人工保留；顺带把历史 pending 收口。
                if (previous?.state === "pending") {
                    try { await saveCheckpoint({ ...previous, state: "rejected", updatedAt: Date.now() }); } catch { /* ignore */ }
                }
                return { docId: current.docId, retryKey, status: "unknown", message: "存在多个投影标记且内容不一致；未删除任何区块，请人工保留一个正确区块后重试" };
            }
            const canonical = existing[0];
            try {
                await withDocLock(current.docId, async () => {
                    for (const duplicate of existing) {
                        if (duplicate.id !== canonical.id) await deleteBlock(duplicate.id);
                    }
                });
            } catch (error) {
                return { docId: current.docId, retryKey, status: "unknown", message: `重复投影清理未完成：${error instanceof Error ? error.message : String(error)}` };
            }
            existing = [{ id: canonical.id, markdown: canonical.markdown }];
        }
        if (matchesProjection(current.markdown, existing, current.attrName)) {
            if (previous?.state === "pending") {
                try { await saveCheckpoint({ ...previous, state: "verified", updatedAt: Date.now() }); }
                catch (error) { return { docId: current.docId, retryKey, status: "unknown", message: `文档已核实，断点收口未知：${error instanceof Error ? error.message : String(error)}` }; }
            }
            return { docId: current.docId, retryKey, status: "unchanged" };
        }
        const operation: OrgProjectionOperation = { id: newNodeId(), docId: current.docId, attrName: current.attrName, markdown: current.markdown, state: "pending", updatedAt: Date.now() };
        try { await saveCheckpoint(operation); }
        catch (error) { return { docId: current.docId, retryKey, status: "unknown", message: `写前断点未核实，内核修复请求尚未发出：${error instanceof Error ? error.message : String(error)}` }; }
        let writeError: unknown;
        let verified: Array<{ id: string; markdown: string }> = [];
        try {
            /* RM4：与正文区块同步/组织名录共用同一文档写锁；锁内先复核基线，
               再写入并立即回读，避免另一处写入在同一文档上穿插后互相覆盖。 */
            await withDocLock(current.docId, async () => {
                const latest = await readMarkedBlocks(current.docId, current.attrName);
                if (JSON.stringify(latest) !== JSON.stringify(existing)) throw new Error("原投影区块在预览后变化，请重新预览；未覆盖新内容");
                await upsertMarkedBlock(current.docId, current.attrName, current.markdown, existing[0]?.id);
                verified = await readMarkedBlocks(current.docId, current.attrName);
            });
        } catch (error) {
            if (error instanceof Error && /预览后变化/.test(error.message)) {
                return { docId: current.docId, retryKey, status: "unknown", message: error.message };
            }
            writeError = error;
            try { verified = await readMarkedBlocks(current.docId, current.attrName); }
            catch { verified = []; }
        }
        try {
            const applied = matchesProjection(current.markdown, verified, current.attrName);
            const rejected = writeError instanceof KernelResponseError || writeError instanceof KernelPermissionError;
            if (applied || rejected) await saveCheckpoint({ ...operation, state: applied ? "verified" : "rejected", updatedAt: Date.now() });
            if (orgProjectionSourceSnapshot(await readSource(plugin, settings)) !== preview.sourceSnapshot) throw new Error("修复期间事实来源已变化，请重新核对当前投影");
            if (applied) return { docId: current.docId, retryKey, status: "applied" };
            return { docId: current.docId, retryKey, status: rejected ? "failed" : "unknown", message: "投影请求已发出，但预期内容尚未核实；请重新预览，未自动重放" };
        } catch (error) {
            return { docId: current.docId, retryKey, status: "unknown", message: error instanceof Error ? error.message : String(error) };
        }
    }));
}

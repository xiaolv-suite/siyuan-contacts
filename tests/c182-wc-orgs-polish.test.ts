/**
 * Wave C / 线 C2 回归守门：组织待升级常用单位、合并重复组织、批量添加与晋升/调岗历史、
 * 图谱居中穿透、亲属/往来/热区/弹窗与 P2 细节收口。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("图谱居中穿透：Workbench → PersonDetail → PersonRelationsTab，并在事件入口支持 centerDocId", () => {
    const wb = read("src/components/Workbench.svelte");
    assert.match(wb, /centerDocId\?: string;/);
    assert.match(wb, /view === "graph" && typeof detail\?\.centerDocId === "string" && detail\.centerDocId/);
    assert.match(wb, /void openGraphPerson\(detail\.centerDocId\)/);
    assert.match(wb, /onOpenGraphPerson=\{openGraphPerson\}/);
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /onOpenGraph=\{onOpenGraphPerson\}/);
    const tab = read("src/components/people/detail/PersonRelationsTab.svelte");
    assert.match(tab, /if \(onOpenGraph\) \{\s*onOpenGraph\(other\.docId\);/);
    assert.match(tab, /centerDocId: other\.docId/);
});

test("组织页：待升级常用单位聚合、人数按人去重、负责人正则收紧、重复组织入口", () => {
    const src = read("src/components/org/OrgsView.svelte");
    assert.match(src, /lvct-orgs-lightweight/);
    assert.match(src, /lightweightGroups/);
    assert.match(src, /orgFacade\.listContacts\.call\(activeOrg\)/);
    assert.match(src, /formalByKey[\s\S]{0,500}formals\.some\(\(org\) => !org\.archived\)/);
    assert.match(src, /archivedOrg/);
    assert.match(src, /wc2_lightweightUpgrade/);
    assert.match(src, /wc2_lightweightRestoreAndUpgrade/);
    assert.match(src, /wc2_lightweightAsHistory/);
    // 总人数按 personDocId 去重而非跨组织累加
    assert.match(src, /const totalActiveMembers = \$derived\.by\(\(\) => \{[\s\S]{0,450}new Set<string>\(\)[\s\S]{0,450}return people\.size;/);
    assert.match(src, /const totalFormerMembers = \$derived\.by\(\(\) => \{[\s\S]{0,450}new Set<string>\(\)[\s\S]{0,450}return people\.size;/);
    // 负责人识别排除助理/副职/实习，不再使用宽泛单字「总」
    assert.match(src, /助理\|实习\|见习\|秘书\|干事\|专员\|协理\|辅助/);
    assert.match(src, /副\(\?:总\|经理\|主管\|总监\|主任\|负责人\|校长\|院长\|会长\|部长\)/);
    assert.match(src, /const isLeaderRole = \(title: string\) => \{[\s\S]{0,350}return \/\(\?:总经理\|经理\|主管\|总监\|主任\|负责人/);
    assert.match(src, /wc2_orgMergeOpenHint/);
    assert.match(src, /onOpenOrgManager\(org\.docId\)/);
});

test("组织管理：batchOperating 纳入 busy/hasDraft/守卫，批量逐条汇总并在 finally 刷新", () => {
    const src = read("src/components/org/OrgManagerDialog.svelte");
    assert.match(src, /const busy = \$derived\(formBusy \|\| recoveryBusy \|\| memberExporting \|\| batchOperating\)/);
    assert.match(src, /const hasDraft = \$derived\(Boolean\([\s\S]{0,900}\|\| batchOperating \|\| batchAddIds\.length > 0 \|\| promotingMemberId \|\| mergeConfirmOpen\)\)/);
    assert.match(src, /const guardedClose = useCloseGuard\(\{[\s\S]{0,120}busy: \(\) => loading \|\| busy/);
    for (const fn of ["batchUpdateStatus", "batchRemoveSelected", "batchAddMembers"]) {
        const start = src.indexOf(`async function ${fn}`);
        assert.ok(start > 0, `${fn} 应存在`);
        const slice = src.slice(start, start + 3200);
        assert.match(slice, /let success = 0;[\s\S]{0,80}let failed = 0;/);
        assert.match(slice, /catch \(error\) \{[\s\S]{0,220}failed \+= 1;/);
        assert.match(slice, /finally \{[\s\S]{0,900}await loadOrgs\(true\)\.catch/);
    }
    assert.match(src, /batchAddMode/);
    assert.match(src, /batchAddCandidates/);
    assert.match(src, /wc2_batchAddSubmit/);
    assert.match(src, /wc2_batchStatusSummary/);
});

test("组织管理：晋升/调岗保留历史（旧职务 former + 新增 active）、合并重复组织带确认与中文回执", () => {
    const src = read("src/components/org/OrgManagerDialog.svelte");
    assert.match(src, /function savePromoteMember/);
    assert.match(src, /await facade\.updateOrganizationMember\(id, \{ status: "former", leftOn \}, snapshot\);/);
    assert.match(src, /await facade\.addOrganizationMember\(currentOrgDocId, snapshot\.personDocId, \{[\s\S]{0,300}status: "active"[\s\S]{0,120}joinedOn,/);
    assert.match(src, /wc2_promoteHint/);
    assert.match(src, /wc2_promoteAction/);
    assert.match(src, /function startMergeDuplicate/);
    assert.match(src, /function executeMergeDuplicate/);
    assert.match(src, /mergeOrganizations\(a, b\)/);
    assert.match(src, /const result = await merge\(sourceDocId, targetDocId\)/);
    assert.match(src, /mergeReceipt = \{/);
    assert.match(src, /wc2_orgMergeReceipt/);
    assert.match(src, /wc2_orgMergeConfirm/);
    assert.match(src, /<OrgOperationRecovery \{facade\} \{i18n\}/);
});

test("组织服务：合并重复组织迁成员并归档副组织；休眠断点人工确认/放弃；轻量归档冲突可选择恢复或历史", () => {
    const writes = read("src/services/organization-writes.ts");
    assert.match(writes, /export async function confirmOrganizationOperationManually/);
    assert.match(writes, /export async function abandonOrganizationOperation/);
    assert.match(writes, /titleState: "verified", markerState: "verified"/);
    assert.match(writes, /saveJsonVerified\(plugin, ORGANIZATION_OPERATIONS_STORAGE_KEY, next\)/);

    const memberWrites = read("src/services/org-member-writes.ts");
    assert.match(memberWrites, /export async function mergeOrganizationsWithProjection/);
    assert.match(memberWrites, /current\.status === "active" && targetActivePersons\.has\(current\.personDocId\)/);
    assert.match(memberWrites, /status: "former",[\s\S]{0,120}leftOn: current\.leftOn \|\| today/);
    assert.match(memberWrites, /await moveOrgMembership\(plugin, current\.id, targetDocId, current\)/);
    assert.match(memberWrites, /convertedToHistory \+= 1/);

    const service = read("src/services/org-service.ts");
    assert.match(service, /async mergeOrganizations\(sourceDocId: string, targetDocId: string\)/);
    assert.match(service, /await archiveOrganization\(sourceDocId\)/);
    assert.match(service, /await refreshOrganizationMemberDocuments\(this\.host\.plugin, settings, result\.docIds\)/);
    assert.match(service, /async confirmOrganizationOperation\(requestId: string\)/);
    assert.match(service, /async abandonOrganizationOperation\(requestId: string\)/);
    assert.match(service, /async upgradeLightweightOrg\(/);

    const lightweight = read("src/services/lightweight-org.ts");
    assert.match(lightweight, /archivedConflict: true/);
    assert.match(lightweight, /options\.restoreArchived[\s\S]{0,200}await restoreOrganization\(matched\.docId\)/);
    assert.match(lightweight, /options\.asHistory[\s\S]{0,200}historyOnly = true/);
    assert.match(lightweight, /status: "former",[\s\S]{0,200}leftOn: options\.leftOn \?\? ""/);
    assert.doesNotMatch(lightweight, /同名正式机构「\$\{matched\.name\}」已归档，请先在组织管理中恢复该机构再升级关联`\)/);
});

test("恢复/双链修复：内部 ID 与 diff 折进高级详情、人工逃生口受守卫、投影一键修复全部安全项", () => {
    const recovery = read("src/components/org/OrgOperationRecovery.svelte");
    assert.match(recovery, /useCloseGuard\(\{ busy: \(\) => busy \|\| actingRequestId !== null/);
    assert.match(recovery, /confirmDialog\(\{/);
    assert.match(recovery, /<details class="lvct-org-recovery__advanced">/);
    assert.match(recovery, /wc2_advancedDetails/);
    assert.match(recovery, /entry\.operation\.requestId/);
    assert.match(recovery, /actManual\(entry\.operation\.requestId, "confirm"\)/);
    assert.match(recovery, /actManual\(entry\.operation\.requestId, "abandon"\)/);
    assert.match(recovery, /wc2_orgRecoveryConfirmMsg/);
    assert.match(recovery, /wc2_orgRecoveryAbandonMsg/);

    const projection = read("src/components/org/OrgProjectionRepair.svelte");
    assert.match(projection, /async function repairAllSafe/);
    assert.match(projection, /for \(const retryKey of keys\)/);
    assert.match(projection, /confirmDialog\(\{/);
    assert.match(projection, /wc2_projectionRepairAll/);
    assert.match(projection, /<details class="lvct-org-projection__details">[\s\S]{0,220}wc2_projectionAdvancedDetails[\s\S]{0,300}<div class="lvct-org-projection__docid">/);
    assert.match(projection, /result\.status === "failed" \|\| result\.status === "unknown"/);
});

test("亲属树谱：中性称谓、完整编辑、查重警告、反向提示；投影错误不再静默吞掉", () => {
    const tree = read("src/components/people/FamilyKinshipTree.svelte");
    assert.match(tree, /wc2_kinshipRoleParentTitle/);
    assert.match(tree, /wc2_kinshipRoleSpouseTitle/);
    assert.match(tree, /wc2_kinshipRoleParentDefault/);
    assert.match(tree, /wc2_kinshipRoleSpouseDefault/);
    assert.doesNotMatch(tree, /defaultLabel: "父亲"/);
    assert.doesNotMatch(tree, /defaultLabel: "妻子"/);
    assert.match(tree, /function startEditNote/);
    assert.match(tree, /function saveEditNote/);
    assert.match(tree, /bind:value=\{editRole\}/);
    assert.match(tree, /bind:value=\{editName\}/);
    assert.match(tree, /bind:value=\{editLinkedDocId\}/);
    assert.match(tree, /bind:value=\{editBirth\}/);
    assert.match(tree, /wc2_kinshipDuplicateWarn/);
    assert.match(tree, /duplicateHit\(/);
    assert.match(tree, /wc2_kinshipReverseHint/);
    assert.match(tree, /wc2_kinshipOpenLinked/);

    const service = read("src/services/kinship-service.ts");
    assert.match(service, /getLastProjectionWarning\(\)/);
    assert.match(service, /console\.warn\("\[LvContacts\] 亲属档案投影同步未完成:", error\)/);
    assert.doesNotMatch(service, /catch \{\s*\/\* 人物页投影受 ManagedSectionUserEditError/);
});

test("人情往来大账本：搜索、新增往来入口与保存、仅当前行忙碌禁用", () => {
    const src = read("src/components/dashboard/ExchangesHubDialog.svelte");
    assert.match(src, /let searchQuery = \$state\(""\)/);
    assert.match(src, /searchQuery\.trim\(\)\.toLowerCase\(\)/);
    assert.match(src, /async function loadRoster/);
    assert.match(src, /async function submitAddExchange/);
    assert.match(src, /await facade\.createPersonExchange\(\{/);
    assert.match(src, /requestId,/);
    assert.match(src, /wc2_exchangesAddBtn/);
    assert.match(src, /wc2_exchangesSearch/);
    assert.match(src, /wc2_exchangesSave/);
    assert.match(src, /let busyRecordIds = \$state<string\[\]>\(\[\]\)/);
    assert.match(src, /disabled=\{busyRecordIds\.includes\(r\.id\) \|\| creating\}/);
    assert.doesNotMatch(src, /disabled=\{Boolean\(busyRecordId\)\}/);
    assert.match(src, /record\.status !== "open" && record\.status !== "settled"/);
});

test("热力图触屏反馈、44px 删除热区、线性图标 fill:none、LvctDialog 隐藏层与并发确认框隔离", () => {
    const heatmap = read("src/components/dashboard/ActivityHeatmap.svelte");
    assert.match(heatmap, /function handleCellPointerDown\(day: HeatmapDay, event: PointerEvent\)/);
    assert.match(heatmap, /if \(event\.pointerType === "mouse"\) return;/);
    assert.match(heatmap, /function handleCellClick\(day: HeatmapDay, event: MouseEvent, canSelect: boolean\)/);
    assert.match(heatmap, /handleCellEnter\(day, event, true\)/);
    assert.match(heatmap, /onpointerdown=\{\(e\) => handleCellPointerDown\(day, e\)\}/);
    assert.match(heatmap, /ontouchstart=\{\(e\) =>/);

    const scss = read("src/index.scss");
    const removeBlock = scss.match(/&__remove\s*\{[\s\S]*?\n    \}/)?.[0] ?? "";
    assert.ok(removeBlock.length > 0);
    assert.match(removeBlock, /width:\s*44px;/);
    assert.match(removeBlock, /height:\s*44px;/);
    assert.match(removeBlock, /min-width:\s*44px;/);
    assert.match(removeBlock, /min-height:\s*44px;/);
    assert.match(removeBlock, /margin:\s*-10px;/);
    assert.match(removeBlock, /background-clip:\s*content-box;/);

    const icon = read("src/components/LvctIcon.svelte");
    assert.match(icon, /<svg[^>]*fill="currentColor"[^>]*>\s*<use xlink:href=\{href\}><\/use>/s);
    assert.match(icon, /fill="none" stroke="currentColor" stroke-width="1\.7"/);
    assert.match(icon, /\.lvct-icon--line,\s*\.lvct-icon--line path\s*\{[\s\S]*?fill:\s*none !important;/);

    const dialog = read("src/components/LvctDialog.svelte");
    assert.match(dialog, /if \(!blocker\.isConnected \|\| blocker\.classList\.contains\("fn__none"\) \|\| blocker\.closest\("\.fn__none, \[hidden\]"\)\) continue;/);
    assert.match(dialog, /if \(previousActive\?\.isConnected\) previousActive\?\.focus\(\);/);
    assert.match(read("src/libs/confirm-dialog.ts"), /data-lv-confirm-owned/);
    assert.match(read("src/libs/confirm-dialog.ts"), /contentMatched/);
    assert.match(read("src/libs/confirm-dialog.ts"), /const before = new Set<HTMLElement>/);
    assert.match(read("src/libs/confirm-dialog.ts"), /const top = contentMatched \?\? candidates\[0\];/);
    assert.match(read("src/libs/confirm-dialog.ts"), /top\.style\.setProperty\("z-index", "var\(--lv-z-confirm, 1350\)", "important"\);/);
});

test("i18n：全部 wc2_* 键在 zh-CN 与 en 同时存在，英文无中文，zh/en 键完全 parity", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json"));
    const en = JSON.parse(read("public/i18n/en.json"));
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
    const keys = new Set<string>();
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
            const full = path.join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (/\.(svelte|ts)$/.test(entry)) {
                for (const match of readFileSync(full, "utf8").matchAll(/wc2_[A-Za-z0-9_]+/g)) keys.add(match[0]);
            }
        }
    };
    walk(path.join(ROOT, "src"));
    assert.ok(keys.size >= 140, `应至少有 140 个 wc2 键，实际 ${keys.size}`);
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺少 ${key}`);
        assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), `en.${key} 不应含中文`);
    }
});

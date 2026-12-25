/**
 * 家谱亲属服务与种子组织调度器 (KinshipService)
 *
 * 核心职责：
 * 1. 种子家庭组织后台自愈调度（scheduleDefaultFamilyInit / cancel / run）；
 * 2. 亲属家庭成员增删查（loadPersonKinships / addPersonKinship / removePersonKinship）；
 * 3. 完整的生命周期防线与 Disposer 级联清理集成，杜绝内存泄露与挂起任务竞争。
 */

import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model";
import type { LifecycleToken } from "../domain/lifecycle";
import type { KinshipMemberItem, KinshipRole } from "../domain/kinship";
import type { ContactSummary } from "../domain/person";
import { addPersonKinship, loadKinshipStore, loadPersonKinships, removePersonKinship } from "../data/kinship";
import { ensureDefaultFamilyOrganization } from "./org";
import type { DataChangeDetail } from "../libs/data-events";

let kinshipPlugin: Plugin | undefined;

export function bindContactKinshipStorage(plugin: Plugin): () => void {
    kinshipPlugin = plugin;
    return () => { if (kinshipPlugin === plugin) kinshipPlugin = undefined; };
}

type ContactKinshipProjectionItem = {
    name: string;
    role: KinshipRole;
    relationLabel?: string;
    linkedDocId?: string;
    note?: string;
};

async function readContactKinshipSnapshot(plugin: Plugin | undefined): Promise<Map<string, ContactKinshipProjectionItem[]> | null | undefined> {
    if (!plugin) return null;
    try {
        const store = await loadKinshipStore(plugin);
        const byDoc = new Map<string, ContactKinshipProjectionItem[]>();
        for (const [docId, list] of Object.entries(store.kinships)) {
            if (!list || list.length === 0) continue;
            byDoc.set(docId, list.map((item) => ({
                name: item.name,
                role: item.role,
                ...(item.relationLabel ? { relationLabel: item.relationLabel } : {}),
                ...(item.linkedDocId ? { linkedDocId: item.linkedDocId } : {}),
                ...(item.note ? { note: item.note } : {}),
            })));
        }
        return byDoc;
    } catch {
        return undefined;
    }
}

function projectContactKinships(
    people: ContactSummary[],
    snapshot: Awaited<ReturnType<typeof readContactKinshipSnapshot>>,
): ContactSummary[] {
    if (snapshot === null || snapshot === undefined) return people;
    return people.map((person) => {
        const members = snapshot.get(person.docId);
        return members && members.length > 0
            ? { ...person, kinshipMembers: [...members] }
            : person;
    });
}

/** 绑定在创建时捕获；每轮读取一次亲属树谱并投影到联系人摘要，供全要素搜索与命中提示消费。 */
export function createContactKinshipProjection(plugin = kinshipPlugin): (people: ContactSummary[]) => Promise<ContactSummary[]> {
    let snapshot: ReturnType<typeof readContactKinshipSnapshot> | undefined;
    return async (people) => projectContactKinships(people, await (snapshot ??= readContactKinshipSnapshot(plugin)));
}

export async function enrichContactKinships(people: ContactSummary[]): Promise<ContactSummary[]> {
    return projectContactKinships(people, await readContactKinshipSnapshot(kinshipPlugin));
}

export interface KinshipHost {
    readonly plugin: Plugin;
    readonly settings: ContactsSettings | null;
    readonly lifecycleToken: LifecycleToken;
    isLifecycleActive(token?: LifecycleToken): boolean;
    getWorkspaceStateKind?(): string;
    emitDataChanged(payload: Omit<DataChangeDetail, "revision">): void;
    syncPersonProfile?: (personDocId: string) => Promise<void>;
}

export class KinshipService {
    private familyInitTimer = 0;
    private familyInitGeneration = 0;
    private inFlightFamilyInit: Promise<void> | null = null;
    private projectionWarning = "";

    constructor(private readonly host: KinshipHost) {}

    /** 最近一次人物档案投影同步失败原因（成功时清空）；供 UI/调用方显式提示，不再静默吞错。 */
    getLastProjectionWarning(): string {
        return this.projectionWarning;
    }

    /** 读取指定人物的家庭亲属列表 */
    async loadPersonKinships(personDocId: string): Promise<KinshipMemberItem[]> {
        return loadPersonKinships(this.host.plugin, personDocId);
    }

    private async syncProfileProjectionSafe(personDocId: string): Promise<void> {
        this.projectionWarning = "";
        if (!personDocId || !this.host.syncPersonProfile) return;
        try {
            await this.host.syncPersonProfile(personDocId);
        } catch (error) {
            this.projectionWarning = error instanceof Error ? error.message : String(error);
            console.warn("[LvContacts] 亲属档案投影同步未完成:", error);
        }
    }

    /** 为指定人物新增或更新亲属成员并派发数据事件，同时安全触发人物页基本档案投影 */
    async addPersonKinship(item: KinshipMemberItem): Promise<KinshipMemberItem[]> {
        const res = await addPersonKinship(this.host.plugin, item);
        await this.syncProfileProjectionSafe(item.personDocId);
        this.host.emitDataChanged({ topics: ["people"], docIds: [item.personDocId] });
        return res;
    }

    /** 移除指定人物的家庭亲属成员并派发数据事件，同时安全触发人物页基本档案投影 */
    async removePersonKinship(personDocId: string, memberId: string): Promise<KinshipMemberItem[]> {
        const res = await removePersonKinship(this.host.plugin, personDocId, memberId);
        await this.syncProfileProjectionSafe(personDocId);
        this.host.emitDataChanged({ topics: ["people"], docIds: [personDocId] });
        return res;
    }

    /**
     * 安排后台延迟初始化“家庭”种子组织（推迟 3000ms 执行）
     * 返回注销/取消函数，可直接入册 DisposerRegistry
     */
    scheduleDefaultFamilyInit(settings: ContactsSettings, delayMs = 3000): () => void {
        this.cancelScheduledFamilyInit();
        const runtimeWindow = (globalThis as {
            window?: { setTimeout?: typeof setTimeout; clearTimeout?: typeof clearTimeout };
        }).window;
        const timerHost = runtimeWindow && typeof runtimeWindow.setTimeout === "function"
            ? runtimeWindow
            : globalThis;
        if (typeof timerHost.setTimeout !== "function") return () => {};

        const scheduledGen = this.familyInitGeneration;
        const onTimer = () => {
            this.familyInitTimer = 0;
            if (
                !this.host.isLifecycleActive() ||
                (this.host.getWorkspaceStateKind && this.host.getWorkspaceStateKind() !== "ready") ||
                this.familyInitGeneration !== scheduledGen
            ) {
                return;
            }
            void this.runDefaultFamilyInit(settings);
        };
        this.familyInitTimer = (timerHost === globalThis
            ? globalThis.setTimeout(onTimer, delayMs)
            : runtimeWindow!.setTimeout!(onTimer, delayMs)) as unknown as number;

        return () => this.cancelScheduledFamilyInit();
    }

    /** 取消当前排队与进行中的种子组织初始化任务 */
    cancelScheduledFamilyInit(): void {
        this.familyInitGeneration += 1;
        if (this.familyInitTimer) {
            const runtimeWindow = (globalThis as {
                window?: { clearTimeout?: typeof clearTimeout };
            }).window;
            globalThis.clearTimeout(this.familyInitTimer as any);
            if (runtimeWindow && typeof runtimeWindow.clearTimeout === "function") {
                runtimeWindow.clearTimeout(this.familyInitTimer as any);
            }
            this.familyInitTimer = 0;
        }
        this.inFlightFamilyInit = null;
    }

    /** 执行种子组织自愈创建（带单飞守卫与生命周期检查） */
    async runDefaultFamilyInit(settings: ContactsSettings): Promise<void> {
        if (this.inFlightFamilyInit) return this.inFlightFamilyInit;

        const currentGen = this.familyInitGeneration;
        const cleanup = () => {
            if (this.familyInitGeneration === currentGen) {
                this.inFlightFamilyInit = null;
            }
        };

        const task = (async () => {
            try {
                if (!this.host.isLifecycleActive() || this.familyInitGeneration !== currentGen) return;
                const result = await ensureDefaultFamilyOrganization(this.host.plugin, settings, {
                    shouldAbort: () => !this.host.isLifecycleActive() || this.familyInitGeneration !== currentGen,
                });
                if (!this.host.isLifecycleActive() || this.familyInitGeneration !== currentGen) return;
                if (result.created && this.host.isLifecycleActive()) {
                    this.host.emitDataChanged({ topics: ["organizations"] });
                }
            } catch (error) {
                console.warn("[LvContacts] 默认组织“家庭”初始化待续做", error);
            } finally {
                cleanup();
            }
        })();

        this.inFlightFamilyInit = task;
        await task;
    }

    /** 释放资源与注销定时器 */
    dispose(): void {
        this.cancelScheduledFamilyInit();
    }
}

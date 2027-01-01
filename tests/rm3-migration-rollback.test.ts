/**
 * RM3：老库「一人一档」迁移快照与失败回滚。
 *
 * 六代合成旧库（G1–G6）逐一预演；注入 Lute 版式规范化与写入中断；
 * 回滚后逐项核对正文、属性、附件引用、JSON 与 R5 手写保护指纹；
 * 预演零写入、重复回滚零新增、回滚后下次保存不误判。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Plugin } from "siyuan";

type RouteResult = { code: number; msg: string; data: unknown };
let transportHandler: (route: string, body: Record<string, unknown>) => Promise<RouteResult> = async () => ({ code: 0, msg: "", data: null });

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    `export function fetchPost(route,body,callback,t,failure){globalThis.__rm3Transport(route,body).then(callback,error=>{if(typeof failure==="function")failure(error);else callback({code:-1,msg:String(error),data:null});});}`
                    + `\nexport function fetchSyncPost(){return {code:0,data:null};}`
                    + `\nexport function getFrontend(){return "desktop";}`
                    + `\nexport class Plugin{constructor(){this.i18n={};this.name="siyuan-contacts";this.eventBus={on(){},off(){}};} addIcons(){} addCommand(){} addTab(){} addTopBar(){return {remove(){}};} async loadData(){return null;} async saveData(){}}`
                    + `\nexport class Dialog{constructor(){this.element={querySelector:()=>null,style:{setProperty(){}}};} destroy(){}}`
                    + `\nexport class Menu{addItem(){} open(){}}`
                    + `\nexport function getActiveEditor(){return null;}`
                    + `\nexport function openTab(){}`
                    + `\nexport function openMobileFileById(){}`,
                ),
            };
        }
        if (specifier.endsWith(".scss") || specifier.endsWith(".css")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20%22%22%3B" };
        }
        if (specifier.endsWith(".svelte")) {
            return { shortCircuit: true, url: "data:text/javascript,export%20default%20class%20MockSvelteComponent%20%7B%7D%3B" };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

Reflect.set(globalThis, "__rm3Transport", (route: string, body: Record<string, unknown>) => transportHandler(route, body));
test.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, "__rm3Transport");
});

const {
    previewOneDocMigration,
    executeOneDocMigration,
    rollbackOneDocMigration,
} = await import("../src/services/one-doc-migration.ts");
const { MIGRATION_BACKUP_KEY, MIGRATION_MANIFEST_KEY } = await import("../src/domain/one-doc-migration.ts");
const {
    PROFILE_SECTION_ATTR,
    PROJECTS_SECTION_ATTR,
    TOPICS_SECTION_ATTR,
    SCRATCHPAD_SECTION_ATTR,
    CADENCE_SECTION_ATTR,
    ITINERARIES_SECTION_ATTR,
    LIFECYCLE_STAGE_SECTION_ATTR,
    ALIASES_SECTION_ATTR,
    RELATIONSHIP_LABELS_SECTION_ATTR,
    REMINDER_DISMISSALS_SECTION_ATTR,
    REGISTRY_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR,
    ANNIVERSARIES_SECTION_ATTR,
    SOCIAL_PREFERENCES_SECTION_ATTR,
    PROMISES_SECTION_ATTR,
    projectsSectionMarkdown,
    computeManagedSectionHash,
    syncProjectsDocSection,
    ManagedSectionUserEditError,
} = await import("../src/services/doc-section.ts");
const { SECTION_HASHES_STORAGE_KEY, loadManagedSectionHashes, sectionHashKey } = await import("../src/data/section-hashes.ts");
const { invalidateRoster } = await import("../src/services/roster.ts");
const { sqlCoalescer } = await import("../src/api/sql-coalescer.ts");
const { loadRelationshipLabelStore } = await import("../src/data/person-relationship-labels.ts");
const { loadReminderDismissalsStrict } = await import("../src/data/reminder-dismissals.ts");
const { loadPersonAliasStore } = await import("../src/data/person-aliases.ts");

const DOC = "20261214000000-per0001";
const DOC2 = "20261214000000-per0002";
const SELF = "20261214000000-self001";
const NB = "20261214000000-nb00001";
const HOST = "20261214000000-host001";
const DB = "20261214000000-db00001";
const AV = "20261214000000-av00001";

interface Block { id: string; rootId: string; attr: string; markdown: string; }
interface PersonFixture { docId: string; itemId: string; name: string; phone?: string; email?: string; group?: string; tags?: string[]; }

function settings() {
    return {
        schemaVersion: 1 as const,
        notebookId: NB,
        notebookName: "人脉",
        hostDocId: HOST,
        dbBlockId: DB,
        avId: AV,
        fieldMap: { phone: "k-phone", email: "k-email", wechat: "k-wechat", group: "k-group", tags: "k-tags" },
    };
}

/** 仅模拟 Lute 回读时确实会发生的纯版式规范化，不触碰正文语义。 */
function normalizeLute(markdown: string): string {
    return markdown
        .replace(/\r\n/g, "\n")
        .replace(/^(#{1,6}[ \t]+[^\n]+)\n(?!\n)/gm, "$1\n\n")
        .replace(/\n{3,}/g, "\n\n")
        .replace(/(?:&lt;|\\<|<)\s*!--\s*(?:id|chk|stage|kind|self|ts|until)\s*:[^\n]*?--\s*(?:&gt;|\\>|>)/gi, "")
        .replace(/(^|[\s：:])#([^\s#<>\n]+)#(?=$|[\s,，。；;])/gm, "$1#$2")
        .replace(/\[([^\]]+)\]\(mailto:\1\)/g, "$1")
        .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, target: string) => target.replace(/^mailto:/, ""))
        .replace(/\\([*()[\]_])/g, "$1")
        .split("\n").map((line) => line.replace(/[ \t]+$/g, "")).join("\n")
        .trim();
}

class Kernel {
    docs = new Map<string, string>();
    blocks = new Map<string, Block>();
    data = new Map<string, unknown>();
    people: PersonFixture[] = [];
    normalizeOnWrite = false;
    failDeleteOnce = false;
    failInsertAttr = "";
    writes: string[] = [];
    inserts: string[] = [];
    deletes: string[] = [];
    attrWrites = 0;
    assetRequests = 0;
    private seq = 0;

    nextId(): string {
        return `20261214000000-blk${String(++this.seq).padStart(4, "0")}`;
    }

    seedDoc(docId: string, ial: string): void {
        this.docs.set(docId, ial);
    }

    seedBlock(docId: string, attr: string, markdown: string): Block {
        const block: Block = { id: this.nextId(), rootId: docId, attr, markdown: this.normalizeOnWrite ? normalizeLute(markdown) : markdown };
        this.blocks.set(block.id, block);
        return block;
    }

    snapshot(): { docs: Map<string, string>; blocks: Map<string, string>; data: Map<string, unknown> } {
        return {
            docs: new Map(this.docs),
            blocks: new Map([...this.blocks.values()].map((block) => [block.id, block.markdown])),
            data: new Map(Object.entries(structuredClone(Object.fromEntries(this.data)))),
        };
    }

    async handle(route: string, body: Record<string, unknown>): Promise<RouteResult> {
        const ok = (data: unknown): RouteResult => ({ code: 0, msg: "", data });
        if (route === "/api/sqlite/flushTransaction") return ok(null);
        if (route.startsWith("/api/asset/")) { this.assetRequests += 1; return ok(null); }
        if (route === "/api/av/renderAttributeView") {
            return ok({
                view: {
                    id: AV,
                    columns: [],
                    rowCount: this.people.length,
                    rows: this.people.map((person) => ({
                        id: person.itemId,
                        cells: [
                            { valueType: "block", value: { keyID: "k-name", type: "block", block: { id: person.docId, content: person.name } } },
                            ...(person.phone ? [{ valueType: "phone", value: { keyID: "k-phone", type: "phone", phone: { content: person.phone } } }] : []),
                            ...(person.email ? [{ valueType: "email", value: { keyID: "k-email", type: "email", email: { content: person.email } } }] : []),
                            ...(person.group ? [{ valueType: "select", value: { keyID: "k-group", type: "select", mSelect: [{ content: person.group }] } }] : []),
                            ...(person.tags?.length ? [{ valueType: "mSelect", value: { keyID: "k-tags", type: "mSelect", mSelect: person.tags.map((content) => ({ content })) } }] : []),
                        ],
                    })),
                },
            });
        }
        if (route === "/api/query/sql") return ok(this.sql(String(body.stmt ?? "")));
        if (route === "/api/attr/setBlockAttrs") return this.setAttrs(body);
        if (route === "/api/attr/getBlockAttrs") {
            const block = this.blocks.get(String(body.id));
            return ok(block ? { [block.attr]: block.attr ? "1" : "" } : {});
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") return this.insertBlock(body);
        if (route === "/api/block/updateBlock") return this.updateBlock(body);
        if (route === "/api/block/deleteBlock") {
            if (this.failDeleteOnce) { this.failDeleteOnce = false; return { code: -1, msg: "模拟回滚删块中断", data: null }; }
            const id = String(body.id);
            if (this.blocks.delete(id)) this.deletes.push(id);
            return ok(null);
        }
        return ok(null);
    }

    private sql(stmt: string): unknown[] {
        if (stmt.includes("FROM blocks WHERE id IN")) {
            const ids = [...stmt.matchAll(/'([^']+)'/g)].map((match) => match[1]);
            return ids.filter((id) => this.docs.has(id)).map((id) => ({ id, ial: this.docs.get(id) ?? "", content: "", updated: "20261214000000", created: "20261214000000" }));
        }
        const docWhere = stmt.match(/WHERE id = '([^']+)' AND type = 'd'/);
        if (docWhere) return this.docs.has(docWhere[1]) ? [{ id: docWhere[1], ial: this.docs.get(docWhere[1]) ?? "" }] : [];
        const single = stmt.match(/SELECT id, markdown FROM blocks WHERE root_id = '([^']+)' AND ial LIKE '%([^="%]+)="%'/);
        if (single) {
            const hit = [...this.blocks.values()].filter((block) => block.rootId === single[1] && block.attr === single[2]).sort((a, b) => a.id.localeCompare(b.id))[0];
            return hit ? [{ id: hit.id, markdown: hit.markdown }] : [];
        }
        // B3：readMarkedBlocksByRoots 使用 keyset 分页（SELECT id, root_id, markdown ... AND id > ... ORDER BY id LIMIT N）
        const multi = stmt.match(/SELECT id, root_id, markdown FROM blocks WHERE root_id IN \(([^)]+)\) AND ial LIKE '%([^="%]+)="%'/);
        if (multi) {
            const roots = new Set([...multi[1].matchAll(/'([^']+)'/g)].map((match) => match[1]));
            const attr = multi[2];
            const afterId = stmt.match(/AND id > '([^']+)'/)?.[1] ?? "";
            const limit = Number(stmt.match(/LIMIT (\d+)/)?.[1] ?? "0");
            let rows = [...this.blocks.values()]
                .filter((block) => roots.has(block.rootId) && block.attr === attr)
                .sort((a, b) => a.id.localeCompare(b.id))
                .map((block) => ({ id: block.id, root_id: block.rootId, markdown: block.markdown }));
            if (afterId) rows = rows.filter((row) => row.id > afterId);
            if (limit > 0) rows = rows.slice(0, limit);
            return rows;
        }
        // B3：findDuplicateMarkedAttrs 使用 keyset 分页（SELECT id, ial FROM blocks WHERE root_id = ... AND ial LIKE '%custom-lvct-%' ...）
        const dup = stmt.match(/SELECT id, ial FROM blocks WHERE root_id = '([^']+)' AND ial LIKE '%custom-lvct-%'/);
        if (dup) {
            const afterId = stmt.match(/AND id > '([^']+)'/)?.[1] ?? "";
            const limit = Number(stmt.match(/LIMIT (\d+)/)?.[1] ?? "0");
            let rows = [...this.blocks.values()]
                .filter((block) => block.rootId === dup[1] && block.attr.startsWith("custom-lvct-"))
                .sort((a, b) => a.id.localeCompare(b.id))
                .map((block) => ({ id: block.id, ial: `{: ${block.attr}="1"}` }));
            if (afterId) rows = rows.filter((row) => row.id > afterId);
            if (limit > 0) rows = rows.slice(0, limit);
            return rows;
        }
        return [];
    }

    private insertBlock(body: Record<string, unknown>): RouteResult {
        const raw = String(body.data ?? "");
        const attr = raw.match(/\{:[^\n]*\b(custom-[a-z0-9-]+)="1"[^\n]*\}\s*$/)?.[1] ?? "";
        const rootId = String(body.parentID ?? "");
        if (this.failInsertAttr && attr === this.failInsertAttr) return { code: -1, msg: "模拟区块写入中断", data: null };
        const bodyOnly = raw.replace(/\n?\{:[^\n]*\}\s*$/, "");
        const id = this.nextId();
        const markdown = this.normalizeOnWrite ? normalizeLute(bodyOnly) : bodyOnly;
        this.blocks.set(id, { id, rootId, attr, markdown });
        this.inserts.push(attr);
        return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "insert" }] }] };
    }

    private updateBlock(body: Record<string, unknown>): RouteResult {
        const id = String(body.id ?? "");
        const block = this.blocks.get(id);
        if (!block) return { code: -1, msg: "区块不存在", data: null };
        const raw = String(body.data ?? "");
        block.markdown = this.normalizeOnWrite ? normalizeLute(raw.replace(/\n?\{:[^\n]*\}\s*$/, "")) : raw.replace(/\n?\{:[^\n]*\}\s*$/, "");
        return { code: 0, msg: "", data: [{ doOperations: [{ id, action: "update" }] }] };
    }

    private setAttrs(body: Record<string, unknown>): RouteResult {
        const id = String(body.id ?? "");
        const attrs = (body.attrs ?? {}) as Record<string, string>;
        this.attrWrites += 1;
        if (this.docs.has(id)) {
            let ial = this.docs.get(id) ?? "";
            for (const [key, value] of Object.entries(attrs)) {
                ial = ial.replace(new RegExp(`\\s*${key}="[^"]*"`, "g"), "");
                if (value) ial = ial.replace(/\}$/, ` ${key}="${value}"}`);
            }
            this.docs.set(id, ial);
            return { code: 0, msg: "", data: null };
        }
        const block = this.blocks.get(id);
        if (block) {
            for (const [key, value] of Object.entries(attrs)) {
                if (key !== block.attr) continue;
                block.attr = value ? key : "";
            }
        }
        return { code: 0, msg: "", data: null };
    }
}

function makePlugin(kernel: Kernel): Plugin {
    return {
        name: "siyuan-contacts",
        i18n: {},
        async loadData(key: string) { return kernel.data.has(key) ? structuredClone(kernel.data.get(key)) : null; },
        async saveData(key: string, value: unknown) { kernel.writes.push(key); kernel.data.set(key, structuredClone(value)); },
    } as unknown as Plugin;
}

function install(kernel: Kernel): void {
    transportHandler = (route, body) => kernel.handle(route, body);
    sqlCoalescer.clearCache();
    invalidateRoster();
}

function moduleRecords(docId: string) {
    return {
        "person-projects.json": { schemaVersion: 1, projects: { [docId]: [{ id: "20261214000000-pj00001", personDocId: docId, title: "联名方案", status: "active", role: "发起人", createdAt: 1, updatedAt: 1 }] } },
        "person-topics.json": { schemaVersion: 1, topics: { [docId]: [{ id: "tp-1", text: "下次聊成都茶馆", createdAt: 1 }] } },
        "gift-ideas.json": { schemaVersion: 1, ideas: { [docId]: [{ id: "gf-1", personDocId: docId, type: "idea", status: "idea", title: "茶礼", createdAt: 1, updatedAt: 1 }] } },
        "person-scratchpads.json": { schemaVersion: 1, notes: { [docId]: [{ id: "sc-1", personDocId: docId, content: "待确认行程", pinned: false, color: "default", createdAt: 1, updatedAt: 1 }] } },
        "person-cadences.json": { schemaVersion: 1, cadences: { [docId]: { days: 14, paused: false } } },
        "person-itineraries.json": { schemaVersion: 1, itineraries: { [docId]: [{ id: "it-1", personDocId: docId, title: "上海拜访", targetDate: "2026-12-20", checklists: [], status: "planned", createdAt: 1, updatedAt: 1 }] } },
        "person-lifecycle-stage.json": { schemaVersion: 1, records: { [docId]: { personDocId: docId, currentStage: "close_ally", history: [{ stage: "close_ally", changedAt: "2026-12-01", timestamp: 1000 }], updatedAt: 1000 } } },
        "person-aliases.json": { schemaVersion: 1, aliases: [{ id: "20261214000000-al00001", personDocId: docId, alias: "小G", createdAt: 1, updatedAt: 1 }], tombstones: [] },
        "self-identity.json": { schemaVersion: 1, selfDocId: SELF, selfItemId: "20261214000000-selfrow", createdAt: "2026-12-01" },
        "person-relationship-labels.json": { schemaVersion: 1, labels: [{ id: "20261214000000-rl00001", selfDocId: SELF, personDocId: docId, labels: ["挚友"], createdAt: 1, updatedAt: 1 }] },
        "reminder-dismissals.json": { schemaVersion: 1, dismissals: [{ personDocId: docId, kind: "stale", until: "2026-12-31" }] },
        "person-registry.json": { schemaVersion: 1, registeredAt: { [docId]: "2026-11-15" } },
        "exchange-records.json": { schemaVersion: 1, records: [{ id: "20261214000000-ex00001", personDocId: docId, kind: "item", direction: "receivable", description: "伴手礼", occurredOn: "2026-11-01", dueOn: "", status: "open", settledOn: "", note: "", createdAt: 1, updatedAt: 1 }] },
        "person-anniversaries.json": { schemaVersion: 1, anniversaries: { [docId]: [{ id: "an-1", personDocId: docId, title: "相识周年", category: "acquaintance", date: "2020-11-01", isLunar: false, createdAt: 1, updatedAt: 1 }] } },
        "person-social-preferences.json": { schemaVersion: 1, preferences: { [docId]: [{ id: "sp-1", personDocId: docId, category: "dietary", content: "不吃香菜", isTaboo: true, createdAt: 1, updatedAt: 1 }] } },
        "person-promises.json": { schemaVersion: 1, promises: { [docId]: [{ id: "pr-1", personDocId: docId, direction: "mine", title: "寄书", promisedOn: "2026-11-01", status: "open", createdAt: 1, updatedAt: 1 }] } },
    };
}

const ALL_SECTION_ATTRS = [
    PROFILE_SECTION_ATTR, PROJECTS_SECTION_ATTR, TOPICS_SECTION_ATTR, SCRATCHPAD_SECTION_ATTR,
    CADENCE_SECTION_ATTR, ITINERARIES_SECTION_ATTR, LIFECYCLE_STAGE_SECTION_ATTR, ALIASES_SECTION_ATTR,
    RELATIONSHIP_LABELS_SECTION_ATTR, REMINDER_DISMISSALS_SECTION_ATTR, REGISTRY_SECTION_ATTR,
    EXCHANGES_SECTION_ATTR, ANNIVERSARIES_SECTION_ATTR, SOCIAL_PREFERENCES_SECTION_ATTR, PROMISES_SECTION_ATTR,
];

interface Generation {
    gen: string;
    kernel: (kernel: Kernel) => void;
}

/** 六代合成旧库：每代只改变与迁移/回滚有关的真实历史形态。 */
const GENERATIONS: Generation[] = [
    {
        gen: "G1 纯 AV（v0.5/0.7）",
        kernel(kernel) {
            kernel.people = [{ docId: DOC, itemId: "item-1", name: "G1 老友", phone: "13800138000", group: "朋友", tags: ["同学"] }];
            kernel.seedDoc(DOC, `{: id="${DOC}"}`);
        },
    },
    {
        gen: "G2 旧备注/旧字段/注释 ID + 附件引用",
        kernel(kernel) {
            kernel.people = [{ docId: DOC, itemId: "item-1", name: "G2 老友", email: "g2@example.com" }];
            kernel.seedDoc(DOC, `{: id="${DOC}" custom-lvct-channels="${encodeURIComponent(JSON.stringify([{ id: "c-1", type: "wechat", label: "微信", value: "g2-wx" }]))}"}`);
            kernel.seedBlock(DOC, PROFILE_SECTION_ATTR, "## 人脉基本档案\n\n- **工作单位**：旧公司 <!-- id:old-profile -->");
            kernel.seedBlock(DOC, "custom-lvct-followups", "## 待办跟进\n- [ ] 旧跟进\n\n![旧名片](assets/legacy-card.png)");
            kernel.data.set("person-projects.json", { schemaVersion: 1, projects: { [DOC]: [{ id: "20261214000000-pj00002", personDocId: DOC, title: "旧项目", status: "active", createdAt: 1, updatedAt: 1 }] } });
        },
    },
    {
        gen: "G3 静态 followups/interactions + custom-lvct-locations（Lute 注入）",
        kernel(kernel) {
            kernel.normalizeOnWrite = true;
            kernel.people = [{ docId: DOC, itemId: "item-1", name: "G3 老友" }];
            const legacy = serializeLocations({ resident: { kind: "resident", provinceName: "北京市", cityName: "北京市" } });
            kernel.seedDoc(DOC, `{: id="${DOC}" custom-lvct-locations="${legacy}"}`);
            kernel.seedBlock(DOC, "custom-lvct-followups", "## 待办跟进\n- [ ] 静态旧跟进\n\n[旧附件](assets/legacy-file.pdf)");
            kernel.data.set("person-topics.json", { schemaVersion: 1, topics: { [DOC]: [{ id: "tp-g3", text: "静态谈资", createdAt: 1 }] } });
            kernel.data.set("person-scratchpads.json", { schemaVersion: 1, notes: { [DOC]: [{ id: "sc-g3", personDocId: DOC, content: "静态便签", pinned: true, createdAt: 1, updatedAt: 1 }] } });
        },
    },
    {
        gen: "G4 旧组织无 affiliationKind",
        kernel(kernel) {
            kernel.people = [{ docId: DOC, itemId: "item-1", name: "G4 老友" }];
            kernel.seedDoc(DOC, `{: id="${DOC}"}`);
            kernel.data.set("org-membership.json", { schemaVersion: 1, memberships: [{ id: "20261214000000-om00001", orgDocId: "20261214000000-org0001", personDocId: DOC, department: "", title: "", joinedOn: "", leftOn: "", status: "active", createdAt: 1, updatedAt: 1 }], tombstones: [] });
            kernel.data.set("person-aliases.json", { schemaVersion: 1, aliases: [{ id: "20261214000000-al00002", personDocId: DOC, alias: "G4 别名", createdAt: 1, updatedAt: 1 }], tombstones: [] });
            kernel.data.set("person-relationship-labels.json", { schemaVersion: 1, labels: [{ id: "20261214000000-rl00002", selfDocId: SELF, personDocId: DOC, labels: ["同事"], createdAt: 1, updatedAt: 1 }] });
            kernel.data.set("self-identity.json", { schemaVersion: 1, selfDocId: SELF, selfItemId: "20261214000000-selfrow", createdAt: "2026-12-01" });
        },
    },
    {
        gen: "G5 15 个 JSON 尚未一文档化",
        kernel(kernel) {
            kernel.people = [{ docId: DOC, itemId: "item-1", name: "G5 老友", phone: "13900139000" }];
            kernel.seedDoc(DOC, `{: id="${DOC}"}`);
            for (const [key, value] of Object.entries(moduleRecords(DOC))) kernel.data.set(key, value);
        },
    },
    {
        gen: "G6 现行 2026.12.28（R5 哈希 + 现有区块）",
        kernel(kernel) {
            kernel.people = [{ docId: DOC, itemId: "item-1", name: "G6 老友" }];
            const locations = serializeLocations({ resident: { kind: "resident", provinceName: "上海市", cityName: "上海市" } });
            kernel.seedDoc(DOC, `{: id="${DOC}" custom-lv-locations="${locations}"}`);
            const projectMd = projectsSectionMarkdown([{ id: "20261214000000-pj00003", personDocId: DOC, title: "现有项目", status: "active", createdAt: 1, updatedAt: 1 }]);
            kernel.seedBlock(DOC, PROJECTS_SECTION_ATTR, projectMd);
            kernel.data.set(SECTION_HASHES_STORAGE_KEY, { schemaVersion: 1, hashes: { [sectionHashKey(DOC, PROJECTS_SECTION_ATTR)]: computeManagedSectionHash(projectMd) } });
            kernel.data.set("person-projects.json", { schemaVersion: 1, projects: { [DOC]: [{ id: "20261214000000-pj00003", personDocId: DOC, title: "现有项目", status: "active", createdAt: 1, updatedAt: 1 }] } });
            kernel.data.set("person-topics.json", { schemaVersion: 1, topics: { [DOC]: [{ id: "tp-g6", text: "待迁移谈资", createdAt: 1 }] } });
            kernel.data.set("person-itineraries.json", { schemaVersion: 1, itineraries: { [DOC]: [{ id: "it-g6", personDocId: DOC, title: "待迁移行程", targetDate: "2026-12-20", checklists: [], status: "planned", createdAt: 1, updatedAt: 1 }] } });
        },
    },
];

function serializeLocations(locations: unknown): string {
    return encodeURIComponent(JSON.stringify(locations));
}

function sectionAttrsOf(kernel: Kernel): string[] {
    return [...new Set([...kernel.blocks.values()].map((block) => block.attr).filter(Boolean))];
}

function dataSnapshot(kernel: Kernel): Map<string, unknown> {
    return new Map(Object.entries(structuredClone(Object.fromEntries(kernel.data))));
}

for (const generation of GENERATIONS) {
    test(`RM3 ${generation.gen}：预演零写入 / 迁移 / 回滚逐项核对 / 重复回滚零新增`, async () => {
        const kernel = new Kernel();
        generation.kernel(kernel);
        install(kernel);
        const plugin = makePlugin(kernel);

        const preexisting = [...kernel.blocks.values()].map((block) => ({ id: block.id, rootId: block.rootId, attr: block.attr, markdown: block.markdown }));
        const originalDocs = new Map(kernel.docs);
        const originalData = dataSnapshot(kernel);
        const writesBefore = kernel.writes.length;

        // 1. 预演：严格零写入、零区块/属性变更。
        const preview = await previewOneDocMigration(plugin, settings());
        assert.equal(kernel.writes.length, writesBefore, "Dry-Run 不得写 plugin data");
        assert.equal(kernel.attrWrites, 0, "Dry-Run 不得写属性");
        assert.equal(kernel.deletes.length, 0, "Dry-Run 不得删块");
        assert.equal(preview.totalPeople, 1);
        assert.equal(preview.pendingCount, 1);

        // 2. 执行迁移。
        const migrated = await executeOneDocMigration(plugin, settings());
        assert.equal(migrated.failed, 0, `迁移失败：${JSON.stringify(migrated.failedDetails)}`);
        assert.equal(migrated.migrated, 1);
        assert.equal(migrated.state, "COMMITTED_SCHEMA_V2");
        const createdSections = sectionAttrsOf(kernel).filter((attr) => !preexisting.some((block) => block.attr === attr));
        assert.ok(createdSections.length > 0, "应至少写入一个迁移区块");

        // 迁移不得改写既有 JSON 事实（managed-section-hashes 由 R5 写入，单独核对）。
        const beforeJson = dataSnapshot(kernel);
        for (const [key, value] of originalData) {
            if (key === MIGRATION_BACKUP_KEY || key === MIGRATION_MANIFEST_KEY || key === SECTION_HASHES_STORAGE_KEY) continue;
            assert.deepEqual(kernel.data.get(key), value, `迁移不得改写 ${key}`);
        }

        // 3. 代际特定故障注入。
        let g6TopicsId = "";
        if (generation.gen.startsWith("G5")) {
            // 模拟迁移后旧 JSON 被清理，只能靠 30 天快照恢复。
            for (const key of Object.keys(moduleRecords(DOC))) {
                if (key === "self-identity.json") continue;
                kernel.data.delete(key);
            }
        }
        if (generation.gen.startsWith("G6")) {
            // 模拟跨端/早期版本丢失 R5 哈希表。
            kernel.data.delete(SECTION_HASHES_STORAGE_KEY);
            const topics = [...kernel.blocks.values()].find((block) => block.attr === TOPICS_SECTION_ATTR);
            assert.ok(topics, "G6 应已迁入谈资区块");
            topics.markdown += "\n- 用户手写补充";
            g6TopicsId = topics.id;
            // 删除失败一次，验证回溯重试收敛。
            kernel.failDeleteOnce = true;
        }

        // 4. 回滚（G6 第一次因注入了删块失败，应 Fail-Closed 且保留未完成清单）。
        if (generation.gen.startsWith("G6")) {
            await assert.rejects(rollbackOneDocMigration(plugin, settings()), /Fail-Closed/);
            const manifest = kernel.data.get(MIGRATION_MANIFEST_KEY) as any;
            assert.notEqual(manifest.state, "ROLLBACK_RESTORED");
        }
        const rollback = await rollbackOneDocMigration(plugin, settings());
        assert.equal(rollback.state, "ROLLBACK_RESTORED");
        assert.ok(rollback.removedBlocksCount >= 0);

        // 5. 正文：迁移新增区块全部移除；既有区块逐字节不变（含附件引用）。
        for (const block of preexisting) {
            const current = kernel.blocks.get(block.id);
            assert.ok(current, `既有区块 ${block.attr} 不得被删除`);
            assert.equal(current.markdown, block.markdown, `既有区块 ${block.attr} 正文不得变更`);
            assert.equal(current.attr, block.attr, `既有区块 ${block.attr} 标记不得变更`);
        }
        for (const attr of createdSections) {
            if (attr === TOPICS_SECTION_ATTR && generation.gen.startsWith("G6")) {
                const preserved = kernel.blocks.get(g6TopicsId);
                assert.ok(preserved, "用户手写区块应保留");
                assert.equal(preserved.attr, "", "用户手写区块应仅剥离迁移标记");
                assert.ok(preserved.markdown.includes("用户手写补充"));
                continue;
            }
            const remains = [...kernel.blocks.values()].filter((block) => block.attr === attr);
            assert.equal(remains.length, 0, `迁移区块 ${attr} 应被回滚移除`);
        }
        assert.equal(kernel.assetRequests, 0, "回滚不得触碰附件资源");

        // 6. 属性：恢复迁移前根属性；旧版 custom-lvct-locations 保留。
        for (const [docId, ial] of originalDocs) {
            assert.equal(kernel.docs.get(docId), ial, `文档 ${docId} 根属性应恢复到迁移前`);
        }

        // 7. JSON：G5 应从快照恢复缺失记录；其余代际保持原样。
        const comparable = (value: unknown) => JSON.parse(JSON.stringify(value));
        if (generation.gen.startsWith("G5")) {
            const payload = (kernel.data.get(MIGRATION_BACKUP_KEY) as any).payload;
            const expectations: Array<[string, unknown, unknown]> = [
                ["person-projects.json", (kernel.data.get("person-projects.json") as any)?.projects?.[DOC], payload.projectsStore.projects[DOC]],
                ["person-topics.json", (kernel.data.get("person-topics.json") as any)?.topics?.[DOC], payload.topicsStore.topics[DOC]],
                ["gift-ideas.json", (kernel.data.get("gift-ideas.json") as any)?.ideas?.[DOC], payload.giftIdeasStore.ideas[DOC]],
                ["person-scratchpads.json", (kernel.data.get("person-scratchpads.json") as any)?.notes?.[DOC], payload.scratchpadStore.notes[DOC]],
                ["person-cadences.json", (kernel.data.get("person-cadences.json") as any)?.cadences?.[DOC], payload.cadencesStore[DOC]],
                ["person-itineraries.json", (kernel.data.get("person-itineraries.json") as any)?.itineraries?.[DOC], payload.itinerariesStore.itineraries[DOC]],
                ["person-lifecycle-stage.json", (kernel.data.get("person-lifecycle-stage.json") as any)?.records?.[DOC], payload.lifecycleStore.records[DOC]],
                ["person-aliases.json", (kernel.data.get("person-aliases.json") as any)?.aliases?.filter((item: any) => item.personDocId === DOC), payload.aliasesStore.aliases.filter((item: any) => item.personDocId === DOC)],
                ["person-relationship-labels.json", (kernel.data.get("person-relationship-labels.json") as any)?.labels?.filter((item: any) => item.personDocId === DOC), payload.relationshipLabelsStore.labels.filter((item: any) => item.personDocId === DOC)],
                ["reminder-dismissals.json", (kernel.data.get("reminder-dismissals.json") as any)?.dismissals?.filter((item: any) => item.personDocId === DOC), payload.dismissalsStore.filter((item: any) => item.personDocId === DOC)],
                ["person-registry.json", (kernel.data.get("person-registry.json") as any)?.registeredAt?.[DOC], payload.registryStore.registeredAt[DOC]],
                ["exchange-records.json", (kernel.data.get("exchange-records.json") as any)?.records?.filter((item: any) => item.personDocId === DOC), payload.exchangesStore.records.filter((item: any) => item.personDocId === DOC)],
                ["person-anniversaries.json", (kernel.data.get("person-anniversaries.json") as any)?.anniversaries?.[DOC], payload.anniversariesStore.anniversaries[DOC]],
                ["person-social-preferences.json", (kernel.data.get("person-social-preferences.json") as any)?.preferences?.[DOC], payload.socialPreferencesStore.preferences[DOC]],
                ["person-promises.json", (kernel.data.get("person-promises.json") as any)?.promises?.[DOC], payload.promisesStore.promises[DOC]],
            ];
            for (const [key, actual, expected] of expectations) {
                assert.ok(actual !== undefined, `回滚应恢复 ${key}`);
                assert.deepEqual(comparable(actual), comparable(expected), `回滚应恢复 ${key}`);
            }
            assert.ok(rollback.restoredJsonRecords >= 12, `应恢复 JSON 记录，实际 ${rollback.restoredJsonRecords}`);
        } else {
            for (const [key, value] of beforeJson) {
                if (key === MIGRATION_BACKUP_KEY || key === MIGRATION_MANIFEST_KEY || key === SECTION_HASHES_STORAGE_KEY) continue;
                assert.deepEqual(comparable(kernel.data.get(key)), comparable(value), `回滚不得改写 ${key}`);
            }
        }

        // 8. 指纹：迁移新增区块不得留下旧指纹；G6 既有区块哈希应还原。
        const hashes = (await loadManagedSectionHashes(plugin)).hashes;
        for (const attr of createdSections) {
            if (attr === TOPICS_SECTION_ATTR && generation.gen.startsWith("G6")) continue;
            assert.equal(hashes[sectionHashKey(DOC, attr)], undefined, `迁移区块 ${attr} 不得遗留指纹`);
        }
        if (generation.gen.startsWith("G6")) {
            const restoredHash = hashes[sectionHashKey(DOC, PROJECTS_SECTION_ATTR)];
            assert.ok(restoredHash, "回滚应还原既有区块的 R5 指纹");
            const projectBlock = [...kernel.blocks.values()].find((block) => block.attr === PROJECTS_SECTION_ATTR);
            assert.equal(restoredHash, computeManagedSectionHash(projectBlock!.markdown));
        }

        // 9. 重复执行：零新增、零写入、零删除。
        const writesAfter = kernel.writes.length;
        const attrsAfter = kernel.attrWrites;
        const deletesAfter = kernel.deletes.length;
        const blocksAfter = new Map([...kernel.blocks.values()].map((block) => [block.id, block.attr + "|" + block.markdown]));
        const again = await rollbackOneDocMigration(plugin, settings());
        assert.equal(again.state, "ROLLBACK_RESTORED");
        assert.equal(again.restoredCount, 0);
        assert.equal(again.removedBlocksCount, 0);
        assert.equal(kernel.writes.length, writesAfter, "重复回滚不得写存储");
        assert.equal(kernel.attrWrites, attrsAfter, "重复回滚不得写属性");
        assert.equal(kernel.deletes.length, deletesAfter, "重复回滚不得删块");
        assert.deepEqual(new Map([...kernel.blocks.values()].map((block) => [block.id, block.attr + "|" + block.markdown])), blocksAfter);

        // 10. 回滚后再次预演仍零写入（JSON 事实仍在，可重新迁移）。
        const previewAgain = await previewOneDocMigration(plugin, settings());
        assert.ok(previewAgain.pendingCount >= 0);
        assert.equal(kernel.writes.length, writesAfter);
    });
}

test("RM3 回滚还原 R5 指纹后，下一次保存不把旧托管区块误判为手改", async () => {
    const kernel = new Kernel();
    GENERATIONS[5].kernel(kernel);
    install(kernel);
    const plugin = makePlugin(kernel);

    const migrated = await executeOneDocMigration(plugin, settings());
    assert.equal(migrated.failed, 0);
    // 模拟迁移后哈希表丢失（跨端/旧版本未带 managed-section-hashes）。
    kernel.data.delete(SECTION_HASHES_STORAGE_KEY);

    const rollback = await rollbackOneDocMigration(plugin, settings());
    assert.equal(rollback.state, "ROLLBACK_RESTORED");
    assert.ok(rollback.restoredSectionHashes >= 1, "回滚应还原既有区块指纹");

    // 下一次正常保存：既有 projects 区块的指纹已恢复，改项目应安全更新而非误判手改。
    try {
        await syncProjectsDocSection(plugin, DOC, {
            strict: true,
            items: [{ id: "20261214000000-pj00004", personDocId: DOC, title: "更新后的项目", status: "active", createdAt: 1, updatedAt: 1 }],
        });
    } catch (error) {
        assert.ok(!(error instanceof ManagedSectionUserEditError), `回滚后下一次保存被误判为手改：${String(error)}`);
        throw error;
    }
});

test("RM3 中断残留：区块已删除但指纹未清理时，重复回滚应清掉孤儿指纹", async () => {
    const kernel = new Kernel();
    GENERATIONS[4].kernel(kernel);
    install(kernel);
    const plugin = makePlugin(kernel);

    const migrated = await executeOneDocMigration(plugin, settings());
    assert.equal(migrated.failed, 0);
    const projectBlock = [...kernel.blocks.values()].find((block) => block.attr === PROJECTS_SECTION_ATTR);
    assert.ok(projectBlock);
    const hashKey = sectionHashKey(DOC, PROJECTS_SECTION_ATTR);
    assert.ok((await loadManagedSectionHashes(plugin)).hashes[hashKey], "迁移落盘应有托管指纹");

    // 模拟删除区块成功、清哈希/写清单前进程中断：区块消失但指纹与完成记录仍在。
    kernel.blocks.delete(projectBlock!.id);
    const manifest = kernel.data.get(MIGRATION_MANIFEST_KEY) as any;
    assert.ok(manifest.completedDocIds[DOC], "中断后仍应保留完成记录供精确回滚");

    const rollback = await rollbackOneDocMigration(plugin, settings());
    assert.equal(rollback.state, "ROLLBACK_RESTORED");
    const hashes = (await loadManagedSectionHashes(plugin)).hashes;
    assert.equal(hashes[hashKey], undefined, "已删除区块的孤儿指纹必须清理");

    const writes = kernel.writes.length;
    const again = await rollbackOneDocMigration(plugin, settings());
    assert.equal(again.restoredCount, 0);
    assert.equal(kernel.writes.length, writes);
});

test("RM3 回滚 JSON 业务键：称谓换 id / 暂缓改 until / 别名冲突均现状优先", async () => {
    const kernel = new Kernel();
    GENERATIONS[4].kernel(kernel);
    install(kernel);
    const plugin = makePlugin(kernel);

    const migrated = await executeOneDocMigration(plugin, settings());
    assert.equal(migrated.failed, 0);

    // 迁移后用户删旧重建：同业务键、新 id/新内容；回滚不得追加旧记录。
    kernel.data.set("person-relationship-labels.json", {
        schemaVersion: 1,
        labels: [{ id: "20261214000000-rl99999", selfDocId: SELF, personDocId: DOC, labels: ["新称谓"], createdAt: 2, updatedAt: 2 }],
    });
    kernel.data.set("reminder-dismissals.json", {
        schemaVersion: 1,
        dismissals: [{ personDocId: DOC, kind: "stale", until: "2027-01-31" }],
    });
    kernel.data.set("person-aliases.json", {
        schemaVersion: 1,
        aliases: [{ id: "20261214000000-al99999", personDocId: DOC, alias: "小G", createdAt: 2, updatedAt: 2 }],
        tombstones: [],
    });

    const rollback = await rollbackOneDocMigration(plugin, settings());
    assert.equal(rollback.state, "ROLLBACK_RESTORED");
    const labels = await loadRelationshipLabelStore(plugin);
    assert.equal(labels.labels.length, 1, "同 selfDocId:personDocId 不得追加旧称谓");
    assert.equal(labels.labels[0].id, "20261214000000-rl99999");
    assert.deepEqual(labels.labels[0].labels, ["新称谓"]);
    const dismissals = await loadReminderDismissalsStrict(plugin);
    assert.equal(dismissals.length, 1, "同 personDocId:kind 不得追加旧暂缓");
    assert.equal(dismissals[0].until, "2027-01-31", "暂缓应保留用户新值");
    const aliases = await loadPersonAliasStore(plugin);
    assert.equal(aliases.aliases.length, 1, "同规范化别名不得追加旧别名");
    assert.equal(aliases.aliases[0].id, "20261214000000-al99999");
});

test("RM3 回滚 JSON 缺字段/非数组：落盘仍保留数组字段", async () => {
    const kernel = new Kernel();
    GENERATIONS[4].kernel(kernel);
    install(kernel);
    const plugin = makePlugin(kernel);

    const migrated = await executeOneDocMigration(plugin, settings());
    assert.equal(migrated.failed, 0);
    kernel.data.set("person-aliases.json", { schemaVersion: 1 });
    kernel.data.set("person-relationship-labels.json", { schemaVersion: 1, labels: {} });
    kernel.data.set("reminder-dismissals.json", { schemaVersion: 1, dismissals: {} });

    const rollback = await rollbackOneDocMigration(plugin, settings());
    assert.equal(rollback.state, "ROLLBACK_RESTORED");
    assert.ok(rollback.restoredJsonRecords >= 3);
    const aliasStore = kernel.data.get("person-aliases.json") as any;
    const labelStore = kernel.data.get("person-relationship-labels.json") as any;
    const dismissalStore = kernel.data.get("reminder-dismissals.json") as any;
    assert.ok(Array.isArray(aliasStore.aliases) && aliasStore.aliases.length === 1, "缺 aliases 字段时应落盘数组并补回旧记录");
    assert.ok(Array.isArray(labelStore.labels) && labelStore.labels.length === 1, "labels 非数组时应替换为数组并补回旧记录");
    assert.ok(Array.isArray(dismissalStore.dismissals) && dismissalStore.dismissals.length === 1, "dismissals 非数组时应替换为数组并补回旧记录");
});

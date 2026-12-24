import { mount, unmount } from "svelte";
import SettingsView from "../../../src/components/SettingsView.svelte";
import { DEFAULT_VIEW_PREFERENCES } from "../../../src/domain/preferences";
import { invalidateRoster } from "../../../src/services/roster";
import { sqlCoalescer } from "../../../src/api/sql-coalescer";
import zhCNMessages from "../../../public/i18n/zh-CN.json" with { type: "json" };

/**
 * RM3 桌面回归：设置页「一人一档」预检 → 迁入 → 30 天回滚 → 重复回滚零新增。
 * 使用隔离内存内核，不访问真实工作区。
 */
export async function runOneDocMigrationRegression({ test, assert, person, settings, kernel, fixture, until, button }) {
    await test("RM3 一人一档：设置页预检→迁入→30天回滚，迁移/回滚结果与零残留", async () => {
        const blocks = new Map();
        const docs = new Map([[person.docId, `{: id="${person.docId}"}`]]);
        let seq = 0;
        const nextId = () => `20261214000000-blk${String(++seq).padStart(4, "0")}`;
        const attrOf = (data) => String(data ?? "").match(/\{:[^\n]*\b(custom-[a-z0-9-]+)="1"[^\n]*\}\s*$/)?.[1] ?? "";
        const bodyOf = (data) => String(data ?? "").replace(/\n?\{:[^\n]*\}\s*$/, "");

        const files = new Map();
        const writes = [];
        const plugin = {
            loadData: async (key) => files.has(key) ? structuredClone(files.get(key)) : "",
            saveData: async (key, value) => { writes.push(key); files.set(key, structuredClone(value)); },
        };
        files.set("person-projects.json", {
            schemaVersion: 1,
            projects: {
                [person.docId]: [{ id: "20261214000000-pj00001", personDocId: person.docId, title: "RM3 UI 项目", status: "active", createdAt: 1, updatedAt: 1 }],
            },
        });

        kernel.handler = async (route, body = {}) => {
            if (route === "/api/sqlite/flushTransaction") return null;
            if (route === "/api/av/renderAttributeView") {
                return {
                    view: {
                        columns: [{ id: "name", name: "姓名", type: "block" }],
                        rowCount: 1,
                        rows: [{ id: person.itemId, cells: [{ valueType: "block", value: { type: "block", keyID: "name", block: { id: person.docId, content: person.name } } }] }],
                    },
                };
            }
            if (route === "/api/query/sql") {
                const stmt = String(body.stmt ?? "");
                if (stmt.includes("FROM blocks WHERE id IN")) {
                    return [...docs.entries()].filter(([id]) => stmt.includes(`'${id}'`)).map(([id, ial]) => ({ id, ial, content: "" }));
                }
                const docWhere = /WHERE id = '([^']+)' AND type = 'd'/.exec(stmt);
                if (docWhere) return docs.has(docWhere[1]) ? [{ id: docWhere[1], ial: docs.get(docWhere[1]) }] : [];
                const single = /SELECT id, markdown FROM blocks WHERE root_id = '([^']+)' AND ial LIKE '%([^="%]+)="%/.exec(stmt);
                if (single) {
                    const hit = [...blocks.values()].find((block) => block.rootId === single[1] && block.attr === single[2]);
                    return hit ? [{ id: hit.id, markdown: hit.markdown }] : [];
                }
                const multi = /SELECT root_id, markdown FROM blocks WHERE root_id IN \(([^)]+)\) AND ial LIKE '%([^="%]+)="%/.exec(stmt);
                if (multi) {
                    const roots = new Set([...multi[1].matchAll(/'([^']+)'/g)].map((match) => match[1]));
                    return [...blocks.values()].filter((block) => roots.has(block.rootId) && block.attr === multi[2]).map((block) => ({ root_id: block.rootId, markdown: block.markdown }));
                }
                return [];
            }
            if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
                const attr = attrOf(body.data);
                const id = nextId();
                blocks.set(id, { id, rootId: String(body.parentID ?? ""), attr, markdown: bodyOf(body.data) });
                return [{ doOperations: [{ id, action: "insert" }] }];
            }
            if (route === "/api/block/updateBlock") {
                const block = blocks.get(String(body.id));
                if (block) block.markdown = bodyOf(body.data);
                return [{ doOperations: [{ id: body.id, action: "update" }] }];
            }
            if (route === "/api/block/deleteBlock") {
                blocks.delete(String(body.id));
                return null;
            }
            if (route === "/api/attr/setBlockAttrs") {
                const id = String(body.id);
                const attrs = body.attrs ?? {};
                if (docs.has(id)) {
                    let ial = docs.get(id);
                    for (const [key, value] of Object.entries(attrs)) {
                        ial = ial.replace(new RegExp(`\\s*${key}="[^"]*"`, "g"), "");
                        if (value) ial = ial.replace(/\}$/, ` ${key}="${value}"}`);
                    }
                    docs.set(id, ial);
                } else {
                    const block = blocks.get(id);
                    if (block && Object.prototype.hasOwnProperty.call(attrs, block.attr)) block.attr = attrs[block.attr] ? block.attr : "";
                }
                return null;
            }
            if (route === "/api/attr/getBlockAttrs") {
                const block = blocks.get(String(body.id));
                return block ? { [block.attr]: block.attr ? "1" : "" } : {};
            }
            throw new Error(`RM3 UI 回归未声明内核请求：${route}`);
        };
        sqlCoalescer.clearCache();
        invalidateRoster();

        const component = mount(SettingsView, { target: fixture, props: {
        i18n: zhCNMessages,
            settings,
            preferences: DEFAULT_VIEW_PREFERENCES,
            facade: {
                ...plugin,
                checkSettingsHealth: async () => ({ ok: true, issues: [] }),
                loadExportSummary: async () => ({ people: 1, interactions: 0 }),
                loadReminderDismissals: async () => [],
                previewMigrationImport: async () => [],
                importMigrationBundle: async () => {},
            },
            onSettingsUpdated() {},
            onPreferencesUpdated() {},
            onBack() {},
        } });
        try {
            button("数据与字段").click();
            await until(() => fixture.querySelector('[data-testid="one-doc-migration-panel"]'), "未显示一人一档迁移面板");

            button("预检待迁数据").click();
            await until(() => fixture.textContent.includes("待迁入 1 篇文档"), "预检未显示待迁入 1 篇");
            assert(blocks.size === 0, "预检产生区块写入");
            assert(!files.has("migration-manifest.json") && !files.has("legacy-one-doc.migrated.bak"), "预检产生存储写入");

            button("一键迁入一人一档").click();
            await until(() => fixture.textContent.includes("迁移完成：已迁入 1 篇"), "迁移结果未显示");
            assert(blocks.size === 1, "迁移未落盘受控区块");
            assert(files.has("legacy-one-doc.migrated.bak"), "迁移未生成 30 天备份");
            assert(files.get("person-projects.json")?.projects?.[person.docId]?.length === 1, "迁移改写了旧 JSON");

            button("30 天备份回滚").click();
            await until(() => fixture.textContent.includes("已回滚 1 篇人物设置、移除 1 个迁移块"), "回滚结果未显示");
            assert(blocks.size === 0, "回滚后仍有迁移区块残留");
            const manifest = files.get("migration-manifest.json");
            assert(manifest?.state === "ROLLBACK_RESTORED", "回滚状态未落盘");
            assert(Object.keys(manifest.completedDocIds ?? {}).length === 0 && Object.keys(manifest.partialDocIds ?? {}).length === 0, "回滚后清单仍有完成/部分记录");
            const hashes = files.get("managed-section-hashes.json")?.hashes ?? {};
            assert(Object.keys(hashes).length === 0, "回滚后仍残留托管指纹");
            assert(!String(docs.get(person.docId)).includes("custom-lv-locations"), "回滚后仍残留迁移属性");

            const writesBefore = writes.length;
            button("30 天备份回滚").click();
            await until(() => fixture.textContent.includes("已回滚 0 篇人物设置、移除 0 个迁移块"), "重复回滚未显示零新增");
            assert(writes.length === writesBefore, "重复回滚仍写存储");
            assert(blocks.size === 0, "重复回滚产生区块残留");
        } finally {
            await unmount(component);
            invalidateRoster();
            kernel.handler = async (route) => {
                if (route === "/api/av/renderAttributeView") return { view: { columns: [], rowCount: 1, rows: [] } };
                throw new Error(`RM3 UI 回归结束后不允许请求 ${route}`);
            };
        }
    });
}

import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import ts from "typescript";
import { serializeOccupationsAttr, type PersonOccupation } from "../src/domain/occupations.ts";

const stubUrl = "data:text/javascript," + encodeURIComponent(`
export function fetchPost(route, body, cb, _t, fail) {
  Promise.resolve().then(() => globalThis.__occKernel(route, body)).then(
    (data) => cb({ code: 0, msg: "", data }),
    (err) => fail ? fail(err) : cb({ code: -1, msg: String(err?.message ?? err), data: null })
  );
}
export function getFrontend() { return "desktop"; }
export const platformUtils = {};
`);
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { shortCircuit: true, url: stubUrl };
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
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

const DOC_ID = "20260101000001-aaaaaaa";
const state: { ial: string; writes: Array<{ id: string; attrs: Record<string, string> }>; dropWrite: boolean; failReadback: boolean } = {
    ial: "", writes: [], dropWrite: false, failReadback: false,
};
(globalThis as any).__occKernel = async (route: string, body: any) => {
    if (route === "/api/attr/setBlockAttrs") {
        state.writes.push({ id: body.id, attrs: { ...body.attrs } });
        if (!state.dropWrite) {
            const entries = Object.entries(body.attrs as Record<string, string>).map(([key, value]) => `${key}="${value}"`).join(" ");
            state.ial = entries ? `{: ${entries} }` : "";
        }
        return null;
    }
    if (route === "/api/sqlite/flushTransaction") return null;
    if (route === "/api/query/sql") {
        if (state.failReadback) throw new Error("读取失败");
        const stmt = String(body?.stmt ?? "");
        const idMatch = /id\s*=\s*'([^']+)'/.exec(stmt) ?? (/id IN \(/.test(stmt) ? /'([^']+)'/.exec(stmt) : null);
        if (idMatch?.[1] === DOC_ID) {
            return [{ id: DOC_ID, ial: state.ial, content: "李师傅", updated: "", created: "" }];
        }
        return [];
    }
    return null;
};

test("职业／技能存储：写入→回读核验、同值零写、非法输入零写、回读不收敛/读取失败报错不重发", async () => {
    const { loadPersonOccupations, savePersonOccupations } = await import("../src/services/occupations.ts");
    assert.deepEqual(await loadPersonOccupations(DOC_ID), []);

    const items: PersonOccupation[] = [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "电工", kind: "skill", level: "know", note: "家装电路" },
        { name: "杀猪匠", kind: "job", level: "main" },
    ];
    const saved = await savePersonOccupations(DOC_ID, items);
    assert.deepEqual(saved, items);
    assert.equal(state.writes.length, 1);
    assert.equal(state.writes[0].attrs["custom-lv-occupations"], serializeOccupationsAttr(items));
    assert.deepEqual(await loadPersonOccupations(DOC_ID), items);

    // 相同内容零写入
    await savePersonOccupations(DOC_ID, items.map((item) => ({ ...item })));
    assert.equal(state.writes.length, 1);

    // 写前严格校验：空名 / 超 20 条 / 非法 level 零写入
    await assert.rejects(() => savePersonOccupations(DOC_ID, [{ name: "", kind: "job" }]), /名称不能为空/);
    await assert.rejects(() => savePersonOccupations(DOC_ID, Array.from({ length: 21 }, (_, i) => ({ name: `职业${i}`, kind: "job" as const }))), /最多 20 条/);
    await assert.rejects(() => savePersonOccupations(DOC_ID, [{ name: "电工", kind: "job", level: "god" as any }]), /取值无效/);
    assert.equal(state.writes.length, 1);

    // 写后回读不收敛 → 明确报错（不静默成功、不重发）
    state.dropWrite = true;
    await assert.rejects(() => savePersonOccupations(DOC_ID, [...items, { name: "摄影", kind: "skill", level: "skilled" }]), /回读尚未收敛/);
    assert.equal(state.writes.length, 2);
    state.dropWrite = false;
    state.ial = serializeOccupationsAttr(items).length ? `{: custom-lv-occupations="${serializeOccupationsAttr(items)}" }` : "";

    // 写已被接受但回读失败 → 抛错；只写一次，不自动重试
    state.failReadback = true;
    await assert.rejects(() => savePersonOccupations(DOC_ID, [{ name: "水泥销售", kind: "job", level: "main" }]));
    assert.equal(state.writes.length, 3);
    state.failReadback = false;

    // 清空为合法空列表，属性清空且回读为 []
    state.ial = `{: custom-lv-occupations="${serializeOccupationsAttr([{ name: "水泥销售", kind: "job", level: "main" }])}" }`;
    assert.deepEqual(await savePersonOccupations(DOC_ID, []), []);
    assert.equal(state.writes.at(-1)?.attrs["custom-lv-occupations"], "", "清空时写入空属性串");
    assert.deepEqual(await loadPersonOccupations(DOC_ID), []);

    // 坏属性容错为空，不阻断读取
    state.ial = `{: custom-lv-occupations="bad-value" }`;
    assert.deepEqual(await loadPersonOccupations(DOC_ID), []);
    await assert.rejects(() => loadPersonOccupations("bad-id"), /人物文档 ID 无效/);
});

test("职业详情读取入口（复核 P2）：PersonDetail 打开编辑器前先经 onLoadOccupations 新鲜读取，失败禁止以空态打开覆盖；Workbench 接线", () => {
    const detail = readFileSync("src/components/people/PersonDetail.svelte", "utf8");
    const workbench = readFileSync("src/components/Workbench.svelte", "utf8");
    assert.match(detail, /onLoadOccupations\?: \(personDocId: string\) => Promise<PersonOccupation\[\]>/);
    assert.match(detail, /async function openOccupationEditor\(\)[\s\S]*await loadOccupations\(\)[\s\S]*if \(!detailAlive \|\| !ok\) return;[\s\S]*occupationEditorOpen = true;/);
    assert.match(detail, /职业／技能读取失败，禁止编辑/);
    assert.match(detail, /void loadOccupations\(\);/, "详情挂载时显式读取 IAL 职业");
    assert.match(workbench, /onLoadOccupations=\{facade\.loadPersonOccupations \? \(docId\) => facade\.loadPersonOccupations!\(docId\) : undefined\}/);
    assert.match(workbench, /onSaveOccupations=\{facade\.savePersonOccupations \? \(docId, items\) => facade\.savePersonOccupations!\(docId, items\) : undefined\}/);
});

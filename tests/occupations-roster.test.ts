import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import ts from "typescript";
import { serializeOccupationsAttr } from "../src/domain/occupations.ts";

test("名册投影：custom-lv-occupations 批量 SQL 含 LIKE，IAL 属性解析并容错坏值", async () => {
    const rosterSrc = readFileSync("src/services/roster.ts", "utf8");
    assert.ok((rosterSrc.match(/ial LIKE '%\$\{OCCUPATIONS_ATTR\}%'/g) ?? []).length === 2, "两条批量 SQL 均包含职业属性 LIKE 过滤");

    const siyuanStub = "data:text/javascript," + encodeURIComponent(
        "export function fetchPost(route, body, cb, _t, fail) { globalThis.__lvctMapFetch?.(route, body).then(cb, fail); }",
    );
    registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "siyuan") return { shortCircuit: true, url: siyuanStub };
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
    const { parseLocationsAndChannelsFromRows } = await import("../src/services/roster.ts");
    const encoded = serializeOccupationsAttr([
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "摄影", kind: "skill", level: "skilled", note: "婚礼跟拍" },
    ]);
    const rows = [
        { id: "20260101000001-aaaaaaa", ial: `{: custom-lv-occupations="${encoded.replace(/&/g, "&amp;")}"}` },
        { id: "20260101000002-bbbbbbb", ial: `{: custom-lv-occupations="bad-value"}` },
        { id: "20260101000003-ccccccc", ial: `{: custom-lv-occupations=""}` },
    ];
    const projected = new Map<string, any>();
    parseLocationsAndChannelsFromRows(rows, projected);
    assert.deepEqual(projected.get("20260101000001-aaaaaaa")?.occupations, [
        { name: "泥瓦工", kind: "job", level: "main" },
        { name: "摄影", kind: "skill", level: "skilled", note: "婚礼跟拍" },
    ]);
    assert.equal(projected.get("20260101000002-bbbbbbb")?.occupations, undefined);
    assert.equal(projected.get("20260101000003-ccccccc")?.occupations, undefined);
});

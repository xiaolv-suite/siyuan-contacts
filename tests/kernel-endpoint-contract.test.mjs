// T-W4-07 PR4：把小驴人脉对内核端点的假设钉在共享内核端点契约上。
// 共享契约事实源：根仓 xiaolv-ecosystem-workspace/rules/kernel-endpoint-contract.json
// （schema: xiaolv-kernel-endpoint-contract/v1）；本仓 tests/fixtures/siyuan-api-contract.json
// 是该契约的封条快照（endpoints 与 subsetSha256 逐字节一致）。
// 共享契约读取优先级：XIAOLV_KERNEL_CONTRACT_FILE > monorepo 根仓相对路径 > 仓内封条快照。
// 找到根仓 scripts/api-contract-probe.mjs 时直接复用根仓导出函数；独立 CI 无根仓
// checkout 时回退到 scripts/kernel-contract-probe.cjs 的同口径纯函数副本。
// 边界声明：本门禁只保证“与共享契约 / 上游 3.9.0 契约快照一致”，不保证与用户运行时内核一致；
// 运行时真值以实测为准；本仓既有 tests/kernel-contract.test.ts / api-client-transport.test.ts 继续保留。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const FIXTURE_PATH = path.join(ROOT, "tests/fixtures/siyuan-api-contract.json");
const localProbe = require("../scripts/kernel-contract-probe.cjs");

const fixture = localProbe.loadKernelEndpointContract(FIXTURE_PATH);
const byPath = new Map(fixture.endpoints.map((e) => [e.path, e]));

async function importRootProbeIfAvailable(contractPath) {
    // 标准布局：<root>/rules/kernel-endpoint-contract.json 与 <root>/scripts/api-contract-probe.mjs。
    if (path.basename(contractPath) !== "kernel-endpoint-contract.json") return null;
    const repoRoot = path.dirname(path.dirname(contractPath));
    const probePath = path.join(repoRoot, "scripts", "api-contract-probe.mjs");
    if (!fs.existsSync(probePath)) return null;
    try {
        const mod = await import(pathToFileURL(probePath).href);
        const required = [
            "loadKernelEndpointContract",
            "verifyKernelEndpointContract",
            "computeKernelContractSubsetSha256",
            "compareKernelContractWithSchema",
        ];
        if (required.every((name) => typeof mod[name] === "function")) {
            return { ...mod, sourcePath: probePath };
        }
    } catch {
        // 根仓探针不可用（例如依赖缺失）时回退到本地同口径副本，不阻断独立 CI。
    }
    return null;
}

const ready = (async () => {
    const sharedPath = localProbe.resolveKernelContractPath({ root: ROOT });
    const rootProbe = await importRootProbeIfAvailable(sharedPath);
    const probe = rootProbe || { ...localProbe, sourcePath: path.join(ROOT, "scripts/kernel-contract-probe.cjs") };
    const sharedContract = probe.loadKernelEndpointContract(sharedPath);
    return { sharedPath, probe, sharedContract };
})();

function scanApiLiterals() {
    const found = new Map();
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) { walk(full); continue; }
            if (!/\.(ts|js|mjs|cjs|svelte)$/.test(entry.name)) continue;
            const text = fs.readFileSync(full, "utf8");
            for (const match of text.matchAll(/["'`](\/api\/[A-Za-z0-9\-/]+)["'`]/g)) {
                const literal = match[1];
                if (!found.has(literal)) found.set(literal, new Set());
                found.get(literal).add(path.relative(ROOT, full).replace(/\\/g, "/"));
            }
        }
    };
    walk(SRC);
    return found;
}

// ── 0. 共享契约快照与根仓规则一致（CI 可无根仓，用仓内快照 + 封条复算） ──
test("shared kernel endpoint contract snapshot conforms to root schema and seal", async () => {
    const { probe, sharedContract, sharedPath } = await ready;

    assert.equal(probe.verifyKernelEndpointContract(fixture).ok, true);
    assert.equal(fixture.schema, localProbe.KERNEL_ENDPOINT_CONTRACT_SCHEMA);
    assert.equal(fixture.source.repo, "siyuan-note/siyuan");
    assert.equal(fixture.source.kernelVersion, "3.9.0");
    assert.match(fixture.source.retrievedAt, /^\d{4}-\d{2}-\d{2}$/,
        "fixture 必须记录快照取回日期");
    assert.equal(fixture.promotedFrom.repo, "siyuan-speed-switch");
    assert.equal(fixture.promotedFrom.path, "tests/fixtures/siyuan-api-contract.json");
    assert.equal(fixture.endpoints.length, 39);
    assert.equal(fixture.nonKernel.length, 4);
    assert.equal(
        localProbe.computeKernelContractSubsetSha256(fixture.endpoints),
        fixture.source.subsetSha256,
        "fixture 被手改过；请从根仓 rules/kernel-endpoint-contract.json 同步快照");

    // 根仓覆盖或 monorepo 相对路径读取到的共享契约必须与本地封条快照逐字段一致。
    assert.ok(sharedPath);
    assert.equal(sharedContract.schema, localProbe.KERNEL_ENDPOINT_CONTRACT_SCHEMA);
    assert.equal(
        probe.computeKernelContractSubsetSha256(sharedContract.endpoints),
        sharedContract.source.subsetSha256,
        `${sharedPath} 的 subsetSha256 封条不一致`);
    assert.equal(sharedContract.source.subsetSha256, fixture.source.subsetSha256,
        `共享契约 ${sharedPath} 与本地快照漂移，请同步 tests/fixtures/siyuan-api-contract.json`);
    assert.deepEqual(sharedContract.endpoints, fixture.endpoints,
        "本地快照 endpoints 必须与共享契约逐字段一致");
    assert.deepEqual(sharedContract.nonKernel, fixture.nonKernel,
        "本地快照 nonKernel 必须与共享契约一致");

    // 防手改负向：篡改 endpoint 字段后封条校验失败
    const tampered = structuredClone(fixture);
    tampered.endpoints[0].method = "GET";
    const verdict = probe.verifyKernelEndpointContract(tampered);
    assert.equal(verdict.ok, false);
    assert.ok(verdict.issues.some((issue) => /fixture 被手改过/.test(issue)));
    assert.throws(
        () => probe.loadKernelEndpointContract(path.join(ROOT, "does-not-exist.json")),
        /ENOENT|no such file/i);
});

test("XIAOLV_KERNEL_CONTRACT_FILE override and local relative fallback resolve reproducibly", () => {
    const configured = localProbe.resolveKernelContractPath({
        root: ROOT,
        env: { XIAOLV_KERNEL_CONTRACT_FILE: FIXTURE_PATH },
    });
    assert.equal(configured, FIXTURE_PATH);

    assert.throws(
        () => localProbe.resolveKernelContractPath({
            root: ROOT,
            env: { XIAOLV_KERNEL_CONTRACT_FILE: path.join(ROOT, "missing-kernel-contract.json") },
        }),
        /XIAOLV_KERNEL_CONTRACT_FILE/);

    const fallback = localProbe.resolveKernelContractPath({ root: ROOT, env: {} });
    assert.ok(fs.existsSync(fallback));
    assert.equal(localProbe.loadKernelEndpointContract(fallback).source.subsetSha256,
        fixture.source.subsetSha256);
});

// ── 1. src/ 里每个 /api/ 字面量都必须有归属 ──
// 根仓共享契约是 speed 仓上移的 39 端点有端子集；人脉已在使用、但尚未进入共享
// 子集的端点逐个显式登记，避免“未覆盖 = 任意漂移”。新增端点须先更新此清单或共享契约。
const OUTSIDE_SHARED_SUBSET = new Map([
    ["/api/ai/chatGPT", "AI 聊天（非思源内置对话端点；共享有端子集未收录）"],
    ["/api/asset/upload", "资源上传（共享有端子集未收录）"],
    ["/api/attr/getBlockAttrs", "块属性读取（共享有端子集未收录）"],
    ["/api/attr/setBlockAttrs", "块属性写入（共享有端子集未收录）"],
    ["/api/av/addAttributeViewBlocks", "属性视图添加块（共享有端子集未收录）"],
    ["/api/av/addAttributeViewKey", "属性视图添加列（共享有端子集未收录）"],
    ["/api/av/getAttributeViewItemIDsByBoundIDs", "按绑定块查属性视图主键（共享有端子集未收录）"],
    ["/api/av/removeAttributeViewBlocks", "属性视图移除块（共享有端子集未收录）"],
    ["/api/av/setAttributeViewBlockAttr", "属性视图写单元格（共享有端子集未收录）"],
    ["/api/block/deleteBlock", "块删除（共享有端子集未收录）"],
    ["/api/block/getBlockDOM", "块 DOM 读取（共享有端子集未收录）"],
    ["/api/block/getBlockInfo", "块信息（共享有端子集未收录）"],
    ["/api/block/getChildBlocks", "子块列表（共享有端子集未收录）"],
    ["/api/block/updateTaskListItemMarker", "任务列表项状态更新（共享有端子集未收录）"],
    ["/api/export/exportMdContent", "导出 Markdown（共享有端子集未收录）"],
    ["/api/filetree/getIDsByHPath", "按人类可读路径查文档 ID（共享有端子集未收录）"],
    ["/api/filetree/moveDocs", "移动文档（共享有端子集未收录）"],
    ["/api/filetree/renameDoc", "重命名文档（共享有端子集未收录）"],
    ["/api/notebook/createNotebook", "新建笔记本（共享有端子集未收录）"],
    ["/api/notebook/getNotebookConf", "笔记本配置读取（共享有端子集未收录）"],
    ["/api/notebook/openNotebook", "打开笔记本（共享有端子集未收录）"],
    ["/api/sqlite/flushTransaction", "刷新 SQLite 事务（共享有端子集未收录）"],
    ["/api/template/renderSprig", "模板渲染 Sprig（共享有端子集未收录）"],
    ["/api/transactions", "事务写入（共享有端子集未收录）"],
]);

test("every kernel-shaped literal in src is classified by the contract", () => {
    const literals = scanApiLiterals();
    assert.ok(literals.size >= 36, `扫描到的 /api/ 字面量过少（${literals.size}），扫描可能失效`);
    const classified = new Set([...fixture.endpoints, ...fixture.nonKernel]
        .map((e) => e.path));
    for (const outside of OUTSIDE_SHARED_SUBSET.keys()) classified.add(outside);

    const unknown = [...literals.keys()].filter((l) => !classified.has(l)).sort();
    assert.deepEqual(unknown, [],
        "新增 /api/ 端点必须先登记进共享契约 fixture（根仓 rules/kernel-endpoint-contract.json）或 OUTSIDE_SHARED_SUBSET");

    // 反向防呆：登记为“共享子集外”的端点若已从源码消失，必须同步清理清单。
    const stale = [...OUTSIDE_SHARED_SUBSET.keys()].filter((p) => !literals.has(p)).sort();
    assert.deepEqual(stale, [], "OUTSIDE_SHARED_SUBSET 存在源码中已不存在的端点，请清理");
});

test("api transport read/write route allowlists are classified against the contract", () => {
    const source = fs.readFileSync(path.join(SRC, "api", "client.ts"), "utf8");
    const collect = (anchor) => {
        const start = source.indexOf(anchor);
        assert.ok(start >= 0, `找不到 ${anchor} 锚点，门禁需同步更新`);
        const end = source.indexOf("]);", start);
        assert.ok(end > start, `找不到 ${anchor} 的结束锚点`);
        return [...source.slice(start, end).matchAll(/"(\/api\/[^"]+)"/g)].map((m) => m[1]);
    };
    const safeReads = collect("const SAFE_READ_ROUTES = new Set([");
    const nonContentWrites = collect("const NON_CONTENT_WRITE_ROUTES = new Set([");
    assert.ok(safeReads.length >= 4, `SAFE_READ_ROUTES 数量异常（${safeReads.length}）`);
    assert.ok(nonContentWrites.length >= 12, `NON_CONTENT_WRITE_ROUTES 数量异常（${nonContentWrites.length}）`);

    const literals = scanApiLiterals();
    for (const route of [...safeReads, ...nonContentWrites]) {
        assert.ok(literals.has(route), `白名单路由 ${route} 未在源码字面量扫描中出现`);
        assert.ok(byPath.has(route)
            || fixture.nonKernel.some((e) => e.path === route)
            || OUTSIDE_SHARED_SUBSET.has(route),
            `${route} 未分类`);
        if (byPath.has(route)) {
            assert.ok(BY_PATH_FACTS.has(route), `${route} 已进入共享契约，但缺少契约事实断言`);
        }
    }
    assert.ok(safeReads.includes("/api/query/sql"));
    assert.ok(safeReads.includes("/api/av/renderAttributeView"));
});

// ── 2. 逐端点契约事实（本仓实际调用的共享契约端点） ──
// body 取值为上游契约声明的请求体种类：json / none / legacyOptional / structJSON。
const CONTRACT_FACTS = [
    {
        path: "/api/query/sql",
        note: "请求字段是 stmt，不是 query；结果受 limit/truncated 约束。",
        body: "json",
        requestRequired: ["stmt"],
        requestOptional: ["mode"],
        dataKind: "array",
        successFieldsInclude: ["limit", "truncated"],
    },
    {
        path: "/api/filetree/listDocsByPath",
        note: "目录列表接口；必填 notebook/path。",
        body: "json",
        requestRequired: ["notebook", "path"],
        requestOptional: ["maxListCount", "sort", "showHidden", "ignoreMaxListHint"],
        dataKind: "object",
        dataFieldsInclude: ["box", "files", "path"],
        fileFieldsInclude: ["id", "name", "path", "subFileCount"],
    },
    {
        path: "/api/filetree/createDailyNote",
        note: "创建日记；必填 notebook。",
        body: "json",
        requestRequired: ["notebook"],
        requestOptional: ["date", "app", "selection"],
        dataKind: "object",
        dataFieldsInclude: ["id"],
    },
    {
        path: "/api/filetree/createDocWithMd",
        note: "创建文档；必填 markdown/notebook/path。",
        body: "json",
        requestRequired: ["markdown", "notebook", "path"],
        requestOptional: ["parentID", "id", "withMath"],
        dataKind: "object",
    },
    {
        path: "/api/av/renderAttributeView",
        note: "有界投影前置条件：库 ID 与块 ID 语义不同。",
        body: "json",
        requestRequired: ["id"],
        requestOptional: ["blockID", "pageSize", "page", "viewID", "query"],
        dataKind: "object",
    },
    {
        path: "/api/av/getAttributeView",
        note: "属性视图元数据读取；必填 id。",
        body: "json",
        requestRequired: ["id"],
        requestOptional: ["blockID"],
        dataKind: "object",
        dataFieldsInclude: ["av"],
    },
    {
        path: "/api/block/getBlockKramdown",
        note: "块 Kramdown 读取；必填 id。",
        body: "json",
        requestRequired: ["id"],
        requestOptional: ["mode", "notebook"],
        dataKind: "object",
        dataFieldsInclude: ["id", "kramdown"],
    },
    {
        path: "/api/block/appendBlock",
        note: "追加块；必填 data/dataType/parentID。",
        body: "json",
        requestRequired: ["data", "dataType", "parentID"],
        dataKind: "array",
    },
    {
        path: "/api/block/insertBlock",
        note: "插入块；必填 data/dataType。",
        body: "json",
        requestRequired: ["data", "dataType"],
        requestOptional: ["nextID", "parentID", "previousID"],
        dataKind: "array",
    },
    {
        path: "/api/block/updateBlock",
        note: "更新块；必填 data/dataType/id。",
        body: "json",
        requestRequired: ["data", "dataType", "id"],
        dataKind: "array",
    },
    {
        path: "/api/notebook/lsNotebooks",
        note: "笔记本列表；兼容空请求体。",
        body: "legacyOptional",
        dataKind: "object",
        dataFieldsInclude: ["notebooks"],
    },
    {
        path: "/api/setting/setSecrets",
        note: "密钥写入（设置面板）；请求体 items 可选。",
        body: "json",
        requestOptional: ["items"],
        dataKind: "object",
        dataFieldsInclude: ["items"],
    },
    {
        path: "/api/system/getConf",
        note: "系统配置读取；不接受请求体字段。",
        body: "none",
        dataKind: "object",
        dataFieldsInclude: ["conf"],
    },
    {
        path: "/api/ai/chat",
        note: "AI 对话补全；必填 msg。",
        body: "json",
        requestRequired: ["msg"],
        requestOptional: ["modelId"],
        dataKind: "string",
    },
    {
        path: "/api/ai/editor/chat",
        note: "编辑器 AI 对话；请求体为结构化 JSON。",
        body: "structJSON",
        requestOptional: ["action", "input", "modelId", "history", "ids", "taskID"],
    },
    {
        path: "/api/ai/testModel",
        note: "模型连通性测试；必填 model。",
        body: "json",
        requestRequired: ["model"],
        requestOptional: ["provider", "modelId", "providerConfig"],
        dataKind: "object",
        dataFieldsInclude: ["available", "matched", "msg"],
    },
];
const BY_PATH_FACTS = new Map(CONTRACT_FACTS.map((fact) => [fact.path, fact]));

for (const fact of CONTRACT_FACTS) {
    test(`contract facts hold for ${fact.path}`, () => {
        const entry = byPath.get(fact.path);
        assert.ok(entry, `${fact.path} 未进入契约 fixture`);
        assert.equal(entry.method, "POST", `${fact.path} 方法变化需同步 fetch 方式`);
        assert.equal(entry.body, fact.body,
            `${fact.path} 请求体种类变化（现为 ${entry.body}，登记为 ${fact.body}）`);
        for (const name of fact.requestRequired || []) {
            assert.ok(entry.request.required.includes(name),
                `${fact.path} 契约不再要求 ${name}：${fact.note}`);
        }
        for (const name of fact.requestOptional || []) {
            const prop = entry.request.properties[name];
            assert.ok(prop, `${fact.path} 契约不再接受 ${name}：${fact.note}`);
            assert.equal(prop.required, false, `${fact.path}.${name} 由可选变为必填`);
        }
        if (fact.dataKind) {
            assert.equal(entry.response.data.kind, fact.dataKind,
                `${fact.path} data 顶层类型变化（${entry.response.data.kind} → 期望 ${fact.dataKind}）：${fact.note}`);
        }
        const dataFields = (entry.response.data && entry.response.data.fields) || [];
        for (const name of fact.dataFieldsInclude || []) {
            assert.ok(dataFields.includes(name), `${fact.path} data 缺少字段 ${name}：${fact.note}`);
        }
        if (fact.fileFieldsInclude) {
            const files = entry.response.data.props && entry.response.data.props.files;
            assert.ok(files, `${fact.path} 不再返回 data.files`);
            for (const name of fact.fileFieldsInclude) {
                assert.ok((files.item.fields || []).includes(name),
                    `${fact.path} data.files 条目缺少 ${name}：${fact.note}`);
            }
        }
        for (const name of fact.successFieldsInclude || []) {
            assert.ok(entry.response.successTopFields.includes(name),
                `${fact.path} 成功响应不再携带 ${name}：${fact.note}`);
        }
    });
}

// ── 3. 共享契约 ↔ 3.9/4.0 上游 schema 字段级 diff ──
function shapeToSchema(shape) {
    if (!shape || typeof shape !== "object") return { type: "string" };
    if (shape.kind === "array") return { type: "array", items: shapeToSchema(shape.item || { kind: "object" }) };
    if (shape.kind === "object") {
        const props = {};
        const fields = Array.isArray(shape.fields) && shape.fields.length > 0
            ? shape.fields
            : Object.keys(shape.props || {}).sort();
        for (const field of fields) {
            props[field] = shape.props && shape.props[field] ? shapeToSchema(shape.props[field]) : { type: "string" };
        }
        if (shape.itemKind === "freeformMap") return { type: "object", properties: props, additionalProperties: true };
        return { type: "object", properties: props };
    }
    if (shape.enum) return { type: "string", enum: shape.enum };
    if (["string", "integer", "boolean", "null", "number"].includes(shape.kind)) return { type: shape.kind };
    return { type: "string" };
}

/** 由共享契约 fixture 合成“与 3.9 契约一致的”上游 kernel/apicontract/schema.json 形状。 */
function buildUpstreamSchemaFromContract(contract) {
    const endpoints = contract.endpoints.map((entry) => {
        const requestProps = {};
        for (const [name, meta] of Object.entries(entry.request?.properties || {})) {
            requestProps[name] = { type: String(meta?.type || "string").split("|")[0] || "string" };
        }
        const successProps = { code: { enum: [0] }, msg: { type: "string" } };
        for (const field of entry.response?.successTopFields || []) {
            if (field === "code" || field === "msg") continue;
            if (field === "data") {
                if (entry.response?.data) successProps.data = shapeToSchema(entry.response.data);
                continue;
            }
            const topShape = entry.response?.[`top:${field}`];
            successProps[field] = topShape ? shapeToSchema(topShape) : { type: "string" };
        }
        if (entry.response?.data && !successProps.data) successProps.data = shapeToSchema(entry.response.data);
        const anyOf = [
            {
                type: "object",
                required: Array.isArray(entry.response?.successRequired) ? entry.response.successRequired : [],
                properties: successProps,
            },
            { type: "object", properties: { code: { enum: [-1] }, msg: { type: "string" } } },
        ];
        return {
            path: entry.path,
            method: entry.method,
            body: entry.body,
            request: {
                type: "object",
                required: Array.isArray(entry.request?.required) ? entry.request.required : [],
                properties: requestProps,
            },
            response: { anyOf },
        };
    });
    return { $defs: {}, endpoints };
}

function successBranch(schema, endpointPath) {
    const endpoint = schema.endpoints.find((entry) => entry.path === endpointPath);
    assert.ok(endpoint, `missing endpoint ${endpointPath}`);
    const branch = endpoint.response.anyOf.find((item) => (item?.properties?.code?.enum || []).includes(0));
    assert.ok(branch, `missing success branch ${endpointPath}`);
    return branch;
}

test("shared contract matches synthetic 3.9 upstream schema on all 39 endpoints", async () => {
    const { probe, sharedContract } = await ready;
    const schema = buildUpstreamSchemaFromContract(sharedContract);
    const report = probe.compareKernelContractWithSchema(sharedContract, schema);
    assert.equal(report.ok, true, JSON.stringify(report.diffs.slice(0, 10)));
    assert.equal(report.schema, "xiaolv-kernel-contract-schema-diff/v1");
    assert.equal(report.mode, "kernel-contract-schema-diff");
    assert.equal(report.contract.endpoints, 39);
    assert.equal(report.contract.kernelVersion, "3.9.0");
    assert.equal(report.contract.subsetSha256, sharedContract.source.subsetSha256);
    assert.equal(report.upstream.endpointCount, 39);
    assert.equal(report.summary.contractEndpoints, 39);
    assert.equal(report.summary.comparedEndpoints, 39);
    assert.equal(report.summary.diffCount, 0);
    assert.deepEqual(report.summary.byKind, {});
    assert.equal(report.summary.upstreamOnlyEndpoints, 0);
    assert.deepEqual(report.diffs, []);
    assert.deepEqual(report.upstreamOnly, []);
});

test("4.0 schema field-level diff catches endpoint/method/body/required/request-field/response-kind/response-field", async () => {
    const { probe, sharedContract } = await ready;
    const schema = buildUpstreamSchemaFromContract(sharedContract);

    // 1) missing-endpoint
    const missing = structuredClone(schema);
    missing.endpoints = missing.endpoints.filter((entry) => entry.path !== "/api/system/getConf");
    const missingReport = probe.compareKernelContractWithSchema(sharedContract, missing);
    assert.equal(missingReport.ok, false);
    assert.ok(missingReport.diffs.some((diff) => diff.kind === "missing-endpoint" && diff.path === "/api/system/getConf"));
    assert.equal(missingReport.summary.comparedEndpoints, 38);

    // 2) method / body
    const muted = structuredClone(schema);
    muted.endpoints.find((entry) => entry.path === "/api/notebook/lsNotebooks").method = "GET";
    muted.endpoints.find((entry) => entry.path === "/api/filetree/listDocsByPath").body = "none";

    // 3) required + request-field
    const sqlEndpoint = muted.endpoints.find((entry) => entry.path === "/api/query/sql");
    sqlEndpoint.request.required = ["mode"];
    delete sqlEndpoint.request.properties.mode;
    delete sqlEndpoint.request.properties.stmt;

    // 4) response top field
    delete successBranch(muted, "/api/query/sql").properties.truncated;

    // 5) response-kind（object → string）
    successBranch(muted, "/api/filetree/getDoc").properties.data = { type: "string" };

    // 6) response-field scope=data（object data 丢字段）
    delete successBranch(muted, "/api/filetree/listDocsByPath").properties.data.properties.files;

    // 7) response-field scope=data[]（array item 丢字段）
    delete successBranch(muted, "/api/storage/getRecentDocs").properties.data.items.properties.title;

    // 8) 4.0 新增未使用端点只计入 upstreamOnly，不算 diff
    muted.endpoints.push({
        path: "/api/siyuan40/newEndpoint",
        method: "POST",
        body: "json",
        request: { type: "object", required: [], properties: {} },
        response: { anyOf: [{ type: "object", properties: { code: { enum: [0] }, msg: { type: "string" }, data: { type: "object" } } }] },
    });

    const bad = probe.compareKernelContractWithSchema(sharedContract, muted);
    assert.equal(bad.ok, false);
    const hasDiff = (kind, pathValue, field, extra = {}) => bad.diffs.some((diff) =>
        diff.kind === kind && diff.path === pathValue && (!field || diff.field === field)
        && Object.entries(extra).every(([key, value]) => diff[key] === value));
    assert.ok(hasDiff("method", "/api/notebook/lsNotebooks", "method"));
    assert.ok(hasDiff("body", "/api/filetree/listDocsByPath", "body"));
    assert.ok(hasDiff("required", "/api/query/sql", "mode", { expected: "optional", actual: "required" }));
    assert.ok(hasDiff("required", "/api/query/sql", "stmt", { expected: "required", actual: "optional" }));
    assert.ok(hasDiff("request-field", "/api/query/sql", "mode"));
    assert.ok(hasDiff("request-field", "/api/query/sql", "stmt"));
    assert.ok(hasDiff("response-field", "/api/query/sql", "truncated", { scope: "top" }));
    assert.ok(hasDiff("response-kind", "/api/filetree/getDoc", "data", { expected: "object", actual: "string" }));
    assert.ok(hasDiff("response-field", "/api/filetree/listDocsByPath", "files", { scope: "data" }));
    assert.ok(hasDiff("response-field", "/api/storage/getRecentDocs", "title", { scope: "data[]" }));
    assert.deepEqual(bad.upstreamOnly, ["/api/siyuan40/newEndpoint"]);
    assert.equal(bad.summary.upstreamOnlyEndpoints, 1);
    assert.ok(bad.summary.byKind.method >= 1);
    assert.ok(bad.summary.byKind.body >= 1);
    assert.ok(bad.summary.byKind.required >= 2);
    assert.ok(bad.summary.byKind["request-field"] >= 2);
    assert.ok(bad.summary.byKind["response-kind"] >= 1);
    assert.ok(bad.summary.byKind["response-field"] >= 3);
});

test("upstreamOnly 4.0 additions are reported without false-positive diffs", async () => {
    const { probe, sharedContract } = await ready;
    const schema = buildUpstreamSchemaFromContract(sharedContract);
    schema.endpoints.push({
        path: "/api/siyuan40/unusedEndpoint",
        method: "POST",
        body: "json",
        request: { type: "object", required: [], properties: { id: { type: "string" } } },
        response: { anyOf: [{ type: "object", properties: { code: { enum: [0] }, msg: { type: "string" }, data: { type: "object" } } }] },
    });
    const report = probe.compareKernelContractWithSchema(sharedContract, schema);
    assert.equal(report.ok, true);
    assert.equal(report.summary.diffCount, 0);
    assert.deepEqual(report.diffs, []);
    assert.deepEqual(report.upstreamOnly, ["/api/siyuan40/unusedEndpoint"]);
    assert.equal(report.summary.upstreamOnlyEndpoints, 1);
    assert.equal(report.upstream.endpointCount, 40);
});

/**
 * RM6 媒体资源化单元测试：
 * - 新增头像 / 名片 / 组织 Logo 先写工作区资源文件，回读成功才切换引用；
 * - 上传失败、回读失败、引用写入失败都保留原图/原引用（可回滚）；
 * - 存量 Base64 仍可读取与校验，不批量改写。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

const siyuanStubUrl = "data:text/javascript," + encodeURIComponent(`
export function fetchPost(route, body, callback, _headers, failure) {
    Promise.resolve().then(() => globalThis.__rm6KernelRequest(route, body)).then(callback, failure);
}
export function fetchSyncPost() { return Promise.resolve({ code: 0, data: null }); }
export function getFrontend() { return "desktop"; }
`);

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { shortCircuit: true, url: siyuanStubUrl };
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidates = [new URL(specifier, context.parentURL), new URL(`${specifier}.ts`, context.parentURL)];
            for (const candidate of candidates) {
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

test.after(() => hooks.deregister());

const { setBlockAttrs } = await import("../src/api/blocks.ts");
const {
    AVATAR_ATTR,
    AVATAR_ICON_ATTR,
    BUSINESS_CARD_ATTR,
    planAvatarMediaReference,
    planBusinessCardMediaReference,
    rollbackMediaReference,
    verifyMediaReference,
    adoptOrganizationLogoReference,
} = await import("../src/services/media-resources.ts");
const { uploadImageAsset, decodeAssetUploadPath } = await import("../src/api/assets.ts");
const { validateOrganizationProfile, normalizeOrganizationProfileDraft } = await import("../src/domain/organization-profile.ts");
const { isValidAvatarUrl, resolveAvatarUrl } = await import("../src/shared/avatar-processor.ts");
const { isManagedAssetPath } = await import("../src/domain/media-reference.ts");

const DOC = "20261214000000-per0001";
const LEGACY_AVATAR = "data:image/webp;base64,bGVnYWN5LWF2YXRhcg==";
const LEGACY_CARD = "data:image/webp;base64,bGVnYWN5LWNhcmQ=";
const IMAGE_DATA_URL = "data:image/webp;base64,bmV3LWltYWdl";

type UploadMode = "ok" | "http500" | "malformed" | "throw";
type ReadbackMode = "ok" | "404" | "empty" | "short";

interface MediaHarness {
    attrs: Map<string, Record<string, string>>;
    /** 每个文档额外的“思源转义”IAL 片段：模拟严格解析失败但宽松读取可用的合法 IAL。 */
    hostileSuffix: Map<string, string>;
    assets: Map<string, Uint8Array>;
    kernelRoutes: string[];
    uploads: Array<{ name: string; size: number; mime: string }>;
    readbacks: string[];
    uploadMode: UploadMode;
    readbackMode: ReadbackMode;
    failNextWrite: boolean;
    /** 第 N 次 setBlockAttrs 调用失败（1 起；用于区分写入与回滚）。 */
    failWriteOnCalls: Set<number>;
    writeCalls: number;
    ignoreWrite: boolean;
}

let harness: MediaHarness;

function installHarness(): MediaHarness {
    const state: MediaHarness = {
        attrs: new Map(),
        hostileSuffix: new Map(),
        assets: new Map(),
        kernelRoutes: [],
        uploads: [],
        readbacks: [],
        uploadMode: "ok",
        readbackMode: "ok",
        failNextWrite: false,
        failWriteOnCalls: new Set(),
        writeCalls: 0,
        ignoreWrite: false,
    };
    harness = state;
    (globalThis as unknown as { __rm6KernelRequest: (route: string, body: Record<string, unknown>) => Promise<unknown> }).__rm6KernelRequest =
        async (route, body) => {
            state.kernelRoutes.push(route);
            if (route === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
            if (route === "/api/query/sql") {
                const stmt = String(body.stmt ?? "");
                const ids = [...stmt.matchAll(/'(\d{14}-[0-9a-z]{7})'/g)].map((match) => match[1]);
                return {
                    code: 0,
                    msg: "",
                    data: ids.filter((id) => state.attrs.has(id)).map((id) => {
                        const attrs = state.attrs.get(id) ?? {};
                        const ial = `{: ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(" ")}${state.hostileSuffix.get(id) ? ` ${state.hostileSuffix.get(id)}` : ""} }`;
                        return { id, ial, content: "", updated: "", created: "" };
                    }),
                };
            }
            if (route === "/api/attr/setBlockAttrs") {
                state.writeCalls += 1;
                if (state.failNextWrite || state.failWriteOnCalls.has(state.writeCalls)) {
                    state.failNextWrite = false;
                    return { code: -1, msg: "模拟引用写入失败", data: null };
                }
                if (!state.ignoreWrite) {
                    const current = { ...(state.attrs.get(String(body.id)) ?? {}) };
                    for (const [key, value] of Object.entries((body.attrs ?? {}) as Record<string, string>)) current[key] = value;
                    state.attrs.set(String(body.id), current);
                }
                return { code: 0, msg: "", data: null };
            }
            throw new Error(`未模拟的 kernel 路由: ${route}`);
        };

    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === "/api/asset/upload") {
            if (state.uploadMode === "throw") throw new Error("模拟上传网络失败");
            if (state.uploadMode === "http500") return new Response("error", { status: 500 });
            const form = init?.body as FormData;
            const file = form.get("file[]") as File;
            const bytes = new Uint8Array(await file.arrayBuffer());
            state.uploads.push({ name: file.name, size: bytes.byteLength, mime: file.type });
            if (state.uploadMode === "malformed") {
                return new Response(JSON.stringify({ code: 0, msg: "", data: { errFiles: [], succMap: { [file.name]: "../../etc/passwd" } } }), { status: 200 });
            }
            state.assets.set(`assets/${file.name}`, bytes);
            return new Response(JSON.stringify({ code: 0, msg: "", data: { errFiles: [], succMap: { [file.name]: `assets/${file.name}` } } }), { status: 200 });
        }
        if (url.startsWith("/assets/")) {
            const assetPath = url.slice(1).split("?")[0];
            state.readbacks.push(assetPath);
            const bytes = state.assets.get(assetPath);
            if (state.readbackMode === "404" || !bytes) return new Response("not found", { status: 404 });
            if (state.readbackMode === "empty") return new Response(new Uint8Array(0), { status: 200, headers: { "content-type": "image/webp" } });
            if (state.readbackMode === "short") return new Response(bytes.slice(0, Math.max(1, bytes.byteLength - 2)), { status: 200, headers: { "content-type": "image/webp" } });
            return new Response(bytes, { status: 200, headers: { "content-type": "image/webp" } });
        }
        throw new Error(`未模拟的 fetch: ${url}`);
    }) as typeof fetch;
    (globalThis as unknown as { __rm6RestoreFetch?: () => void }).__rm6RestoreFetch = () => {
        globalThis.fetch = previousFetch;
    };
    return state;
}

function seedAttrs(docId: string, attrs: Record<string, string>): void {
    harness.attrs.set(docId, { ...attrs });
}

/** 当前文档的模拟 IAL（含“思源转义”片段），用于断言其它属性未被误改。 */
function ialOf(docId: string): string {
    const attrs = harness.attrs.get(docId) ?? {};
    const body = Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(" ");
    const suffix = harness.hostileSuffix.get(docId) ?? "";
    return `{: ${body}${suffix ? ` ${suffix}` : ""} }`;
}

/** 与门面 savePersonAvatar/savePersonBusinessCard 相同的落盘顺序：guard → plan → write → verify/rollback。 */
async function persistLikeFacade(blockId: string, plan: Awaited<ReturnType<typeof planAvatarMediaReference>>): Promise<void> {
    try {
        await setBlockAttrs(blockId, plan.attrs);
    } catch (error) {
        try {
            await rollbackMediaReference(blockId, plan);
        } catch (rollbackError) {
            const writeMessage = error instanceof Error ? error.message : String(error);
            const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
            throw new Error(`${plan.label}写入失败且回滚未完成，请刷新后核对：${writeMessage}；回滚错误：${rollbackMessage}`, { cause: error });
        }
        throw error;
    }
    await verifyMediaReference(blockId, plan);
}

test.afterEach(() => {
    (globalThis as unknown as { __rm6RestoreFetch?: () => void }).__rm6RestoreFetch?.();
});

test("RM6 正向：新头像上传资源并回读成功后才写引用，Base64 不落库", async () => {
    const state = installHarness();
    seedAttrs(DOC, {});
    const plan = await planAvatarMediaReference(DOC, IMAGE_DATA_URL);
    assert.match(plan.reference, /^assets\/lvct-avatar-[A-Za-z0-9-]+\.webp$/);
    assert.equal(plan.uploadedAsset, plan.reference);
    assert.equal(plan.attrs[AVATAR_ATTR], plan.reference);
    assert.equal(plan.attrs[AVATAR_ICON_ATTR], plan.reference);
    assert.equal(state.uploads.length, 1);
    assert.equal(state.uploads[0].size, Buffer.from("new-image").byteLength);
    assert.equal(state.readbacks.length, 1, "切换引用前必须回读资源");
    assert.equal(state.attrs.get(DOC)?.[AVATAR_ATTR], undefined, "回读成功前不得写引用");

    await persistLikeFacade(DOC, plan);
    const stored = state.attrs.get(DOC) ?? {};
    assert.equal(stored[AVATAR_ATTR], plan.reference);
    assert.equal(stored[AVATAR_ICON_ATTR], plan.reference);
    assert.equal(JSON.stringify(stored).includes("data:image"), false, "新头像不得以内嵌 Base64 落库");
});

test("RM6 负向：资源回读失败保留原头像，不切换引用", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    state.readbackMode = "404";
    await assert.rejects(planAvatarMediaReference(DOC, IMAGE_DATA_URL), /资源回读失败|已保留原图/);
    assert.deepEqual(state.attrs.get(DOC), { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    assert.equal(state.kernelRoutes.includes("/api/attr/setBlockAttrs"), false, "回读失败时不得尝试写引用");
});

test("RM6 负向：上传失败保留原头像，且不发起引用写入", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    state.uploadMode = "http500";
    await assert.rejects(planAvatarMediaReference(DOC, IMAGE_DATA_URL), /图片写入资源文件失败/);
    assert.deepEqual(state.attrs.get(DOC), { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    assert.equal(state.kernelRoutes.includes("/api/attr/setBlockAttrs"), false);
});

test("RM6 负向：上传返回不可信路径视为失败，不写引用", async () => {
    const state = installHarness();
    seedAttrs(DOC, {});
    state.uploadMode = "malformed";
    await assert.rejects(planAvatarMediaReference(DOC, IMAGE_DATA_URL), /图片写入资源文件失败/);
    assert.deepEqual(state.attrs.get(DOC), {});
    assert.equal(decodeAssetUploadPath({ code: 0, data: { succMap: { a: "assets/../x.png" } } }), "");
});

test("RM6 负向：原生资源选择器路径先回读，404 时保留原引用", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    state.readbackMode = "404";
    await assert.rejects(planAvatarMediaReference(DOC, "assets/picked-avatar.webp"), /资源无法回读/);
    assert.equal(state.uploads.length, 0);
    assert.deepEqual(state.attrs.get(DOC), { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
});

test("RM6 正向：原生资源选择器路径回读成功才切换引用", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    state.assets.set("assets/picked-avatar.webp", new Uint8Array([1, 2, 3]));
    const plan = await planAvatarMediaReference(DOC, "assets/picked-avatar.webp");
    assert.equal(plan.reference, "assets/picked-avatar.webp");
    assert.equal(plan.uploadedAsset, "");
    assert.equal(state.uploads.length, 0);
    await persistLikeFacade(DOC, plan);
    assert.equal(state.attrs.get(DOC)?.[AVATAR_ATTR], "assets/picked-avatar.webp");
});

test("RM6 负向：引用写入失败回滚到旧头像；写入未核实也回滚", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    const plan = await planAvatarMediaReference(DOC, IMAGE_DATA_URL);

    state.failNextWrite = true;
    await assert.rejects(persistLikeFacade(DOC, plan), /引用写入失败/);
    assert.deepEqual(state.attrs.get(DOC), { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR }, "写入失败必须回滚旧引用");

    state.ignoreWrite = true;
    await assert.rejects(persistLikeFacade(DOC, plan), /写入未核实，已回滚/);
    assert.deepEqual(state.attrs.get(DOC), { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR }, "写入未核实必须回滚旧引用");
    assert.equal(state.attrs.get(DOC)?.[AVATAR_ATTR]?.startsWith("data:image/"), true, "旧 Base64 头像原样保留");
});

test("RM6 正向：新名片上传资源并回读成功，Base64 不落库", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [BUSINESS_CARD_ATTR]: LEGACY_CARD });
    const plan = await planBusinessCardMediaReference(DOC, IMAGE_DATA_URL);
    assert.match(plan.reference, /^assets\/lvct-business-card-[A-Za-z0-9-]+\.webp$/);
    assert.deepEqual(plan.previous, { [BUSINESS_CARD_ATTR]: LEGACY_CARD });
    assert.equal(state.readbacks.length, 1);
    await persistLikeFacade(DOC, plan);
    assert.equal(state.attrs.get(DOC)?.[BUSINESS_CARD_ATTR], plan.reference);
    assert.equal(JSON.stringify(state.attrs.get(DOC)).includes("data:image"), false);
});

test("RM6 负向：名片回读字节不一致保留原名片", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [BUSINESS_CARD_ATTR]: LEGACY_CARD });
    state.readbackMode = "short";
    await assert.rejects(planBusinessCardMediaReference(DOC, IMAGE_DATA_URL), /字节不一致|已保留原图/);
    assert.deepEqual(state.attrs.get(DOC), { [BUSINESS_CARD_ATTR]: LEGACY_CARD });
});

test("RM6 正向：组织 Logo 新增 Base64 存资源文件，其余资料不变且不改写入参", async () => {
    const state = installHarness();
    const profile = {
        name: "远山科技",
        shortName: "远山",
        qccUrl: "",
        logoUrl: "",
        logoDataUrl: "data:image/png;base64,b3JnLWxvZ28=",
        description: "简介",
        departments: [],
        customFields: [],
    };
    const adopted = await adoptOrganizationLogoReference(profile);
    assert.match(adopted.logoDataUrl, /^assets\/lvct-org-logo-[A-Za-z0-9-]+\.png$/);
    assert.equal(state.uploads.length, 1);
    assert.equal(state.uploads[0].mime, "image/png");
    assert.equal(state.readbacks.length, 1);
    assert.equal(profile.logoDataUrl, "data:image/png;base64,b3JnLWxvZ28=", "入参不得被就地改写");
    assert.equal(adopted.name, profile.name);
    assert.equal(validateOrganizationProfile(adopted).valid, true, "资源路径必须能通过组织资料校验");
});

test("RM6 负向：组织 Logo 资源回读失败时拒绝保存，原资料不变", async () => {
    const state = installHarness();
    state.readbackMode = "404";
    const profile = {
        name: "远山科技",
        shortName: "",
        qccUrl: "",
        logoUrl: "",
        logoDataUrl: "data:image/png;base64,b3JnLWxvZ28=",
        description: "原简介",
        departments: [],
        customFields: [],
    };
    await assert.rejects(adoptOrganizationLogoReference(profile), /资源回读失败/);
    assert.equal(profile.logoDataUrl, "data:image/png;base64,b3JnLWxvZ28=");
    assert.equal(validateOrganizationProfile(profile).valid, true, "存量 Base64 仍必须通过校验");
});

test("RM6 兼容：存量 Base64 头像/名片/Logo 仍可读取，资源路径可解析", () => {
    assert.equal(isValidAvatarUrl(LEGACY_AVATAR), true);
    assert.equal(resolveAvatarUrl(LEGACY_AVATAR), LEGACY_AVATAR);
    assert.equal(isManagedAssetPath("assets/picked-avatar.webp"), true);
    assert.equal(isManagedAssetPath("assets/我的 图片.png"), true);
    assert.equal(isManagedAssetPath("../assets/x.webp"), false);
    assert.match(resolveAvatarUrl("assets/picked-avatar.webp"), /^https?:\/\/[^/]+\/assets\/picked-avatar\.webp$|^assets\/picked-avatar\.webp$/);

    const legacyProfile = normalizeOrganizationProfileDraft({
        name: "老组织",
        shortName: "",
        qccUrl: "",
        logoUrl: "",
        logoDataUrl: "data:image/png;base64,b3JnLWxvZ28=",
        description: "",
        departments: [],
        customFields: [],
    });
    assert.equal(validateOrganizationProfile(legacyProfile).valid, true);
    const assetProfile = { ...legacyProfile, logoDataUrl: "assets/lvct-org-logo-abc123.png" };
    assert.equal(validateOrganizationProfile(assetProfile).valid, true);
    assert.equal(validateOrganizationProfile({ ...legacyProfile, logoDataUrl: "assets/../escape.png" }).valid, false);
});

test("RM6 负向：非法图片内容不发起上传", async () => {
    const state = installHarness();
    seedAttrs(DOC, {});
    await assert.rejects(uploadImageAsset("data:text/plain;base64,aGVsbG8="), /不是受支持的 data URL/);
    assert.equal(state.uploads.length, 0);
    await assert.rejects(planAvatarMediaReference(DOC, "not-an-image"), /不是受支持的图片/);
});

test("RM6 必修①：思源转义引号/换行的 IAL 下名片保存与清空成功，且其它属性原样保留", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [BUSINESS_CARD_ATTR]: LEGACY_CARD });
    const hostile = 'custom-note="他说\\"你好\\"\n第二行"';
    state.hostileSuffix.set(DOC, hostile);

    const saved = await planBusinessCardMediaReference(DOC, IMAGE_DATA_URL);
    assert.equal(saved.previous[BUSINESS_CARD_ATTR], LEGACY_CARD, "宽松读取仍须取到旧名片");
    await persistLikeFacade(DOC, saved);
    assert.equal(state.attrs.get(DOC)?.[BUSINESS_CARD_ATTR], saved.reference, "转义 IAL 不得阻断保存");
    assert.ok(ialOf(DOC).includes(hostile), "保存不得改写其它属性");

    const cleared = await planBusinessCardMediaReference(DOC, "");
    assert.equal(cleared.previous[BUSINESS_CARD_ATTR], saved.reference);
    await persistLikeFacade(DOC, cleared);
    assert.equal(state.attrs.get(DOC)?.[BUSINESS_CARD_ATTR], "", "转义 IAL 不得阻断清空");
    assert.ok(ialOf(DOC).includes(hostile), "清空不得改写其它属性");
});

test("RM6 必修①：写路径与读路径共用宽松 IAL 读取，头像保存/清空同样不再中断", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    const hostile = 'custom-remark="(( 20261214000000-per0001 \'旧名\' )) custom-note="a\\"b"';
    state.hostileSuffix.set(DOC, hostile);

    const saved = await planAvatarMediaReference(DOC, IMAGE_DATA_URL);
    assert.equal(saved.previous[AVATAR_ATTR], LEGACY_AVATAR);
    await persistLikeFacade(DOC, saved);
    assert.equal(state.attrs.get(DOC)?.[AVATAR_ATTR], saved.reference);
    assert.ok(ialOf(DOC).includes(hostile));

    const cleared = await planAvatarMediaReference(DOC, "");
    await persistLikeFacade(DOC, cleared);
    assert.equal(state.attrs.get(DOC)?.[AVATAR_ATTR], "");
    assert.equal(state.attrs.get(DOC)?.[AVATAR_ICON_ATTR], "");
    assert.ok(ialOf(DOC).includes(hostile));

    const { readIalAttributeLoose, readMediaAttributesFromIal } = await import("../src/domain/media-reference.ts");
    assert.equal(readIalAttributeLoose(ialOf(DOC), "custom-lvct-avatar"), "");
    assert.equal(readIalAttributeLoose('{: custom-lvct-avatar="a\\"b" }', "custom-lvct-avatar"), 'a\\"b');
    assert.equal(readMediaAttributesFromIal(ialOf(DOC))[BUSINESS_CARD_ATTR], "");
});

test("RM6 低①：回滚失败如实提示，不谎报已恢复", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    const plan = await planAvatarMediaReference(DOC, IMAGE_DATA_URL);
    state.ignoreWrite = true;
    state.failWriteOnCalls.add(2); // 第 1 次是写入（被内核忽略），第 2 次是回滚，令其失败

    await assert.rejects(persistLikeFacade(DOC, plan), (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /回滚失败/);
        assert.equal(/已回滚|已恢复/.test(message), false, "回滚失败不得提示已恢复");
        return true;
    });
});

test("RM6 低①：写入与回滚都失败时提示回滚未完成", async () => {
    const state = installHarness();
    seedAttrs(DOC, { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
    const plan = await planAvatarMediaReference(DOC, IMAGE_DATA_URL);
    state.failWriteOnCalls.add(1);
    state.failWriteOnCalls.add(2);

    await assert.rejects(persistLikeFacade(DOC, plan), /写入失败且回滚未完成/);
    assert.deepEqual(state.attrs.get(DOC), { [AVATAR_ATTR]: LEGACY_AVATAR, [AVATAR_ICON_ATTR]: LEGACY_AVATAR });
});

test("RM6 接线：门面头像/名片写入前先过加密本准入，并复用资源化实现", () => {
    const facadePath = path.resolve(import.meta.dirname, "..", "src", "services", "contact-facade-methods.ts");
    const facade = readFileSync(facadePath, "utf8");
    const avatarAt = facade.indexOf("async savePersonAvatar");
    const cardAt = facade.indexOf("async savePersonBusinessCard");
    assert.ok(avatarAt > 0 && cardAt > avatarAt);

    const avatarBlock = facade.slice(avatarAt, cardAt);
    assert.match(avatarBlock, /await assertBlocksWritable\(\[personDocId\], runtimeText\("err\.admission\.action\.writeAvatar", "写入联系人头像"\)\);/);
    assert.ok(avatarBlock.indexOf("await assertBlocksWritable([personDocId]") < avatarBlock.indexOf("await planAvatarMediaReference(personDocId"), "准入必须早于上传/回读");
    assert.ok(avatarBlock.indexOf("await planAvatarMediaReference(personDocId") < avatarBlock.indexOf("await setBlockAttrs(personDocId"), "资源回读成功后才写引用");
    assert.match(avatarBlock, /await rollbackMediaReference\(personDocId, plan\)/);
    assert.match(avatarBlock, /await verifyMediaReference\(personDocId, plan\)/);
    assert.equal(/avatarDataUrl/.test(avatarBlock), false, "头像不得再直接写原始 data URL");

    const cardBlock = facade.slice(cardAt, facade.indexOf("async loadPersonBusinessCard", cardAt));
    assert.match(cardBlock, /await assertBlocksWritable\(\[personDocId\], runtimeText\("err\.admission\.action\.writeCard", "写入联系人名片"\)\);/);
    assert.ok(cardBlock.indexOf("await assertBlocksWritable([personDocId]") < cardBlock.indexOf("await planBusinessCardMediaReference(personDocId"), "准入必须早于上传/回读");
    assert.ok(cardBlock.indexOf("await planBusinessCardMediaReference(personDocId") < cardBlock.indexOf("await setBlockAttrs(personDocId"));
    assert.match(cardBlock, /await rollbackMediaReference\(personDocId, plan\)/);
    assert.match(cardBlock, /await verifyMediaReference\(personDocId, plan\)/);
    assert.match(cardBlock, /回滚未完成/, "回滚失败必须如实提示");
    assert.match(avatarBlock, /回滚未完成/, "回滚失败必须如实提示");
    assert.match(facade, /readMediaAttributesFromIal/, "读路径必须复用宽容 IAL 读取");
});

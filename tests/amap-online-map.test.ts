import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    AMAP_JS_CREDENTIAL_MAX_LENGTH,
    AMAP_JS_KEY_STORAGE_KEY,
    AMAP_JS_SECURITY_CODE_STORAGE_KEY,
    clearAmapJsCredentials,
    defaultAmapJsKeyStorage,
    normalizeAmapJsKey,
    normalizeAmapJsSecurityCode,
    readAmapJsCredentials,
    readAmapJsKey,
    readAmapJsSecurityCode,
    writeAmapJsCredentials,
    type AmapJsKeyStorage,
} from "../src/data/amap-js-key-storage.ts";
import {
    AMAP_JS_GENERIC_ERROR,
    AMAP_JS_LOADER_URL,
    AMAP_JS_LOADER_SCRIPT_ID,
    loadAmapJs,
    resetAmapJsLoaderStateForTest,
    type AmapJsLoadResult,
    type AmapJsLoaderDocumentLike,
    type AmapJsLoaderEnvironment,
    type AmapJsLoaderScriptLike,
    type AmapJsLoaderWindowLike,
    type AmapJsNamespaceLike,
} from "../src/libs/amap-js-loader.ts";
import {
    AMAP_MARKER_PRECISE_OFFSET,
    AMAP_MARKER_ROLE_OFFSETS,
    AMAP_MARKER_Z_INDEX,
    AMAP_ONLINE_DEFAULT_CENTER,
    AMAP_ONLINE_DEFAULT_ZOOM,
    amapMapStyleForTheme,
    buildAmapOnlineMarkers,
    formatAmapOnlineMarkerText,
    resolveAmapThemeMode,
} from "../src/domain/amap-js.ts";
import { translateText } from "../src/domain/translation.ts";
import type {
    CityPrecisePointGroup,
    MapCityCluster,
    OfflineMapRoleOverlays,
} from "../src/domain/offline-map.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const zhLocale = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const enLocale = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
const zhTr = (key: string, fallback: string, values?: Record<string, string | number>) =>
    translateText(zhLocale, key, fallback, values);
const enTr = (key: string, fallback: string, values?: Record<string, string | number>) =>
    translateText(enLocale, key, fallback, values);

function memoryStorage(initial: Record<string, string> = {}): AmapJsKeyStorage & { dump(): Record<string, string> } {
    const map = new Map(Object.entries(initial));
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => { map.set(key, value); },
        removeItem: (key) => { map.delete(key); },
        dump: () => Object.fromEntries(map),
    };
}

function walkSource(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkSource(full, out);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".svelte")) out.push(full);
    }
    return out;
}

function sourceFilesContaining(pattern: RegExp): string[] {
    return walkSource(path.join(ROOT, "src"))
        .filter((file) => pattern.test(readFileSync(file, "utf8")))
        .map((file) => path.relative(ROOT, file).replaceAll("\\", "/"));
}

test("P1-1 Key/安全密钥仅存本机 localStorage：校验/读写清空/异常安全，与 Web 服务 Key 严格分离", () => {
    assert.equal(AMAP_JS_KEY_STORAGE_KEY, "lvct:amap-js-key:v1");
    assert.equal(AMAP_JS_SECURITY_CODE_STORAGE_KEY, "lvct:amap-js-security-code:v1");
    assert.notEqual(AMAP_JS_KEY_STORAGE_KEY, "lvct:amap-web-key:v1");
    assert.equal(AMAP_JS_CREDENTIAL_MAX_LENGTH, 128);

    assert.equal(normalizeAmapJsKey("  abc_DEF-123  "), "abc_DEF-123");
    assert.equal(normalizeAmapJsKey("x".repeat(128)).length, 128);
    for (const invalid of ["", "   ", "x".repeat(129), "bad key", "abc.def", "abc/def", "abc?x=1", "中文", null, undefined, 123, {}]) {
        assert.equal(normalizeAmapJsKey(invalid), "", `非法 Key 应拒绝: ${String(invalid)}`);
    }
    assert.equal(normalizeAmapJsSecurityCode(" sec_CODE-9 "), "sec_CODE-9");
    assert.equal(normalizeAmapJsSecurityCode("bad code"), "");
    assert.equal(normalizeAmapJsSecurityCode("x".repeat(129)), "");

    const storage = memoryStorage({ "lvct:amap-web-key:v1": "web-service-key-must-stay" });
    assert.deepEqual(readAmapJsCredentials(storage), { key: "", securityCode: "" });
    const saved = writeAmapJsCredentials("  js_key-1  ", " sec_code-2 ", storage);
    assert.deepEqual(saved, { ok: true, key: "js_key-1", securityCode: "sec_code-2" });
    assert.equal(storage.getItem(AMAP_JS_KEY_STORAGE_KEY), "js_key-1");
    assert.equal(storage.getItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY), "sec_code-2");
    assert.equal(storage.getItem("lvct:amap-web-key:v1"), "web-service-key-must-stay", "不得改动 Web 服务 Key");
    assert.deepEqual(readAmapJsCredentials(storage), { key: "js_key-1", securityCode: "sec_code-2" });
    assert.equal(readAmapJsKey(storage), "js_key-1");
    assert.equal(readAmapJsSecurityCode(storage), "sec_code-2");

    // 非法内容拒绝且不覆盖已有内容
    assert.deepEqual(writeAmapJsCredentials("bad key", "sec", storage), {
        ok: false, key: "", securityCode: "", error: "invalid-key",
    });
    assert.deepEqual(writeAmapJsCredentials("new-key", "bad sec!", storage), {
        ok: false, key: "", securityCode: "", error: "invalid-security-code",
    });
    assert.equal(storage.getItem(AMAP_JS_KEY_STORAGE_KEY), "js_key-1");
    assert.equal(storage.getItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY), "sec_code-2");

    // 安全密钥可选；空安全密钥会清掉旧安全密钥但不影响 Web 服务 Key
    assert.equal(writeAmapJsCredentials("new_key", "", storage).ok, true);
    assert.equal(storage.getItem(AMAP_JS_KEY_STORAGE_KEY), "new_key");
    assert.equal(storage.getItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY), null);
    clearAmapJsCredentials(storage);
    assert.equal(storage.getItem(AMAP_JS_KEY_STORAGE_KEY), null);
    assert.equal(storage.getItem(AMAP_JS_SECURITY_CODE_STORAGE_KEY), null);
    assert.equal(storage.getItem("lvct:amap-web-key:v1"), "web-service-key-must-stay");

    // 无存储能力 / 抛错存储全部静默安全
    assert.equal(defaultAmapJsKeyStorage(), null);
    assert.deepEqual(readAmapJsCredentials(null), { key: "", securityCode: "" });
    assert.equal(writeAmapJsCredentials("abc", "", null).error, "unavailable");
    const throwing: AmapJsKeyStorage = {
        getItem: () => { throw new Error("denied"); },
        setItem: () => { throw new Error("denied"); },
        removeItem: () => { throw new Error("denied"); },
    };
    assert.deepEqual(readAmapJsCredentials(throwing), { key: "", securityCode: "" });
    assert.equal(writeAmapJsCredentials("abc", "", throwing).ok, false);
    assert.equal(writeAmapJsCredentials("abc", "", throwing).error, "write-failed");
    assert.doesNotThrow(() => clearAmapJsCredentials(throwing));

    // 源码边界：独立模块不触碰 Web 服务 Key；只被地图组件引用，不进偏好/迁移/备份/vault
    const storageSrc = read("src/data/amap-js-key-storage.ts");
    assert.doesNotMatch(storageSrc, /amap-web-key|readAmapWebServiceKey|writeAmapWebServiceKey|clearAmapWebServiceKey/);
    assert.match(storageSrc, /localStorage/);
    assert.deepEqual(
        sourceFilesContaining(/amap-js-key-storage/),
        ["src/components/people/OfflineContactsMap.svelte"],
    );
    for (const unrelated of [
        "src/domain/preferences.ts",
        "src/data/preferences.ts",
        "src/domain/migration-bundle-meta.ts",
        "src/services/migration-bundle.ts",
        "src/data/storage.ts",
    ]) {
        const file = read(unrelated);
        assert.doesNotMatch(file, /amap-js-key-storage|AMAP_JS_KEY_STORAGE_KEY|AMAP_JS_SECURITY_CODE_STORAGE_KEY/);
    }
});

interface FakeScript extends AmapJsLoaderScriptLike {
    id: string;
    src: string;
    async: boolean;
    onload: ((event?: unknown) => void) | null;
    onerror: ((event?: unknown) => void) | null;
    parentNode: { removeChild?(child: AmapJsLoaderScriptLike): unknown } | null;
    attrs: Record<string, string>;
    setAttribute(name: string, value: string): void;
    remove(): void;
}

function makeFakeEnv(options: { onAppend?: (script: FakeScript) => void } = {}): {
    env: AmapJsLoaderEnvironment;
    win: AmapJsLoaderWindowLike & { _AMapSecurityConfig?: { securityJsCode?: string; [key: string]: unknown } };
    doc: AmapJsLoaderDocumentLike;
    head: { children: FakeScript[]; appendChild(script: FakeScript): FakeScript; removeChild(script: FakeScript): FakeScript };
} {
    const head = {
        children: [] as FakeScript[],
        appendChild(script: FakeScript) {
            script.parentNode = head;
            head.children.push(script);
            options.onAppend?.(script);
            return script;
        },
        removeChild(script: FakeScript) {
            head.children = head.children.filter((item) => item !== script);
            script.parentNode = null;
            return script;
        },
    };
    const doc: AmapJsLoaderDocumentLike = {
        head,
        body: null,
        createElement(tagName: string): AmapJsLoaderScriptLike {
            assert.equal(tagName, "script");
            const script: FakeScript = {
                id: "",
                src: "",
                async: false,
                onload: null,
                onerror: null,
                parentNode: null,
                attrs: {},
                setAttribute(name: string, value: string) { script.attrs[name] = value; },
                remove() {
                    if (script.parentNode && script.parentNode.removeChild) script.parentNode.removeChild(script);
                },
            };
            return script;
        },
    };
    const win: AmapJsLoaderWindowLike = {};
    return { env: { window: win, document: doc }, win, doc, head };
}

function fakeNamespace(): AmapJsNamespaceLike {
    return {
        Map: class FakeMap {},
        Marker: class FakeMarker {},
    } as unknown as AmapJsNamespaceLike;
}

test("P1-2 Loader：未调用零注入；仅注入一次官方脚本并设安全密钥；load 参数仅 key/version 2.0；清理不伤其它配置", async () => {
    resetAmapJsLoaderStateForTest();
    const { env, win, head } = makeFakeEnv();
    // 未调用前无脚本、无安全配置
    assert.equal(head.children.length, 0);
    assert.equal(win._AMapSecurityConfig, undefined);

    const calls: Array<{ key: string; version: string }> = [];
    const namespace = fakeNamespace();
    const pending = loadAmapJs({ key: "  js-key_1  ", securityCode: " sec_code_2 ", env });
    assert.equal(head.children.length, 1);
    const script = head.children[0];
    assert.equal(script.src, AMAP_JS_LOADER_URL);
    assert.equal(script.id, AMAP_JS_LOADER_SCRIPT_ID);
    assert.equal(script.async, true);
    assert.equal(win._AMapSecurityConfig?.securityJsCode, "sec_code_2");
    // 此时 Loader 脚本尚未加载完成，load 未被调用
    assert.equal(calls.length, 0);
    // 脚本注入后提供全局 AMapLoader（模拟官方 loader.js）
    win.AMapLoader = {
        load(options) {
            calls.push(options);
            return Promise.resolve(namespace);
        },
    };
    script.onload?.();
    const loaded = await pending;
    assert.equal(loaded.AMap, namespace);
    assert.deepEqual(calls, [{ key: "js-key_1", version: "2.0" }]);
    assert.deepEqual(Object.keys(calls[0]).sort(), ["key", "version"]);
    assert.equal(JSON.stringify(calls).includes("sec_code_2"), false, "安全密钥不传给 load 参数");
    loaded.releaseSecurityConfig();
    assert.equal("_AMapSecurityConfig" in win, false);

    // 未填安全密钥：完全不触碰已有全局配置
    resetAmapJsLoaderStateForTest();
    const second = makeFakeEnv();
    second.win._AMapSecurityConfig = { securityJsCode: "other-app-code", serviceHost: "keep-me" };
    const p2 = loadAmapJs({ key: "key-without-security", env: second.env });
    assert.equal(second.head.children.length, 1);
    second.win.AMapLoader = { load: () => Promise.resolve(namespace) };
    second.head.children[0].onload?.();
    const loaded2 = await p2;
    assert.deepEqual(second.win._AMapSecurityConfig, { securityJsCode: "other-app-code", serviceHost: "keep-me" });
    loaded2.releaseSecurityConfig();
    assert.deepEqual(second.win._AMapSecurityConfig, { securityJsCode: "other-app-code", serviceHost: "keep-me" });

    // 已有其它安全配置属性时保留并在释放后恢复原值
    resetAmapJsLoaderStateForTest();
    const third = makeFakeEnv();
    third.win._AMapSecurityConfig = { securityJsCode: "other-code", serviceHost: "keep-me" };
    const p3 = loadAmapJs({ key: "key3", securityCode: "our-code", env: third.env });
    third.win.AMapLoader = { load: () => Promise.resolve(namespace) };
    third.head.children[0].onload?.();
    const loaded3 = await p3;
    assert.equal(third.win._AMapSecurityConfig?.securityJsCode, "our-code");
    assert.equal(third.win._AMapSecurityConfig?.serviceHost, "keep-me");
    loaded3.releaseSecurityConfig();
    assert.equal(third.win._AMapSecurityConfig?.securityJsCode, "other-code");
    assert.equal(third.win._AMapSecurityConfig?.serviceHost, "keep-me");

    // 若全局配置已被其它代码改写/替换，清理时不覆盖别人的值
    resetAmapJsLoaderStateForTest();
    const fourth = makeFakeEnv();
    const p4 = loadAmapJs({ key: "key4", securityCode: "ours", env: fourth.env });
    fourth.win.AMapLoader = { load: () => Promise.resolve(namespace) };
    fourth.head.children[0].onload?.();
    const loaded4 = await p4;
    fourth.win._AMapSecurityConfig = { securityJsCode: "changed-by-other" };
    loaded4.releaseSecurityConfig();
    assert.deepEqual(fourth.win._AMapSecurityConfig, { securityJsCode: "changed-by-other" });
    resetAmapJsLoaderStateForTest();
});

test("P1-2 Loader：并发去重/复用脚本；失败与超时统一通用错误且不泄露 Key/安全密钥/URL；失败后可重试", async () => {
    resetAmapJsLoaderStateForTest();
    const { env, win, head } = makeFakeEnv();
    const calls: Array<{ key: string; version: string }> = [];
    const namespace = fakeNamespace();
    const p1 = loadAmapJs({ key: "secret-key-concurrent", securityCode: "sec-concurrent", env });
    const p2 = loadAmapJs({ key: "secret-key-concurrent", securityCode: "sec-concurrent", env });
    assert.equal(head.children.length, 1, "并发调用只注入一个脚本");
    win.AMapLoader = {
        load(options) {
            calls.push(options);
            return Promise.resolve(namespace);
        },
    };
    head.children[0].onload?.();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(calls.length, 1, "并发调用复用同一次 Loader 加载");
    assert.equal(head.children.length, 1);
    r1.releaseSecurityConfig();
    assert.equal(win._AMapSecurityConfig?.securityJsCode, "sec-concurrent", "还有并发持有者时不能提前清除安全配置");
    r2.releaseSecurityConfig();
    assert.equal("_AMapSecurityConfig" in win, false);

    // 脚本加载失败：移除失败脚本 + 清理安全配置 + 通用错误不回显敏感值；随后重试成功
    resetAmapJsLoaderStateForTest();
    const failing = makeFakeEnv();
    const failedPromise = loadAmapJs({ key: "secret-key-timeout", securityCode: "sec-secret-value", env: failing.env });
    assert.equal(failing.head.children.length, 1);
    failing.head.children[0].onerror?.(new Error("network failed for secret-key-timeout"));
    await assert.rejects(failedPromise, (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, AMAP_JS_GENERIC_ERROR);
        for (const secret of ["secret-key-timeout", "sec-secret-value", "webapi.amap.com", "loader.js"]) {
            assert.equal(error.message.includes(secret), false, `错误消息不得包含 ${secret}`);
        }
        return true;
    });
    assert.equal(failing.head.children.length, 0, "失败脚本应移除，允许重试重新注入");
    assert.equal("_AMapSecurityConfig" in failing.win, false);

    const retryPromise = loadAmapJs({ key: "secret-key-timeout", securityCode: "sec-secret-value", env: failing.env });
    assert.equal(failing.head.children.length, 1);
    failing.win.AMapLoader = { load: () => Promise.resolve(namespace) };
    failing.head.children[0].onload?.();
    const retried = await retryPromise;
    assert.equal(retried.AMap, namespace);
    retried.releaseSecurityConfig();

    // 超时：移除脚本 + 清理安全配置 + 通用错误
    resetAmapJsLoaderStateForTest();
    const slow = makeFakeEnv();
    const timeoutPromise = loadAmapJs({
        key: "secret-key-slow",
        securityCode: "sec-slow-value",
        timeoutMs: 25,
        env: slow.env,
    });
    await assert.rejects(timeoutPromise, (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, AMAP_JS_GENERIC_ERROR);
        assert.equal(error.message.includes("secret-key-slow"), false);
        assert.equal(error.message.includes("sec-slow-value"), false);
        assert.equal(error.message.includes("webapi.amap.com"), false);
        return true;
    });
    assert.equal(slow.head.children.length, 0);
    assert.equal("_AMapSecurityConfig" in slow.win, false);

    // Loader.load 失败：错误脱敏并清理安全配置；脚本已成功加载时重试不再重复注入
    resetAmapJsLoaderStateForTest();
    const loaderFail = makeFakeEnv();
    const rejectPromise = loadAmapJs({ key: "secret-key-loader", securityCode: "sec-loader", env: loaderFail.env });
    loaderFail.win.AMapLoader = {
        load: () => Promise.reject(new Error("bad key secret-key-loader https://webapi.amap.com/loader.js")),
    };
    loaderFail.head.children[0].onload?.();
    await assert.rejects(rejectPromise, (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, AMAP_JS_GENERIC_ERROR);
        assert.equal(error.message.includes("secret-key-loader"), false);
        assert.equal(error.message.includes("https://"), false);
        return true;
    });
    assert.equal("_AMapSecurityConfig" in loaderFail.win, false);
    assert.equal(loaderFail.head.children.length, 1);
    const loaderCalls: Array<{ key: string; version: string }> = [];
    loaderFail.win.AMapLoader = {
        load(options) {
            loaderCalls.push(options);
            return Promise.resolve(namespace);
        },
    };
    const retry2 = await loadAmapJs({ key: "secret-key-loader", env: loaderFail.env });
    assert.equal(loaderCalls.length, 1);
    assert.equal(loaderFail.head.children.length, 1, "已注入的脚本复用，不重复插入");
    retry2.releaseSecurityConfig();
    resetAmapJsLoaderStateForTest();
});

test("P1-3 纯 marker 模型：主城市 1 城 1 锚点、角色仅启用输出、精确点严格门槛、文案无地址/坐标数字、主题映射", () => {
    assert.equal(AMAP_ONLINE_DEFAULT_ZOOM, 4);
    assert.deepEqual(AMAP_ONLINE_DEFAULT_CENTER, [104.2, 35.8]);
    assert.equal(resolveAmapThemeMode({ htmlMode: "dark" }), "dark");
    assert.equal(resolveAmapThemeMode({ bodyMode: "dark" }), "dark");
    assert.equal(resolveAmapThemeMode({ htmlClass: "foo theme--dark" }), "dark");
    assert.equal(resolveAmapThemeMode({ bodyClass: "body--dark" }), "dark");
    assert.equal(resolveAmapThemeMode({ htmlMode: "light", bodyClass: "light" }), "light");
    assert.equal(resolveAmapThemeMode(null), "light");
    assert.equal(amapMapStyleForTheme("dark"), "amap://styles/dark");
    assert.equal(amapMapStyleForTheme("light"), "amap://styles/normal");

    const clusters = [
        {
            city: "上海", province: "上海", cityCode: "310100", lng: 121.4737, lat: 31.2304, x: 0, y: 0,
            isOverseas: false, totalCount: 2, residentCount: 2, hometownOnlyCount: 0, overdueCount: 1, entries: [],
        },
        {
            city: "苏州", province: "江苏", cityCode: "320500", lng: 120.5853, lat: 31.2989, x: 0, y: 0,
            isOverseas: false, totalCount: 1, residentCount: 1, hometownOnlyCount: 0, overdueCount: 0, entries: [],
        },
        {
            city: "东京", province: "日本", cityCode: "overseas:东京", lng: 139.69, lat: 35.68, x: 0, y: 0,
            isOverseas: true, totalCount: 1, residentCount: 1, hometownOnlyCount: 0, overdueCount: 0, entries: [],
        },
    ] as unknown as MapCityCluster[];

    const roleOverlays = {
        totalPeople: 3,
        layers: [],
        byRole: {
            work: {
                role: "work", label: "工作", count: 2, cityCount: 1,
                markers: [
                    { role: "work", city: "上海", province: "上海", cityCode: "310100", lng: 121.50, lat: 31.24, x: 0, y: 0, isOverseas: false, count: 2, docIds: ["a", "b"] },
                    { role: "work", city: "东京", province: "日本", cityCode: "overseas:东京", lng: 139.69, lat: 35.68, x: 0, y: 0, isOverseas: true, count: 1, docIds: ["c"] },
                ],
            },
            home: {
                role: "home", label: "居住", count: 1, cityCount: 1,
                markers: [
                    { role: "home", city: "苏州", province: "江苏", cityCode: "320500", lng: 120.60, lat: 31.30, x: 0, y: 0, isOverseas: false, count: 1, docIds: ["a"] },
                ],
            },
            school: {
                role: "school", label: "求学", count: 1, cityCount: 1,
                markers: [
                    { role: "school", city: "武汉", province: "湖北", cityCode: "420100", lng: 114.30, lat: 30.59, x: 0, y: 0, isOverseas: false, count: 1, docIds: ["a"] },
                ],
            },
            hometown: {
                role: "hometown", label: "籍贯", count: 0, cityCount: 0, markers: [],
            },
        },
    } as unknown as OfflineMapRoleOverlays;

    const preciseGroups: CityPrecisePointGroup[] = [
        {
            key: "310100:121.563800,31.214500", lng: 121.5638, lat: 31.2145, x: 30, y: 40,
            roles: ["home", "work"], points: [],
            people: [
                { docId: "a", name: "张三", role: "home" },
                { docId: "b", name: "李四", role: "work" },
            ],
            count: 2, personCount: 2,
        },
        {
            key: "320500:120.600000,31.300000", lng: 120.6, lat: 31.3, x: 20, y: 20,
            roles: ["home"], points: [],
            people: [{ docId: "c", name: "外地人", role: "home" }],
            count: 1, personCount: 1,
        },
    ];

    // 默认关闭角色/城市级：只有国内城市主气泡，海外不画在线 marker，1 城 = 1 marker
    const base = buildAmapOnlineMarkers({ clusters, selectedCityCode: "310100", privacyLevel: "city" });
    const cityMarkers = base.filter((marker) => marker.kind === "city");
    assert.equal(cityMarkers.length, 2);
    assert.equal(base.filter((marker) => marker.kind === "role" || marker.kind === "precise").length, 0);
    const shanghai = cityMarkers.find((marker) => marker.cityCode === "310100");
    assert.ok(shanghai);
    assert.equal(shanghai.kind, "city");
    assert.equal(shanghai.count, 2);
    assert.equal(shanghai.selected, true);
    assert.equal(shanghai.overdue, true);
    assert.equal(shanghai.lng, 121.4737);
    assert.equal(shanghai.lat, 31.2304);
    assert.equal(shanghai.offsetX, 0);
    assert.equal(shanghai.offsetY, 0);
    assert.equal(shanghai.zIndex, AMAP_MARKER_Z_INDEX.citySelected);
    assert.equal(shanghai.zIndex, 140);
    assert.equal(cityMarkers.find((marker) => marker.cityCode === "320500")?.zIndex, 130);
    // 域层只输出结构化字段，不内嵌中文标题/读屏文案
    assert.equal("title" in shanghai, false);
    assert.equal("ariaLabel" in shanghai, false);
    const shanghaiText = formatAmapOnlineMarkerText(shanghai, zhTr);
    assert.match(shanghaiText.title, /上海 · 2 位联系人/);
    assert.match(shanghaiText.title, /1 位 60 天\+未联/);
    assert.match(shanghaiText.ariaLabel, /点击选中该城/);
    const shanghaiEn = formatAmapOnlineMarkerText(shanghai, enTr);
    assert.match(shanghaiEn.title, /contacts/);
    assert.match(shanghaiEn.title, /not contacted for 60\+ days/);
    assert.match(shanghaiEn.title, /\(selected\)/);
    assert.match(shanghaiEn.ariaLabel, /click to select this city/);
    assert.doesNotMatch(`${shanghaiEn.title} ${shanghaiEn.ariaLabel}`, /联系人|位|未联|已选中|点击/);
    assert.equal(base.some((marker) => marker.kind === "city" && marker.cityCode.startsWith("overseas")), false);
    assert.deepEqual(AMAP_MARKER_ROLE_OFFSETS, {
        work: { offsetX: -22, offsetY: -24 },
        home: { offsetX: 22, offsetY: -24 },
        school: { offsetX: -22, offsetY: -46 },
        hometown: { offsetX: 22, offsetY: -46 },
    });
    assert.deepEqual(AMAP_MARKER_PRECISE_OFFSET, { offsetX: 0, offsetY: 18 });
    assert.equal(AMAP_MARKER_Z_INDEX.role, 120);
    assert.equal(AMAP_MARKER_Z_INDEX.precise, 125);
    assert.ok(AMAP_MARKER_Z_INDEX.city > AMAP_MARKER_Z_INDEX.precise && AMAP_MARKER_Z_INDEX.precise > AMAP_MARKER_Z_INDEX.role);

    // 角色叠加：只输出启用角色（work/school），不改变主城市数量/人数；海外角色不画
    const withRoles = buildAmapOnlineMarkers({
        clusters,
        selectedCityCode: "310100",
        roleOverlays,
        enabledRoles: ["work", "school"],
        privacyLevel: "city",
    });
    assert.equal(withRoles.filter((marker) => marker.kind === "city").length, 2);
    assert.equal(withRoles.find((marker) => marker.kind === "city" && marker.cityCode === "310100")?.count, 2);
    const roleMarkers = withRoles.filter((marker) => marker.kind === "role");
    assert.deepEqual(roleMarkers.map((marker) => `${marker.role}:${marker.city}`).sort(), ["school:武汉", "work:上海"]);
    const workMarker = roleMarkers.find((marker) => marker.role === "work");
    assert.ok(workMarker);
    assert.equal(workMarker.kind, "role");
    assert.equal("shortLabel" in workMarker, false);
    assert.equal("title" in workMarker, false);
    assert.equal(workMarker.count, 2);
    assert.equal(workMarker.offsetX, -22);
    assert.equal(workMarker.offsetY, -24);
    assert.equal(workMarker.zIndex, 120);
    const workTextZh = formatAmapOnlineMarkerText(workMarker, zhTr);
    assert.equal(workTextZh.shortLabel, "工2");
    assert.match(workTextZh.title, /工作叠加图层 · 上海 · 2 人/);
    const workTextEn = formatAmapOnlineMarkerText(workMarker, enTr);
    assert.equal(workTextEn.shortLabel, "W2");
    assert.match(workTextEn.title, /Work overlay/);
    assert.match(workTextEn.ariaLabel, /overlay/);
    assert.doesNotMatch(`${workTextEn.title} ${workTextEn.ariaLabel}`, /叠加|联系人|不改变|上海.*人/);
    const schoolMarker = roleMarkers.find((marker) => marker.role === "school");
    assert.ok(schoolMarker);
    assert.equal(schoolMarker.offsetX, -22);
    assert.equal(schoolMarker.offsetY, -46);
    assert.equal(schoolMarker.zIndex, 120);
    assert.equal(formatAmapOnlineMarkerText(schoolMarker, zhTr).shortLabel, "学1");
    assert.equal(formatAmapOnlineMarkerText(schoolMarker, enTr).shortLabel, "S1");
    assert.equal(roleMarkers.some((marker) => marker.role === "home" || marker.role === "hometown"), false);
    assert.equal(withRoles.some((marker) => marker.kind === "role" && marker.id.includes("overseas")), false);

    // 精确点：只有 precise + 当前城市匹配 + 已手动选点组才生成（且仅匹配城的组）
    const noPreciseInCity = buildAmapOnlineMarkers({
        clusters, selectedCityCode: "310100", privacyLevel: "city", preciseCityCode: "310100", preciseGroups,
    });
    const noPreciseInDistrict = buildAmapOnlineMarkers({
        clusters, selectedCityCode: "310100", privacyLevel: "district", preciseCityCode: "310100", preciseGroups,
    });
    const noPreciseMismatch = buildAmapOnlineMarkers({
        clusters, selectedCityCode: "310100", privacyLevel: "precise", preciseCityCode: "320500", preciseGroups,
    });
    const noPreciseUnselected = buildAmapOnlineMarkers({
        clusters, selectedCityCode: "", privacyLevel: "precise", preciseCityCode: "310100", preciseGroups,
    });
    for (const markers of [noPreciseInCity, noPreciseInDistrict, noPreciseMismatch, noPreciseUnselected]) {
        assert.equal(markers.some((marker) => marker.kind === "precise"), false);
    }
    const preciseMarkers = buildAmapOnlineMarkers({
        clusters,
        selectedCityCode: "310100",
        privacyLevel: "precise",
        preciseCityCode: "310100",
        preciseGroups,
    }).filter((marker) => marker.kind === "precise");
    assert.equal(preciseMarkers.length, 1, "仅保留属于选中城市前缀的已手动选点组");
    const precise = preciseMarkers[0];
    assert.ok(precise);
    assert.equal(precise.kind, "precise");
    assert.equal(precise.lng, 121.5638);
    assert.equal(precise.lat, 31.2145);
    assert.deepEqual(precise.roles, ["home", "work"]);
    assert.equal(precise.personCount, 2);
    assert.equal(precise.pointCount, 2);
    assert.equal("countLabel" in precise, false);
    assert.equal("title" in precise, false);
    assert.equal(precise.offsetX, 0);
    assert.equal(precise.offsetY, 18);
    assert.equal(precise.zIndex, 125);
    assert.ok(shanghai.zIndex > cityMarkers.find((marker) => marker.cityCode === "320500")!.zIndex);
    assert.ok(cityMarkers.find((marker) => marker.cityCode === "320500")!.zIndex > precise.zIndex);
    assert.ok(precise.zIndex > workMarker.zIndex);
    const preciseZh = formatAmapOnlineMarkerText(precise, zhTr);
    assert.equal(preciseZh.countLabel, "2人");
    assert.match(preciseZh.title, /张三（居住）/);
    assert.match(preciseZh.title, /李四（工作）/);
    assert.match(preciseZh.title, /2 人 \/ 2 点/);
    const preciseEn = formatAmapOnlineMarkerText(precise, enTr);
    assert.match(preciseEn.title, /Home \/ Work/);
    assert.match(preciseEn.title, /2 people \/ 2 points/);
    assert.doesNotMatch(preciseEn.title, /居住|工作|仅本机精确点/);
    assert.doesNotMatch(preciseEn.title.replaceAll("张三", "").replaceAll("李四", ""), /[\u4e00-\u9fff]/);
    for (const marker of [...base, ...withRoles, ...preciseMarkers]) {
        const textZh = formatAmapOnlineMarkerText(marker, zhTr);
        const textEn = formatAmapOnlineMarkerText(marker, enTr);
        const text = `${textZh.title} ${textZh.ariaLabel} ${textEn.title} ${textEn.ariaLabel}`;
        assert.doesNotMatch(text, /\b121\.\d+\b|\b31\.\d+\b|世纪大道|南京西路|rawText|sourceText/);
        if (marker.kind === "precise") assert.equal(text.includes(marker.lng + ""), false);
    }
});

test("P1-4 UI/源码边界：默认关闭、设置面板/清除/toggle、回退 alert、覆盖层阻止冒泡与离线守卫、无违规外发/隐藏版权", () => {
    const mapSrc = read("src/components/people/OfflineContactsMap.svelte");
    const loaderSrc = read("src/libs/amap-js-loader.ts");
    const onlineSrc = read("src/components/people/AmapOnlineMap.svelte");
    const loaderHostSrc = read("src/components/people/OfflineContactsMapLoader.svelte");
    const peopleSrc = read("src/components/people/PeopleView.svelte");
    const regionSrc = read("src/components/people/RegionExplorerDialog.svelte");

    // 旧安全禁区保持：地图组件/loader/PeopleView/RegionExplorer 不得出现旧测试禁用的高德敏感模式
    for (const forbidden of [/webapi\.amap\.com/i, /_AMapSecurityConfig/, /securityJsCode/, /AMap\.Loader/, /jsapi\.amap/i]) {
        for (const src of [mapSrc, loaderHostSrc, peopleSrc, regionSrc]) {
            assert.doesNotMatch(src, forbidden);
        }
    }
    assert.doesNotMatch(mapSrc, /sourceText|entry\.primary\.source|ch\.value/);
    assert.doesNotMatch(mapSrc, /role="tab(list)?"/);
    assert.doesNotMatch(mapSrc, /localStorage\s*[.[]/);
    // 唯一包含官方 URL/全局安全配置/Loader 调用的源码模块为 amap-js-loader.ts
    assert.deepEqual(sourceFilesContaining(/webapi\.amap\.com\/loader\.js/), ["src/libs/amap-js-loader.ts"]);
    assert.deepEqual(sourceFilesContaining(/_AMapSecurityConfig/), ["src/libs/amap-js-loader.ts"]);
    assert.match(loaderSrc, /createElement\("script"\)/);
    assert.match(loaderSrc, /AMAP_JS_VERSION = "2\.0"/);
    assert.match(loaderSrc, /loader\.load\(\{ key, version: AMAP_JS_VERSION \}\)/);
    assert.doesNotMatch(loaderSrc, /\b(?:fetch|fetchPost|fetchSync)\s*\(|XMLHttpRequest|geocode|regeo|inputtips|direction|restapi|tile/i);

    // 地图组件：默认关闭、摘要态 + 配置弹窗、字段校验/显隐/清除确认、回退 alert 与重试、在线覆盖层、守卫与归属提示
    assert.match(mapSrc, /import AmapOnlineMap from "\.\/AmapOnlineMap\.svelte"/);
    assert.doesNotMatch(mapSrc, /from "\.\.\/\.\.\/libs\/amap-js-loader"/);
    assert.match(mapSrc, /let onlineRequested = \$state\(false\)/);
    assert.match(mapSrc, /let onlineSession = \$state<\{ key: string; securityCode: string \} \| null>\(null\)/);
    assert.match(mapSrc, /const onlineActive = \$derived\(onlineRequested && onlineSession !== null\)/);
    assert.doesNotMatch(mapSrc, /onlineKeyPanelOpen/, "旧内联 Key 面板状态应已移除");
    // 摘要态：状态点 + 名称 + 状态徽标（独立 role=status，不在 button 内）+ 开启/关闭 + 配置动作；不含输入框与获取步骤
    assert.match(mapSrc, /data-testid="offline-map-online-summary"/);
    assert.match(mapSrc, /<span>\{tr\("offlineMapOnlineTitle", "高德在线底图"\)\}<\/span>/);
    assert.match(mapSrc, /class="lvct-offline-map__online-state" role="status" aria-live="polite" data-state=\{onlineUiState\}/);
    assert.match(mapSrc, /class="lvct-offline-map__online-dot" data-state=\{onlineUiState\}/);
    assert.match(mapSrc, /aria-pressed=\{onlineActive\}/);
    assert.match(mapSrc, /disabled=\{onlineToggleDisabled\}/);
    assert.match(mapSrc, /aria-haspopup="dialog"/);
    assert.match(mapSrc, /tr\("offlineMapOnlineNoteShort", "在线底图 Key（Web 端 JS API）默认关闭/);
    const summaryStart = mapSrc.indexOf('data-testid="offline-map-online-summary"');
    const summaryEnd = mapSrc.indexOf("<!-- 可叠加角色图层", summaryStart);
    assert.ok(summaryStart > 0 && summaryEnd > summaryStart);
    const summary = mapSrc.slice(summaryStart, summaryEnd);
    assert.doesNotMatch(summary, /<input|offline-map-key-guide|<details class="lvct-offline-map__online-guide-details"/);
    // 状态 5 态：未配置/已关闭/加载中/已开启/已回退离线；不再用成功绿色做未配置警告
    for (const key of [
        "offlineMapOnlineStateUnconfigured",
        "offlineMapOnlineStateDisabled",
        "offlineMapOnlineStateLoading",
        "offlineMapOnlineStateReady",
        "offlineMapOnlineStateFallback",
    ]) {
        assert.ok(mapSrc.includes(key), `缺少状态文案 key ${key}`);
    }
    assert.match(mapSrc, /tone: "warn",\s*text: tr\("offlineMapKeyNotConfigured"/);
    assert.match(mapSrc, /lvct-offline-map__online-feedback--\$\{onlineSummaryMessage\.tone\}/);
    // 配置弹窗：复用 LvctDialog，打开/关闭清草稿；字段逐项校验 + 显隐 + 已存掩码尾号 + 单独清安全密钥 + 换 Key 清旧安全密钥 + 二次确认清除
    assert.match(mapSrc, /\{#if onlineConfigOpen\}\s*<LvctDialog\s+title=\{tr\("offlineMapOnlineConfigTitle", "在线底图配置（Web 端 JS API）"\)\}[\s\S]*?panelClass="lvct-offline-map__online-dialog"[\s\S]*?onClose=\{closeOnlineConfig\}/);
    assert.match(mapSrc, /data-testid="offline-map-online-config"/);
    assert.match(mapSrc, /class="lvct-offline-map__online-panel-note"/);
    assert.match(mapSrc, /class="lvct-offline-map__online-note lvct-offline-map__online-config-fullnote"/);
    assert.match(mapSrc, /保存并启用/);
    assert.match(mapSrc, /offlineMapOnlineSaveOnly", "仅保存"/);
    assert.match(mapSrc, /清除本机 Key/);
    assert.match(mapSrc, /确认清除/);
    assert.match(mapSrc, /取消/);
    assert.match(mapSrc, /重试在线底图/);
    assert.match(mapSrc, /role="alert"/);
    assert.match(mapSrc, /role="status"/);
    // 显隐切换 + 输入辅助属性 + 逐字段 aria-invalid / aria-describedby
    for (const id of ["lvct-amap-online-key-input", "lvct-amap-online-security-input"]) {
        assert.ok(mapSrc.includes(`id="${id}"`));
    }
    assert.match(mapSrc, /type=\{showOnlineKey \? "text" : "password"\}/);
    assert.match(mapSrc, /type=\{showOnlineSecurity \? "text" : "password"\}/);
    assert.match(mapSrc, /aria-invalid=\{onlineKeyError \? "true" : undefined\}/);
    assert.match(mapSrc, /aria-invalid=\{onlineSecurityError \? "true" : undefined\}/);
    assert.match(mapSrc, /aria-describedby="lvct-amap-online-key-help lvct-amap-online-key-error"/);
    assert.match(mapSrc, /aria-describedby="lvct-amap-online-security-help lvct-amap-online-security-error"/);
    assert.match(mapSrc, /aria-pressed=\{showOnlineKey\}/);
    assert.match(mapSrc, /aria-pressed=\{showOnlineSecurity\}/);
    assert.match(mapSrc, /autocomplete="off"[\s\S]*?autocapitalize="off"[\s\S]*?autocorrect="off"[\s\S]*?inputmode="text"[\s\S]*?spellcheck="false"[\s\S]*?maxlength="128"/);
    assert.match(mapSrc, /maxlength="128"[\s\S]*?aria-invalid=\{onlineKeyError/);
    assert.match(mapSrc, /Web 端 JS API/);
    assert.match(mapSrc, /安全密钥/);
    assert.match(mapSrc, /2021-12-02 后申请的 Key 通常必填/);
    assert.match(mapSrc, /安全密钥已保存在本机（不回显）/);
    assert.match(mapSrc, /offlineMapOnlineKeySavedMaskedAria/);
    assert.match(mapSrc, /••••••••\{storedOnlineKeyTail\}/);
    assert.match(mapSrc, /替换 Key/);
    assert.match(mapSrc, /offlineMapOnlineClearStoredSecurity", "清除已存安全密钥"/);
    assert.match(mapSrc, /readAmapJsCredentials\(/);
    assert.match(mapSrc, /writeAmapJsCredentials\(/);
    assert.match(mapSrc, /clearAmapJsCredentials\(/);
    assert.match(mapSrc, /function cleanCredentialDraft\(raw: string\): string \{\s*return String\(raw \?\? ""\)\.replace\(\/\[\\u200B-\\u200D\\uFEFF\]\/g, ""\)\.trim\(\);/);
    assert.match(mapSrc, /function handleClearStoredOnlineSecurity/);
    assert.match(mapSrc, /const saved = writeAmapJsCredentials\(existing\.key, ""\);/);
    // 完整披露移入弹窗（原中文保持不变），摘要只留一行短句
    assert.match(mapSrc, /tr\("offlineMapOnlineNote", "默认关闭；开启需联网加载高德官方 JS API 2\.0 及底图。自备 Web 端 Key\/安全密钥仅明文存本机 localStorage；个人配额有限，商用须获高德授权；版权\/审图号以底图标注为准；失败自动回退离线。"\)/);
    assert.match(mapSrc, /请勿在共用电脑保存/);
    assert.match(mapSrc, /不进导出\/备份\/云同步/);
    assert.match(mapSrc, /在线底图 © 高德地图（版权\/审图号以底图标注为准）/);
    assert.match(mapSrc, /onlineKeyDraft/);
    assert.match(mapSrc, /onlineSecurityDraft/);
    // 输入框不把已保存 Key 写入 DOM 文本（初始值为空草稿状态）
    assert.match(mapSrc, /value=\{onlineKeyDraft\}/);
    assert.match(mapSrc, /value=\{onlineSecurityDraft\}/);
    assert.doesNotMatch(mapSrc, /value=\{[^}]*readAmapJs|value=\{[^}]*credentials/);
    // 保存：先校验、失败保留弹窗并显示原因、成功刷新本机状态并关闭弹窗；换 Key 时默认清除旧安全密钥
    const saveStart = mapSrc.indexOf("function handleSaveOnlineCredentials");
    const saveEnd = mapSrc.indexOf("function handleClearStoredOnlineSecurity", saveStart);
    const saveFn = mapSrc.slice(saveStart, saveEnd);
    assert.ok(saveStart > 0 && saveEnd > saveStart);
    assert.match(saveFn, /function handleSaveOnlineCredentials\(enableAfter: boolean\)/);
    assert.match(saveFn, /else if \(rawKey && nextKey !== existing\.key\)[\s\S]*?if \(existing\.securityCode\) securityClearedByKeyChange = true;\s*nextSecurity = "";/);
    assert.match(saveFn, /if \(!saved\.ok\) \{[\s\S]*?return;\s*\}/);
    assert.match(saveFn, /refreshStoredOnlineKey\(\);\s*closeOnlineConfig\(\);\s*if \(enableAfter\) \{/);
    assert.match(saveFn, /startOnlineMap\(\);/);
    assert.doesNotMatch(saveFn, /已保存到本机 localStorage|正在启用在线底图/);
    // 清除本机 Key 二次确认：首次只置 confirmClearOnline，确认后才 clear + 关闭在线底图
    assert.match(mapSrc, /onclick=\{\(\) => \(confirmClearOnline = true\)\}/);
    const clearStart = mapSrc.indexOf("function handleConfirmClearOnlineCredentials");
    const clearEnd = mapSrc.indexOf("function selectCityByCode", clearStart);
    const clearFn = mapSrc.slice(clearStart, clearEnd);
    assert.match(clearFn, /if \(onlineRequested\) disableOnlineMap\(\);\s*clearAmapJsCredentials\(\);\s*refreshStoredOnlineKey\(\);\s*closeOnlineConfig\(\);/);
    // 错误分类提示 + 原始错误码折叠区
    assert.match(mapSrc, /const ONLINE_FAILURE_HINTS: Record<OnlineFailureCode/);
    for (const code of ["network", "timeout", "key-type", "security-code", "domain", "quota", "load-failed", "environment"]) {
        assert.ok(mapSrc.includes(`"${code}"`) || mapSrc.includes(`${code}:`), `缺少错误分类 ${code}`);
    }
    assert.match(mapSrc, /class="lvct-offline-map__online-alert-hint">\{onlineErrorHint\}/);
    assert.match(mapSrc, /<details class="lvct-offline-map__online-error-details">\s*<summary>\{tr\("offlineMapOnlineErrorDetailToggle"/);
    // 在线激活时 aria-label 切换到在线说明；aria-keyshortcuts 仅离线输出
    assert.match(mapSrc, /aria-label=\{onlineActive\s*\?\s*tr\("offlineMapCanvasAriaOnline", "高德在线底图；联系人标记本地绘制，正文按钮可操作"\)\s*:\s*tr\("offlineMapCanvasAriaOffline", "离线中国省市人脉分布矢量地图；方向键平移，\+ 或 - 缩放，0 重置"\)\}/);
    assert.match(mapSrc, /role="application"/);
    assert.match(mapSrc, /aria-keyshortcuts=\{onlineActive \? undefined : "ArrowLeft ArrowRight ArrowUp ArrowDown \+ - = 0"\}/);

    // 离线画布处理器 online active 守卫
    const keydownStart = mapSrc.indexOf("function handleMapCanvasKeydown");
    const wheelStart = mapSrc.indexOf("function handleWheel");
    const pointerStart = mapSrc.indexOf("function handlePointerDown");
    assert.ok(keydownStart > 0 && wheelStart > 0 && pointerStart > 0);
    assert.match(mapSrc.slice(keydownStart, keydownStart + 220), /if \(onlineActive\) return;/);
    assert.match(mapSrc.slice(wheelStart, wheelStart + 180), /if \(onlineActive\) return;/);
    assert.match(mapSrc.slice(pointerStart, pointerStart + 180), /if \(onlineActive\) return;/);

    // 在线覆盖层挂在现有 .lvct-map-canvas 内，在线时离线 SVG/缩放/提示不渲染，失败回退离线；方案 A 不向 AmapOnlineMap 传精确点数据
    assert.match(mapSrc, /class:lvct-map-canvas--online=\{onlineActive\}/);
    assert.match(mapSrc, /\{#if onlineActive && onlineSession\}[\s\S]*?<AmapOnlineMap[\s\S]*?clusters=\{summary\.clusters\}[\s\S]*?selectedCityCode=\{selectedCityCode\}[\s\S]*?apiKey=\{onlineSession\.key\}[\s\S]*?onSelectCity=\{selectCityByCode\}[\s\S]*?onReady=\{handleOnlineReady\}[\s\S]*?onError=\{handleOnlineError\}[\s\S]*?\{:else\}[\s\S]*?<svg/);
    const onlineCallStart = mapSrc.indexOf("<AmapOnlineMap");
    const onlineCall = mapSrc.slice(onlineCallStart, mapSrc.indexOf("/>", onlineCallStart));
    assert.ok(onlineCallStart > 0);
    assert.doesNotMatch(onlineCall, /preciseGroups|preciseCityCode|privacyLevel/, "在线组件不得接收精确点分组/城市/隐私级别");
    assert.match(mapSrc, /const effectivePrivacyLevel = \$derived<MapPrivacyLevel>\(effectiveMapPrivacyLevel\(onlineActive, privacyLevel\)\)/);
    assert.match(mapSrc, /if \(effectivePrivacyLevel !== "precise" \|\| !dataset \|\| !activeCluster\) return \[\];/);
    assert.match(mapSrc, /disabled=\{preciseDisabledOnline\}/);
    assert.match(mapSrc, /tr\("offlineMapPrivacyPreciseOnlineOfflineOnly", "在线底图开启时精确点仅离线可用/);
    assert.match(mapSrc, /const ONLINE_FAILURE_MESSAGE = "高德在线底图加载失败，已自动回退离线示意底图/);
    assert.match(mapSrc, /onlineStatus = "fallback"/);
    assert.match(mapSrc, /onlineSession = null/);

    // 在线组件：AMap.Map 选项/主题监听/增量 marker/清理/缩放控件/阻止冒泡/i18n 文案/错误分类透传
    assert.match(onlineSrc, /import \{[\s\S]*?loadAmapJs[\s\S]*?\} from "\.\.\/\.\.\/libs\/amap-js-loader"/);
    assert.match(onlineSrc, /new AMap\.Map\(mapEl, \{[\s\S]*?zoom: 4,[\s\S]*?center: \[104\.2, 35\.8\][\s\S]*?viewMode: "2D"[\s\S]*?mapStyle: amapMapStyleForTheme\(theme\)[\s\S]*?resizeEnable: true/);
    assert.match(onlineSrc, /new MutationObserver\(\(\) => applyTheme\(\)\)/);
    assert.match(onlineSrc, /document\.documentElement[\s\S]*?attributeFilter: \["class", "style", "data-theme-mode"\]/);
    assert.match(onlineSrc, /document\.body[\s\S]*?attributeFilter: \["class", "style", "data-theme-mode"\]/);
    assert.match(onlineSrc, /map\.setMapStyle\(amapMapStyleForTheme\(next\)\)/);
    assert.match(onlineSrc, /new MarkerCtor\(/);
    assert.match(onlineSrc, /new AMap\.Pixel\(offsetX, offsetY\)/);
    assert.match(onlineSrc, /offset: markerPixelOffset\(AMapRef, model\.offsetX, model\.offsetY\)/);
    assert.match(onlineSrc, /zIndex: model\.zIndex/);
    assert.match(onlineSrc, /clickable: model\.kind === "city"/);
    assert.match(onlineSrc, /const orderedModels = \[\.\.\.models\]\.sort\(\(a, b\) => a\.zIndex - b\.zIndex\)/);
    // 增量更新：按 id 复用 marker、仅增删差异；选中态只改 class/aria/zIndex，不再全量 clearMap
    assert.match(onlineSrc, /interface MarkerEntry/);
    assert.match(onlineSrc, /let markerEntries = new Map<string, MarkerEntry>\(\)/);
    assert.match(onlineSrc, /function contentSignature\(model: AmapOnlineMarkerModel\): string/);
    assert.match(onlineSrc, /function updateCitySelection/);
    assert.match(onlineSrc, /setzIndex/);
    const applyStart = onlineSrc.indexOf("function applyMarkers");
    const applyEnd = onlineSrc.indexOf("function readFailureInfo", applyStart);
    const applyFn = onlineSrc.slice(applyStart, applyEnd);
    assert.ok(applyStart > 0 && applyEnd > applyStart);
    assert.doesNotMatch(applyFn, /clearMap|\.destroy\(/, "增量更新不得全量 clearMap/destroy");
    assert.match(applyFn, /markerEntries\.get\(model\.id\)/);
    assert.match(applyFn, /removeMarkers\(removals\)/);
    assert.match(applyFn, /addMarkers\(additions\)/);
    assert.match(onlineSrc, /function teardownMap\(\): void \{[\s\S]*?map\.clearMap\(\)[\s\S]*?map\.destroy\(\)/);
    assert.match(onlineSrc, /map\.remove\(list\)/);
    assert.match(onlineSrc, /map\.add\(list\)/);
    assert.match(onlineSrc, /map\.destroy\(\)/);
    assert.match(onlineSrc, /map\.zoomIn\(\)/);
    assert.match(onlineSrc, /map\.zoomOut\(\)/);
    assert.match(onlineSrc, /map\.setZoomAndCenter\(4, \[104\.2, 35\.8\]\)/);
    assert.match(onlineSrc, /onpointerdown=\{\(event\) => event\.stopPropagation\(\)\}/);
    assert.match(onlineSrc, /onwheel=\{\(event\) => event\.stopPropagation\(\)\}/);
    assert.match(onlineSrc, /destroyed \|\| generation !== loadGeneration/);
    assert.match(onlineSrc, /createElement\("button"\)/);
    assert.match(onlineSrc, /button\.type = "button"/);
    assert.match(onlineSrc, /event\.stopPropagation\(\)/);
    assert.match(onlineSrc, /onSelectCity\?\.\(model\.cityCode\)/);
    assert.match(onlineSrc, /textContent/);
    // marker 文案走 i18n 格式化；在线组件不再接收精确点/隐私级别 props
    assert.match(onlineSrc, /formatAmapOnlineMarkerText,\s*\n\s*resolveAmapThemeMode/);
    assert.match(onlineSrc, /function markerTextFor\(model: AmapOnlineMarkerModel\): AmapOnlineMarkerText \{[\s\S]*?formatAmapOnlineMarkerText\(model/);
    assert.doesNotMatch(onlineSrc, /preciseCityCode|preciseGroups|privacyLevel/);
    assert.match(onlineSrc, /const markerModels = \$derived\(buildAmapOnlineMarkers\(\{\s*clusters,\s*selectedCityCode,\s*roleOverlays,\s*enabledRoles,\s*\}\)\)/);
    assert.match(onlineSrc, /el\.textContent = text\.shortLabel/);
    assert.match(onlineSrc, /countEl\.textContent = text\.countLabel/);
    assert.match(onlineSrc, /onError\?: \(message: string, info\?: AmapJsFailureInfo\) => void/);
    assert.match(onlineSrc, /onError\?\.\(message, readFailureInfo\(error\)\)/);
    assert.doesNotMatch(onlineSrc, /innerHTML|insertAdjacentHTML|document\.write/);
    assert.doesNotMatch(onlineSrc, /localStorage|sessionStorage/);
    assert.doesNotMatch(onlineSrc, /console\./);
    assert.doesNotMatch(onlineSrc, /geocode|regeo|inputtips|direction|restapi|\btiles?\b/i);
    assert.match(onlineSrc, /role="status"[\s\S]*?tr\("amapOnlineMapLoading", "正在加载高德在线底图…"\)/);
    assert.match(onlineSrc, /tr\("amapOnlineMapZoomInAria", "放大地图"\)[\s\S]*?tr\("amapOnlineMapZoomOutAria", "缩小地图"\)[\s\S]*?tr\("amapOnlineMapResetAria", "重置为全国视图"\)/);

    // 主入口/其它组件不得引用新在线组件或 loader；只有离线 chunk 的 OfflineContactsMap 引用 AmapOnlineMap
    assert.doesNotMatch(loaderHostSrc, /AmapOnlineMap|amap-js-loader|amap-js-key-storage|webapi\.amap\.com/);
    assert.doesNotMatch(peopleSrc, /AmapOnlineMap|amap-js-loader|amap-js-key-storage|webapi\.amap\.com/);
    assert.doesNotMatch(regionSrc, /AmapOnlineMap|amap-js-loader|amap-js-key-storage|webapi\.amap\.com/);
    assert.deepEqual(sourceFilesContaining(/AmapOnlineMap\.svelte/), [
        "src/components/people/OfflineContactsMap.svelte",
    ]);
});

test("P1-4 样式/离线 tokens：新在线样式仅用 lvct 类与 --lvct-* token，移动端 44px，不隐藏 AMap Logo/版权，不抓取/缓存瓦片", () => {
    const styles = readStyleSources();
    const start = styles.indexOf(".lvct-offline-map__online {");
    const end = styles.indexOf("@media (max-width: 640px), (pointer: coarse) {", start);
    assert.ok(start > 0 && end > start, "应能定位在线地图样式块");
    const onlineCss = styles.slice(start, end);
    assert.doesNotMatch(onlineCss, /#[0-9a-fA-F]{3,8}\b/);
    assert.doesNotMatch(onlineCss, /\b(?:rgb|hsl)a?\(/i);
    assert.doesNotMatch(onlineCss, /\.amap-(?:logo|copyright)/, "不得用 CSS 隐藏高德 Logo/版权");
    for (const selector of [
        ".lvct-offline-map__online {",
        ".lvct-offline-map__online-note {",
        ".lvct-offline-map__online-panel {",
        ".lvct-offline-map__online-panel-note {",
        ".lvct-offline-map__online-input {",
        ".lvct-offline-map__online-alert {",
        ".lvct-offline-map__online-attribution {",
        ".lvct-offline-map__online-name {",
        ".lvct-offline-map__online-actions {",
        ".lvct-offline-map__online-guide-where {",
        ".lvct-offline-map__online-feedback--warn {",
        ".lvct-offline-map__online-dialog {",
        ".lvct-offline-map__online-config {",
        ".lvct-offline-map__online-config-fullnote {",
        ".lvct-offline-map__online-field-label {",
        ".lvct-offline-map__online-field-badge {",
        ".lvct-offline-map__online-input-row {",
        ".lvct-offline-map__online-eye-btn {",
        ".lvct-offline-map__online-saved-row {",
        ".lvct-offline-map__online-saved-mask {",
        ".lvct-offline-map__online-field-error {",
        ".lvct-offline-map__online-clear-confirm {",
        ".lvct-offline-map__online-error-details {",
        ".lvct-offline-map__privacy-note--online {",
        ".lvct-offline-map__precise-paused {",
        ".lvct-offline-map__person-redline {",
        ".lvct-amap-online {",
        ".lvct-amap-online__map {",
        ".lvct-amap-online__loading",
        ".lvct-amap-online__zoom-ctrls {",
        ".lvct-amap-online__zoom-btn {",
        ".lvct-amap-marker--city {",
        ".lvct-amap-marker--role[data-role=\"work\"] {",
        ".lvct-amap-marker--precise {",
    ]) {
        assert.ok(onlineCss.includes(selector), `缺少样式 ${selector}`);
    }
    assert.match(onlineCss, /\.lvct-offline-map__online\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?flex-wrap:\s*wrap;[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/);
    assert.match(onlineCss, /\.lvct-offline-map__online-note\s*\{[\s\S]*?font-size:\s*12px;[\s\S]*?overflow-wrap:\s*anywhere;/);
    assert.match(onlineCss, /\.lvct-offline-map__online-feedback\s*\{[\s\S]*?color:\s*var\(--lvct-text-2\);/);
    assert.match(onlineCss, /\.lvct-offline-map__online-feedback--warn\s*\{\s*color:\s*var\(--lvct-warn\);/);
    assert.match(onlineCss, /\.lvct-offline-map__online-feedback--error\s*\{\s*color:\s*var\(--lvct-danger\);/);
    assert.match(onlineCss, /\.lvct-offline-map__online-actions\s*\{[\s\S]*?margin-left:\s*auto;/);
    assert.match(onlineCss, /\.lvct-offline-map__online-dot\[data-state="fallback"\]\s*\{\s*background:\s*var\(--lvct-warn\);/);
    assert.match(onlineCss, /\.lvct-offline-map__online-dialog\s*\{\s*width:\s*min\(560px,\s*92vw\);/);
    assert.match(onlineCss, /\.lvct-amap-online\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?inset:\s*0;/);
    assert.match(onlineCss, /\.lvct-amap-online__zoom-ctrls\s*\{[\s\S]*?top:\s*10px;[\s\S]*?right:\s*10px;/);
    // 角色/精确点 marker 仅装饰不拦截指针；城市真实 button 仍可聚焦可点
    assert.match(onlineCss, /\.lvct-amap-marker--role,\s*\.lvct-amap-marker--precise\s*\{[\s\S]*?pointer-events:\s*none;/);
    assert.match(onlineCss, /\.lvct-offline-map__online-panel-note\s*\{[\s\S]*?font-size:\s*12px;[\s\S]*?overflow-wrap:\s*anywhere;/);
    assert.doesNotMatch(styles, /\.amap-(?:logo|copyright)/);
    assert.match(styles, /@media \(max-width: 640px\), \(pointer: coarse\)[\s\S]*?\.lvct-offline-map__online-toggle,[\s\S]*?\.lvct-offline-map__online-settings,[\s\S]*?min-height:\s*44px/);
    assert.match(styles, /@media \(max-width: 640px\), \(pointer: coarse\)[\s\S]*?\.lvct-amap-online__zoom-btn\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/);
    assert.match(styles, /@container lvct-offline-map \(max-width: 760px\)[\s\S]*?\.lvct-offline-map__online-toggle,[\s\S]*?min-height:\s*44px/);
    assert.match(styles, /\.lvct-offline-map--mobile\s*\{[\s\S]*?\.lvct-offline-map__online-input\s*\{[\s\S]*?min-height:\s*44px/);
    // 获取步骤/错误码 summary 与显隐/内联动作按钮三套触控规则均 ≥44px
    const summaryTouchRules = styles.match(/\.lvct-offline-map__online-guide-details > summary,\s*\.lvct-offline-map__online-error-details > summary\s*\{\s*min-height:\s*44px;/g) ?? [];
    assert.ok(summaryTouchRules.length >= 3, `获取步骤/错误码 summary 三套触控规则都应 ≥44px，实际 ${summaryTouchRules.length}`);
    const eyeTouchRules = styles.match(/\.lvct-offline-map__online-eye-btn,/g) ?? [];
    assert.ok(eyeTouchRules.length >= 3, `显隐按钮三套触控规则都应存在，实际 ${eyeTouchRules.length}`);
    // 新模块没有瓦片抓取/缓存或网络请求
    for (const file of ["src/libs/amap-js-loader.ts", "src/components/people/AmapOnlineMap.svelte", "src/domain/amap-js.ts"]) {
        const src = read(file);
        assert.doesNotMatch(src, /\b(?:fetch|fetchPost|fetchSync)\s*\(|XMLHttpRequest|geocode|regeo|inputtips|direction|restapi|\btiles?\b|cacheStorage/i, file);
    }
});

test("P1-5 README 合规/隐私声明同步且保留既有地图外链边界断言", () => {
    const zh = read("README.md");
    const en = read("README.en-US.md");
    assert.match(zh, /高德在线底图.*默认关闭|可选「高德在线底图」默认关闭/);
    assert.match(zh, /本机 localStorage/);
    assert.match(zh, /不进导出\/备份\/云同步/);
    assert.match(zh, /个人开发者配额有限/);
    assert.match(zh, /商业用途须自行取得高德授权/);
    assert.match(zh, /版权\/审图号以高德底图标注为准/);
    assert.match(zh, /加载失败.*自动回退离线示意底图/);
    assert.match(zh, /不向高德发送姓名、电话、备注或完整地址/);
    assert.match(zh, /在线底图激活时「精确点 · 仅本机」层禁用（仅离线可用）/);
    assert.match(zh, /不会把精确点坐标交给高德 JS SDK/);
    assert.match(zh, /在线底图 Key（Web 端 JS API Key）/);
    assert.match(zh, /地址搜索 Key（Web 服务 Key）/);
    assert.match(zh, /两处互相指引并明确说明不通用/);
    assert.match(zh, /更换 Key 时旧安全密钥不会静默沿用/);
    assert.match(zh, /清除本机 Key 需二次确认/);
    assert.match(en, /Optional AMap JS API 2\.0 online base map \(off by default\)/);
    assert.match(en, /localStorage/);
    assert.match(en, /personal developer quota is limited/i);
    assert.match(en, /commercial use requires your own AMap license/i);
    assert.match(en, /approval number follow the AMap base map/i);
    assert.match(en, /failures\/timeouts fall back automatically to the offline schematic map/i);
    assert.match(en, /sends no names, phones, notes, or full addresses/);
    assert.match(en, /While the online base map is active, the "Precise points · this device only" layer is disabled \(offline only\)/);
    assert.match(en, /precise-point coordinates are never handed to the AMap JS SDK/);
    assert.match(en, /online base map Key \(Web-side JS API Key\)/i);
    assert.match(en, /address search Key \(Web service Key\)/i);
    assert.match(en, /not interchangeable/i);
    assert.match(en, /replacing the Key does not silently carry over the old security code/i);
    assert.match(en, /clearing the local Key requires a second confirmation/i);
    // 既有边界断言仍保留
    assert.match(zh, /仅发送这一条地址 keyword/);
    assert.match(zh, /不包含姓名、电话、联系人列表或其他地址/);
    assert.match(en, /only when you click AMap navigation are the selected city\/coordinates sent to AMap/);
    assert.match(en, /no name, phone, contact list or other addresses/);
    assert.doesNotMatch(zh, /全国 3,237 区县纯离线地图/);
    assert.doesNotMatch(en, /3,237 districts\/counties geojson/);
});

test("P1-2b Loader 错误分类：脚本失败/超时/Key 类型/安全密钥/域名白名单/配额可区分，detail 仅含大写错误码且不含 Key/URL", async () => {
    // 脚本加载失败 → network
    resetAmapJsLoaderStateForTest();
    const scriptFail = makeFakeEnv();
    const pScript = loadAmapJs({ key: "script-key-secret", securityCode: "sec-script-secret", env: scriptFail.env });
    scriptFail.head.children[0].onerror?.(new Error("failed to load https://webapi.amap.com/loader.js"));
    await assert.rejects(pScript, (error: any) => {
        assert.equal(error instanceof Error, true);
        assert.equal(error.message, AMAP_JS_GENERIC_ERROR);
        assert.equal(error.code, "network");
        assert.doesNotMatch(`${error.message} ${error.detail ?? ""}`, /script-key-secret|sec-script-secret/);
        assert.doesNotMatch(`${error.message} ${error.detail ?? ""}`, /https?:|webapi\.amap/i);
        return true;
    });

    // 脚本超时 → timeout
    resetAmapJsLoaderStateForTest();
    const slow = makeFakeEnv();
    const pTimeout = loadAmapJs({ key: "slow-key-secret", timeoutMs: 20, env: slow.env });
    await assert.rejects(pTimeout, (error: any) => {
        assert.equal(error.message, AMAP_JS_GENERIC_ERROR);
        assert.equal(error.code, "timeout");
        return true;
    });

    const cases: Array<{ raw: string; code: string; detail?: string }> = [
        { raw: "INVALID_USER_KEY for key TOPSECRETKEY", code: "key-type", detail: "INVALID_USER_KEY" },
        { raw: "USERKEY_PLAT_NOMATCH key TOPSECRETKEY", code: "key-type", detail: "USERKEY_PLAT_NOMATCH" },
        { raw: "INVALID_USER_SCODE security TOPSECRETKEY", code: "security-code", detail: "INVALID_USER_SCODE" },
        { raw: "INVALID_USER_DOMAIN https://example.com", code: "domain", detail: "INVALID_USER_DOMAIN" },
        { raw: "DAILY_QUERY_OVER_LIMIT", code: "quota", detail: "DAILY_QUERY_OVER_LIMIT" },
        { raw: "ERR_NETWORK while loading TOPSECRETKEY", code: "network", detail: "ERR_NETWORK" },
        { raw: "request TIMEOUT", code: "timeout", detail: "TIMEOUT" },
        { raw: "unknown failure TOPSECRETKEY https://webapi.amap.com/loader.js", code: "load-failed", detail: undefined },
    ];
    for (const item of cases) {
        resetAmapJsLoaderStateForTest();
        const { env, win, head } = makeFakeEnv();
        const pending = loadAmapJs({ key: "TOPSECRETKEY", securityCode: "TOPSECRETSEC", env });
        win.AMapLoader = { load: () => Promise.reject(new Error(item.raw)) };
        head.children[0].onload?.();
        await assert.rejects(pending, (error: any) => {
            assert.equal(error instanceof Error, true);
            assert.equal(error.message, AMAP_JS_GENERIC_ERROR, `失败必须统一通用文案: ${item.raw}`);
            assert.equal(error.code, item.code, `分类错误: ${item.raw}`);
            if (item.detail) assert.equal(error.detail, item.detail, `错误码应为 ${item.detail}: ${item.raw}`);
            else assert.equal(error.detail, undefined);
            const exposed = `${error.message} ${error.detail ?? ""}`;
            assert.doesNotMatch(exposed, /TOPSECRETKEY|TOPSECRETSEC/);
            assert.doesNotMatch(exposed, /https?:|webapi\.amap|loader\.js/i);
            return true;
        });
    }
    resetAmapJsLoaderStateForTest();
});

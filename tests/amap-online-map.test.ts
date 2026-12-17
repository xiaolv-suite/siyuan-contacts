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
    resolveAmapThemeMode,
} from "../src/domain/amap-js.ts";
import type {
    CityPrecisePointGroup,
    MapCityCluster,
    OfflineMapRoleOverlays,
} from "../src/domain/offline-map.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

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
    assert.match(shanghai.title, /上海 · 2 位联系人/);
    assert.match(shanghai.title, /1 位 60 天\+未联/);
    assert.match(shanghai.ariaLabel, /点击选中该城/);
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
    assert.equal(workMarker.shortLabel, "工2");
    assert.equal(workMarker.count, 2);
    assert.equal(workMarker.offsetX, -22);
    assert.equal(workMarker.offsetY, -24);
    assert.equal(workMarker.zIndex, 120);
    const schoolMarker = roleMarkers.find((marker) => marker.role === "school");
    assert.ok(schoolMarker);
    assert.equal(schoolMarker.offsetX, -22);
    assert.equal(schoolMarker.offsetY, -46);
    assert.equal(schoolMarker.zIndex, 120);
    assert.match(workMarker.title, /工作叠加图层 · 上海 · 2 人/);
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
    assert.equal(precise.countLabel, "2人");
    assert.equal(precise.offsetX, 0);
    assert.equal(precise.offsetY, 18);
    assert.equal(precise.zIndex, 125);
    assert.ok(shanghai.zIndex > cityMarkers.find((marker) => marker.cityCode === "320500")!.zIndex);
    assert.ok(cityMarkers.find((marker) => marker.cityCode === "320500")!.zIndex > precise.zIndex);
    assert.ok(precise.zIndex > workMarker.zIndex);
    assert.match(precise.title, /张三（居住）/);
    assert.match(precise.title, /李四（工作）/);
    assert.match(precise.title, /2 人 \/ 2 点/);
    for (const marker of [...withRoles, ...preciseMarkers]) {
        const text = `${marker.title} ${marker.ariaLabel}`;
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

    // 地图组件：默认关闭、设置面板、清除/取消、回退 alert 与重试、在线覆盖层、守卫与归属提示
    assert.match(mapSrc, /import AmapOnlineMap from "\.\/AmapOnlineMap\.svelte"/);
    assert.doesNotMatch(mapSrc, /from "\.\.\/\.\.\/libs\/amap-js-loader"/);
    assert.match(mapSrc, /let onlineRequested = \$state\(false\)/);
    assert.match(mapSrc, /let onlineSession = \$state<\{ key: string; securityCode: string \} \| null>\(null\)/);
    assert.match(mapSrc, /const onlineActive = \$derived\(onlineRequested && onlineSession !== null\)/);
    assert.match(mapSrc, /aria-pressed=\{onlineActive\}/);
    assert.match(mapSrc, /<span>\{tr\("offlineMapOnlineTitle", "高德在线底图"\)\}<\/span>/);
    assert.match(mapSrc, /aria-expanded=\{onlineKeyPanelOpen\}/);
    assert.match(mapSrc, /保存并启用/);
    assert.match(mapSrc, /清除本机 Key/);
    assert.match(mapSrc, /取消/);
    assert.match(mapSrc, /重试在线底图/);
    assert.match(mapSrc, /role="alert"/);
    assert.match(mapSrc, /role="status"/);
    assert.match(mapSrc, /type="password"[\s\S]*?autocomplete="off"[\s\S]*?spellcheck="false"[\s\S]*?maxlength="128"/);
    assert.match(mapSrc, /Web 端 JS API Key/);
    assert.match(mapSrc, /安全密钥/);
    assert.match(mapSrc, /2021-12-02 后申请的 Key 通常必填/);
    assert.match(mapSrc, /已保存（不回显），留空保持原值/);
    assert.match(mapSrc, /readAmapJsCredentials\(/);
    assert.match(mapSrc, /writeAmapJsCredentials\(/);
    assert.match(mapSrc, /clearAmapJsCredentials\(/);
    // 常显说明压缩为简短一条，关键披露仍可读；详细本机存储提示放入设置面板（文案走 i18n key，中文兜底保持原文）
    const onlineNoteMatch = mapSrc.match(/<p class="lvct-offline-map__online-note">\s*\{tr\("offlineMapOnlineNote", "([\s\S]*?)"\)\}\s*<\/p>/);
    assert.ok(onlineNoteMatch, "应存在常显在线底图说明");
    const onlineNoteText = onlineNoteMatch[1].replace(/\s+/g, " ").trim();
    assert.ok([...onlineNoteText].length >= 80 && [...onlineNoteText].length <= 120, `常显说明应约 90-110 字，实际 ${[...onlineNoteText].length}`);
    assert.match(onlineNoteText, /默认关闭/);
    assert.match(onlineNoteText, /开启需联网加载高德官方 JS API 2\.0 及底图/);
    assert.match(onlineNoteText, /自备 Web 端 Key\/安全密钥仅明文存本机 localStorage/);
    assert.match(onlineNoteText, /个人配额有限/);
    assert.match(onlineNoteText, /商用须获高德授权/);
    assert.match(onlineNoteText, /版权\/审图号以底图标注为准/);
    assert.match(onlineNoteText, /失败自动回退离线/);
    assert.match(mapSrc, /class="lvct-offline-map__online-panel-note"/);
    assert.match(mapSrc, /请勿在共用电脑保存/);
    assert.match(mapSrc, /不进导出\/备份\/云同步/);
    assert.match(mapSrc, /在线底图 © 高德地图（版权\/审图号以底图标注为准）/);
    assert.match(mapSrc, /class="lvct-offline-map__online-state" role="status"/);
    assert.match(mapSrc, /onlineKeyDraft/);
    assert.match(mapSrc, /onlineSecurityDraft/);
    // 输入框不把已保存 Key 写入 DOM 文本（初始值为空草稿状态）
    assert.match(mapSrc, /value=\{onlineKeyDraft\}/);
    assert.match(mapSrc, /value=\{onlineSecurityDraft\}/);
    assert.doesNotMatch(mapSrc, /value=\{[^}]*readAmapJs|value=\{[^}]*credentials/);
    // 保存并启用成功后：关闭面板、清空草稿与成功文案；错误/非法分支提前 return 保持面板打开
    const saveStart = mapSrc.indexOf("function handleSaveOnlineCredentials");
    const saveEnd = mapSrc.indexOf("function handleClearOnlineCredentials", saveStart);
    const saveFn = mapSrc.slice(saveStart, saveEnd);
    assert.ok(saveStart > 0 && saveEnd > saveStart);
    assert.equal((saveFn.match(/onlineKeyPanelOpen = false;/g) ?? []).length, 1);
    assert.match(saveFn, /onlineKeyDraft = "";[\s\S]*?onlineSecurityDraft = "";[\s\S]*?onlineKeyMessage = "";[\s\S]*?onlineKeyPanelOpen = false;[\s\S]*?hasStoredOnlineKey = true;[\s\S]*?startOnlineMap\(\);/);
    assert.doesNotMatch(saveFn, /已保存到本机 localStorage|正在启用在线底图/);
    // 在线激活时 aria-label 切换到在线说明（走 i18n key + 中文兜底），保留 role=application / aria-keyshortcuts 字面量
    assert.match(mapSrc, /aria-label=\{onlineActive\s*\?\s*tr\("offlineMapCanvasAriaOnline", "高德在线底图；联系人标记本地绘制，正文按钮可操作"\)\s*:\s*tr\("offlineMapCanvasAriaOffline", "离线中国省市人脉分布矢量地图；方向键平移，\+ 或 - 缩放，0 重置"\)\}/);
    assert.match(mapSrc, /role="application"/);
    assert.match(mapSrc, /aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown \+ - = 0"/);

    // 离线画布处理器 online active 守卫
    const keydownStart = mapSrc.indexOf("function handleMapCanvasKeydown");
    const wheelStart = mapSrc.indexOf("function handleWheel");
    const pointerStart = mapSrc.indexOf("function handlePointerDown");
    assert.ok(keydownStart > 0 && wheelStart > 0 && pointerStart > 0);
    assert.match(mapSrc.slice(keydownStart, keydownStart + 220), /if \(onlineActive\) return;/);
    assert.match(mapSrc.slice(wheelStart, wheelStart + 180), /if \(onlineActive\) return;/);
    assert.match(mapSrc.slice(pointerStart, pointerStart + 180), /if \(onlineActive\) return;/);

    // 在线覆盖层挂在现有 .lvct-map-canvas 内，在线时离线 SVG/缩放/提示不渲染，失败回退离线
    assert.match(mapSrc, /class:lvct-map-canvas--online=\{onlineActive\}/);
    assert.match(mapSrc, /\{#if onlineActive && onlineSession\}[\s\S]*?<AmapOnlineMap[\s\S]*?apiKey=\{onlineSession\.key\}[\s\S]*?onSelectCity=\{selectCityByCode\}[\s\S]*?onReady=\{handleOnlineReady\}[\s\S]*?onError=\{handleOnlineError\}[\s\S]*?\{:else\}[\s\S]*?<svg/);
    assert.match(mapSrc, /const ONLINE_FAILURE_MESSAGE = "高德在线底图加载失败，已自动回退离线示意底图/);
    assert.match(mapSrc, /onlineStatus = "fallback"/);
    assert.match(mapSrc, /onlineSession = null/);

    // 在线组件：AMap.Map 选项/主题监听/marker 增量重建/清理/缩放控件/阻止冒泡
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
    assert.match(onlineSrc, /map\.clearMap\(\)/);
    assert.match(onlineSrc, /map\.add\(next\)/);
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
    const styles = read("src/index.scss");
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
    assert.match(en, /Optional AMap JS API 2\.0 online base map \(off by default\)/);
    assert.match(en, /localStorage/);
    assert.match(en, /personal developer quota is limited/i);
    assert.match(en, /commercial use requires your own AMap license/i);
    assert.match(en, /approval number follow the AMap base map/i);
    assert.match(en, /failures\/timeouts fall back automatically to the offline schematic map/i);
    assert.match(en, /sends no names, phones, notes, or full addresses/);
    // 既有边界断言仍保留
    assert.match(zh, /仅发送这一条地址 keyword/);
    assert.match(zh, /不包含姓名、电话、联系人列表或其他地址/);
    assert.match(en, /only when you click AMap navigation are the selected city\/coordinates sent to AMap/);
    assert.match(en, /no name, phone, contact list or other addresses/);
    assert.doesNotMatch(zh, /全国 3,237 区县纯离线地图/);
    assert.doesNotMatch(en, /3,237 districts\/counties geojson/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
    buildAmapAddressUri,
    buildAmapLaunchPlan,
    buildAmapMarkerUri,
    buildAmapNativeUri,
} from "../src/domain/amap-uri.ts";
import { launchAmapAddress, type AmapLaunchDeps } from "../src/domain/amap-launch.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const address = "江苏省南京市鼓楼区集庆门大街270号";
const coords = { lng: 118.769982, lat: 32.062516 };

function fakeDeps(patch: Partial<AmapLaunchDeps> = {}) {
    const native: string[] = [];
    const web: string[] = [];
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    let visibility: (() => void) | null = null;
    let hidden = false;
    const deps: AmapLaunchDeps = {
        platform: "android",
        openNative: (uri) => native.push(uri),
        openWeb: (uri) => web.push(uri),
        schedule: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
        cancel: (handle) => { timers.delete(handle as number); },
        isPageHidden: () => hidden,
        onVisibilityChange: (fn) => { visibility = fn; return () => { visibility = null; }; },
        ...patch,
    };
    return {
        deps, native, web,
        setHidden(value: boolean) { hidden = value; },
        fireVisibility() { visibility?.(); },
        fireTimers() { for (const fn of [...timers.values()]) fn(); timers.clear(); },
        pending: () => timers.size,
    };
}

test("手机原生 scheme：有坐标走 viewMap，无坐标走地点搜索；只含单条地址", () => {
    const marker = buildAmapNativeUri(address, coords, "android");
    assert.ok(marker.startsWith("androidamap://viewMap?"), marker);
    assert.match(marker, /poiname=/);
    assert.match(marker, /lat=32\.062516/);
    assert.match(marker, /lon=118\.769982/);
    assert.equal(marker.includes("13800138000"), false);

    const ios = buildAmapNativeUri(address, coords, "ios");
    assert.ok(ios.startsWith("iosamap://viewMap?"), ios);

    const search = buildAmapNativeUri(address, null, "android");
    assert.ok(search.startsWith("androidamap://poi?"), search);
    assert.equal(new URLSearchParams(search.slice(search.indexOf("?") + 1)).get("keywords"), address);
    assert.equal(buildAmapNativeUri("", coords, "android"), "");
});

test("打开计划：桌面只给 web；手机原生与 web 兜底同时给出，web 仍保持无坐标=关键词", () => {
    const desktop = buildAmapLaunchPlan(address, coords, "desktop");
    assert.equal(desktop.native, "");
    assert.equal(desktop.web, buildAmapMarkerUri(coords.lng, coords.lat, address));

    const phone = buildAmapLaunchPlan(address, coords, "android");
    assert.notEqual(phone.native, "");
    assert.equal(phone.web, buildAmapAddressUri(address, coords));

    const searchPlan = buildAmapLaunchPlan(address, null, "ios");
    assert.ok(searchPlan.native.startsWith("iosamap://poi?"));
    assert.equal(searchPlan.web, buildAmapAddressUri(address, null));

    assert.deepEqual(buildAmapLaunchPlan("   ", coords, "android"), { web: "", native: "" });
});

test("确认后打开：先唤起 App；可见时回退 web 一次，已隐藏则不再打开浏览器", () => {
    const first = fakeDeps();
    assert.equal(launchAmapAddress(address, coords, first.deps), true);
    assert.equal(first.native.length, 1);
    assert.equal(first.web.length, 0, "唤起 App 后不得立即打开浏览器");
    first.fireTimers();
    assert.equal(first.web.length, 1, "App 未接管时必须回退 web");

    const second = fakeDeps();
    launchAmapAddress(address, coords, second.deps);
    second.setHidden(true);
    second.fireVisibility();
    second.fireTimers();
    assert.equal(second.web.length, 0, "页面已隐藏说明 App 已接管，不得重复打开 web");
    assert.equal(second.pending(), 0, "接管后必须取消回退计时器");

    const third = fakeDeps();
    third.deps.openNative = () => { throw new Error("scheme blocked"); };
    assert.equal(launchAmapAddress(address, coords, third.deps), true);
    assert.equal(third.web.length, 1, "scheme 抛错时立即回退 web");
});

test("确认后打开：桌面直接 web、空地址零跳转", () => {
    const desktop = fakeDeps({ platform: "desktop" });
    assert.equal(launchAmapAddress(address, coords, desktop.deps), true);
    assert.equal(desktop.native.length, 0);
    assert.equal(desktop.web.length, 1);
    assert.equal(desktop.web[0], buildAmapMarkerUri(coords.lng, coords.lat, address));

    const empty = fakeDeps();
    assert.equal(launchAmapAddress("  ", coords, empty.deps), false);
    assert.equal(empty.native.length + empty.web.length, 0);
});

test("接线：详情确认走 launchAmapAddress；手机地址行内嵌高德入口，桌面仍用独立行", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    const lib = read("src/libs/amap-launch.ts");
    const scss = read("src/index.scss");

    assert.match(detail, /import \{ launchAmapAddress \} from "\.\.\/\.\.\/libs\/amap-launch\.ts"/);
    assert.match(detail, /launchAmapAddress\(address, coords\)/);
    assert.doesNotMatch(detail, /openConfirmedAmapAddress/);
    assert.match(detail, /lvct-detail__address-amap lvct-detail__address-amap--inline/);
    assert.match(lib, /platformUtils/);
    assert.match(lib, /openByMobile/);
    assert.match(lib, /open\(uri, "_blank", "noopener,noreferrer"\)/);

    assert.match(scss, /\.lvct-detail__address-amap--inline \{\s*display: none;/);
    assert.match(scss, /\.lvct-detail__address-foot \{\s*display: none;/);
    assert.match(scss, /\.lvct-detail__address-amap--inline \{[\s\S]{0,160}?display: inline-flex;/);
    // FIX msg#9997/9998：手机行内高德胶囊是唯一点击目标，热区必须 ≥44px。
    assert.match(scss, /\.lvct-detail__address-amap--inline \{[\s\S]{0,200}?min-height: 44px;/);
});

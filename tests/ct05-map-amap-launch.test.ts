/**
 * CT-05（代码审查清单 P1）：地图页外链统一走高德启动通道。
 * - OfflineContactsMap 不再直接 window.open 或自行拼 URI，全部调 libs/amap-launch.launchAmapAddress；
 * - 桌面落 web（marker/search），移动优先原生 App + 可见回退 web；
 * - 三个入口的参数保持原语义：联系人地址+坐标 / 保存地址+坐标 / 城市+坐标。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { launchAmapAddress } from "../src/domain/amap-launch.ts";
import type { AmapLaunchDeps } from "../src/domain/amap-launch.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const mapSrc = read("src/components/people/OfflineContactsMap.svelte");

function deps(overrides: Partial<AmapLaunchDeps> = {}): AmapLaunchDeps & { native: string[]; web: string[] } {
    const native: string[] = [];
    const web: string[] = [];
    return {
        platform: "desktop",
        openNative: (uri) => native.push(uri),
        openWeb: (uri) => web.push(uri),
        schedule: () => 1,
        cancel: () => {},
        isPageHidden: () => false,
        onVisibilityChange: () => () => {},
        native,
        web,
        ...overrides,
    };
}

test("CT-05：地图组件走统一 launchAmapAddress 通道，无直接 window.open/自拼 URI", () => {
    assert.match(mapSrc, /import \{ launchAmapAddress \} from "\.\.\/\.\.\/libs\/amap-launch\.ts";/);
    assert.ok(!mapSrc.includes("window.open("), "地图组件不再直接 window.open");
    assert.ok(!mapSrc.includes("openExternalUri"), "旧 openExternalUri 通道已移除");
    assert.ok(!mapSrc.includes("buildAmapAddressUri("), "不再在地图组件自拼地址 URI");
    assert.ok(!mapSrc.includes("buildAmapNavigationUri("), "不再在地图组件自拼城市 URI");

    const navStart = mapSrc.indexOf("function requestPersonNavigation");
    const nav = mapSrc.slice(navStart, navStart + 900);
    assert.match(nav, /launchAmapAddress\(target\.address, \{ lng: target\.lng, lat: target\.lat \}\)/, "直接导航联系人");
    const saveFn = mapSrc.slice(mapSrc.indexOf("async function saveNavigationAddressAndOpen"), mapSrc.indexOf("function openCityMapInstead"));
    assert.match(saveFn, /launchAmapAddress\(address, coords\)/, "保存地址后导航");
    const skipFn = mapSrc.slice(mapSrc.indexOf("function openCityMapInstead"), mapSrc.indexOf("const PERSPECTIVES"));
    assert.match(skipFn, /launchAmapAddress\(city, \{ lng, lat \}\)/, "市区地图回退");
    assert.equal((mapSrc.match(/launchAmapAddress\(/g) ?? []).length, 3, "3 处调用全部走统一通道");
});

test("CT-05：桌面落高德 web；移动优先原生 App 并在未接管时回退 web（参数语义不变）", () => {
    // 联系人地址 + 坐标
    const desktop = deps();
    assert.equal(launchAmapAddress("南京市鼓楼区中山路 1 号", { lng: 118.79, lat: 32.06 }, desktop), true);
    assert.equal(desktop.native.length, 0);
    assert.match(desktop.web[0], /^https:\/\/uri\.amap\.com\/marker\?position=118\.79,32\.06/);
    assert.match(desktop.web[0], /name=%E5%8D%97%E4%BA%AC/);

    // 移动：保存地址后导航（android 原生 + 回退 web）
    let fallback: (() => void) | undefined;
    const android = deps({ platform: "android", schedule: (fn) => { fallback = fn; return 1; }, isPageHidden: () => false });
    assert.equal(launchAmapAddress("南京市鼓楼区中山路 1 号", { lng: 118.79, lat: 32.06 }, android), true);
    assert.equal(android.native.length, 1);
    assert.match(android.native[0], /^androidamap:\/\/viewMap\?.*lat=32\.06&lon=118\.79/);
    assert.equal(android.web.length, 0);
    fallback?.();
    assert.equal(android.web.length, 1);
    assert.match(android.web[0], /^https:\/\/uri\.amap\.com\/marker\?position=118\.79,32\.06/);

    // 市区回退：城市 + 坐标 → 桌面 marker（无坐标时 search）
    const city = deps();
    assert.equal(launchAmapAddress("南京市", { lng: 118.7969, lat: 32.0603 }, city), true);
    assert.match(city.web[0], /^https:\/\/uri\.amap\.com\/marker\?position=118\.7969,32\.0603/);
    const cityNoCoords = deps();
    assert.equal(launchAmapAddress("南京市", undefined, cityNoCoords), true);
    assert.match(cityNoCoords.web[0], /^https:\/\/uri\.amap\.com\/search\?keyword=/);
});

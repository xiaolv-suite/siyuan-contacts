// 测试专用 ESM 解析补丁：TypeScript 源码里的无后缀相对导入（如 lv-notice-kit 的
// `import { lvChunkRuntime } from "./lv-safe-mode"`）在 Node 原生 TS 下默认不补扩展名。
// 仅当默认解析失败且说明符是无后缀相对路径时，追加 .ts 再试一次；不改变其它解析规则。
import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (
        error?.code === "ERR_MODULE_NOT_FOUND" &&
        specifier.startsWith(".") &&
        !/\.[a-z0-9]+$/i.test(specifier)
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw error;
    }
  },
});

// W5-B3：withDocLock/日记链路已下沉到 lv-kit-compass-daily 子分包；node --test 纯单测
// 没有浏览器脚本注入，预登记该分包入口，等价浏览器加载 public/lv-kit-compass-daily.js。
const kitPublicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const g = globalThis;
if (typeof g.window === "undefined") {
  g.window = g;
  const eventTarget = new EventTarget();
  if (typeof g.addEventListener !== "function") g.addEventListener = eventTarget.addEventListener.bind(eventTarget);
  if (typeof g.removeEventListener !== "function") g.removeEventListener = eventTarget.removeEventListener.bind(eventTarget);
  if (typeof g.dispatchEvent !== "function") g.dispatchEvent = eventTarget.dispatchEvent.bind(eventTarget);
}
// 测试进程里有 window 时 notice-kit ticker 会建立常驻 setInterval；unref 仅避免阻止进程退出，不改变计时行为。
const nativeSetInterval = globalThis.setInterval;
globalThis.setInterval = function (fn, ms, ...args) {
  const timer = nativeSetInterval.call(this, fn, ms, ...args);
  if (timer && typeof timer.unref === "function") timer.unref();
  return timer;
};
const dailyCode = fs.readFileSync(path.join(kitPublicDir, "lv-kit-compass-daily.js"), "utf8");
const dailyMod = { exports: {} };
new Function("module", "exports", dailyCode)(dailyMod, dailyMod.exports);
const dailyEntry = g.__LV_KIT_CHUNKS__?.["lv-kit-compass-daily"] ?? dailyMod.exports;
g.__LV_KIT_CHUNKS__ = { ...(g.__LV_KIT_CHUNKS__ || {}), "lv-kit-compass-daily": dailyEntry };

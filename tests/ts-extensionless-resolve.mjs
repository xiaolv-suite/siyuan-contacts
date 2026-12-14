// 测试专用 ESM 解析补丁：TypeScript 源码里的无后缀相对导入（如 lv-notice-kit 的
// `import { lvChunkRuntime } from "./lv-safe-mode"`）在 Node 原生 TS 下默认不补扩展名。
// 仅当默认解析失败且说明符是无后缀相对路径时，追加 .ts 再试一次；不改变其它解析规则。
import { registerHooks } from "node:module";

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

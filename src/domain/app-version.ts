/**
 * 插件版本常量（与根目录 plugin.json 的 version 保持一致）。
 * 仅用于本地提醒去重等运行时判定，不替代发布脚本对 plugin.json 的读取；
 * tests/phase1-contacts-p01-p04-p11.test.ts 会断言两者一致，升版本时请同步更新。
 */
export const CONTACTS_PLUGIN_VERSION = "2026.12.33.1";

# 小驴人脉 v2027.1.1 发布说明

- 版本：`v2027.1.1`（三段 CalVer）
- 发布日期：2027-01-02
- 适用：思源笔记 3.8.5+（原生数据库属性视图）
- 变更说明：[docs/v2027.1.1-change-log.md](../v2027.1.1-change-log.md)

## 本版说明

`v2027.1.1` 为小驴人脉 2027.1.1 收尾版（PR #153–#156）：
- **兼容读门禁**：新增 `src/domain/compat-read-gate.ts` 接入 `lv-boundary-schema`，覆盖迁移清单 v2 / 迁移备份 v2 / 迁移包 v1 / 交互备份 v1 / 联合灾备包 v2 五个持久化边界；未来/未知版本 fail-closed；新增 8 份真实历史快照 fixtures 与串行迁移链回归。
- **窗口失效总线与 B8 桥写**：`data-events.ts` 跨窗口失效迁移至 `lv-window-bus` `createWindowInvalidationBus`（保留本地 CustomEvent 与可销毁订阅语义，`onunload` 释放）；门面问值/纪念日桥写迁移 `callBridgeOutcome`（显式 `accessMode: "write"`）。
- **内核端点契约与预算**：接入共享内核端点契约（39 端点 / 4 nonKernel，3.9 全量零 diff、4.0 字段级 diff）；bundle ratchet 基线收紧 `707022 -> 686065`，Doctor 预算常量同步 `699786`。
- **kit 投影**：同步根仓 #109 T-W3-13 PR2（`lv-notice-kit` 只读判定统一、`lv-kernel-mcp` / `lv-secret-host` / `ecosystem-bridge-kit` 日志有界裁剪）。

不改用户原始 Markdown、schema、数据模型与预算阈值；tracked `package.zip.sha256` 保持 `v2027.1.0` 官方 sidecar，发布后按 `v2027.1.1` Release 实际资产回写。

## 产物

- 正式发行资产大小与 SHA-256 以 `v2027.1.1` tag CI GitHub Release 及其 `package.zip.sha256` 为准。
- 本地构建快照：`dist/index.js` 2,252,650 B（gzip 689,890 B，ratchet 上限 699,786 B）、`dist/index.css` 570,794 B（gzip 73,773 B）、`dist/kernel.js` 95,324 B、`dist/plugin.json` 2,726 B（version `2027.1.1`）；`package.zip` 2,863,038 B / SHA-256 `b686c1184a0980db52641b9493fff0ecd1245f5b95fc9edc4bf8d4ddcfa70c63`（本地 Windows 快照，tracked `package.zip.sha256` 保持 `v2027.1.0` 官方 sidecar）。

## 验证

- `pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核。

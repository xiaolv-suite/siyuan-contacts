# 小驴人脉 v2026.12.74 发布说明

- 版本：`2026.12.74`（三段 CalVer，高于 `v2026.12.73`）
- 发布日期：2027-01-01
- 适用：思源笔记 3.8.5+（原生数据库属性视图）
- 变更说明：[docs/v2026.12.74-change-log.md](../v2026.12.74-change-log.md)

## 本版说明

`v2026.12.74` 为小驴人脉 WP2 共享 kit 收口统一发版（同步根仓 PR #90 / 本仓 PR #141）：
- 浅色 `--lvx-text-muted` 由 `#26262ea3` 加深至 `#26262eb0`（canvas 4.48→5.23、surface 4.63→5.44、sunken 4.30→4.99；暗色不变）。
- `src/libs/lv-notice-kit.ts` 7 处 `<12px` 字号统一抬至 `12px`。
- 根仓 `wp2-whitelist.json`（PR #91）已从 8 条清至仅剩 4 条已批准例外；8/8 仓 `wp2-gates` 0/0，通用夹具 findings 30→10（0 回归）。

不改业务功能、用户原始 Markdown、schema 与预算阈值；tracked `package.zip.sha256` 保持 `v2026.12.73` 官方 sidecar，发布后按 Release 实际资产回写。

## 产物

- 正式发行资产大小与 SHA-256 以 `v2026.12.74` tag CI GitHub Release 及其 `package.zip.sha256` 为准。

## 验证

- `pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核。

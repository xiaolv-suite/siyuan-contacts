# 小驴人脉 v2026.12.75 发布说明

- 版本：`2026.12.75`（三段 CalVer，高于 `v2026.12.74`）
- 发布日期：2027-01-01
- 适用：思源笔记 3.8.5+（原生数据库属性视图）
- 变更说明：[docs/v2026.12.75-change-log.md](../v2026.12.75-change-log.md)

## 本版说明

`v2026.12.75` 为小驴人脉数据安全与边界修复统一发版（PR #144 + 根仓 PR #94/#95）：
- **B3**：`src/api/blocks.ts` `readMarkedBlocksByRoots` 由每片 200 无 LIMIT 改为分片 `<=64` + keyset 分页（`LIMIT 64`），同步修复 `findDuplicateMarkedAttrs` 与 `findOutgoingLinkRoots`，消除后段文档误判缺失导致的重写与会前速查漏资料风险。
- **底座同步与生态修复**：同步 `lv-sync-safe-persist`（B1 卸载冲刷 + 60s 看门狗）、`lv-http`（B9 错误体超时）、`lv-batch-write`（B10 去硬编码/告警/摘要去重），以及根仓 O6 SQL 无 LIMIT 静态门禁（默认 warn）与 O2 文档清理。

不改用户原始 Markdown、schema 与预算阈值；tracked `package.zip.sha256` 保持 `v2026.12.74` 官方 sidecar，发布后按 Release 实际资产回写。

## 产物

- 正式发行资产大小与 SHA-256 以 `v2026.12.75` tag CI GitHub Release 及其 `package.zip.sha256` 为准。

## 验证

- `pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核。

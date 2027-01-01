# 小驴人脉 v2027.1.0 发布说明

- 版本：`v2027.1.0`（三段 CalVer）
- 发布日期：2027-01-01
- 适用：思源笔记 3.8.5+（原生数据库属性视图）
- 变更说明：[docs/v2027.1.0-change-log.md](../v2027.1.0-change-log.md)

## 本版说明

`v2027.1.0` 为小驴人脉 2027.1.0 统一发版（PR #147–#150 + 根仓 PR #98–#103）：
- **SQL 无 LIMIT 清零 + O6 strict**：9 个模块共 13 处查询改 `<=64` 分片 / keyset 分页 + 显式 `LIMIT`，O6 默认 strict 下 0 命中。
- **四原语首批接入**：新增宿主写守卫；`client.ts`、`mcp-write.ts`、`kernel-contacts-write.ts` 与各领域写入口统一只读拦截（返回 `HOST_READ_ONLY`，零写入零状态变更），本地 `saveData` 保持可用；MCP 审计/备份/pending 令牌接入有界裁剪；kernel goja 构建隔离宿主全局。
- **共享底座**：`lv-host-readonly` / `lv-window-bus` / `lv-bounded-log` / `lv-boundary-schema` / `ecosystem-bridge-kit` 同步 2027.1.0 投影（`generated=55`，B8 写调用 `unknown` fail-closed）。
- **红线基线**：`!important` / `position:fixed` 同步 6,697/138。

不改用户原始 Markdown、schema 与预算阈值；tracked `package.zip.sha256` 保持 `v2026.12.75` 官方 sidecar，发布后按 Release 实际资产回写。

## 产物

- 正式发行资产大小与 SHA-256 以 `v2027.1.0` tag CI GitHub Release 及其 `package.zip.sha256` 为准。

## 验证

- `pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核。

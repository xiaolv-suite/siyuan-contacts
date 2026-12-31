# 小驴人脉 v2026.12.72 发布说明

- 版本：`2026.12.72`（三段 CalVer，高于 v2026.12.71）
- 发布日期：2027-01-01
- 适用：思源笔记 3.8.5+（原生数据库属性视图）
- 兼容性：不改变用户原始 Markdown、人脉 schema、数据模型、预算阈值与 lv-kit 托管文件

## 本版亮点

本版为 12.72 统一发版之人脉仓，围绕共享请求/IAL 原语、确定性打包审计、无障碍与 12.72 共享底座收敛：

- **T-W2-16 fetch 超时 + Phase 2 lv-http / lv-ial**：API 传输（assets / map-asset / client）补默认 `AbortController` 超时并 abort 底层 fetch；接入共享 `lv-ial` / `lv-http` / `lv-kernel-readonly` / `lv-pinyin` 投影，IAL 写入与请求超时统一复用共享原语。
- **T-W2-17 wave2 薄适配**：本地 `kernel-readonly` transport 与 GH6 / 3.8 host 适配器收敛为共享 lv-kit 投影薄壳，保留既有导出名、传输形态与错误文案。
- **T-W3-03 确定性打包尾项**：新增 `repro:audit` 双构建审计与接线守卫，CI 强制校验 `dist/index.js`、`dist/index.css`、`package.zip` 双次构建 SHA 一致；新增 `tests/wave5-deterministic-zip.test.mjs`。
- **T-W2-13 无障碍**：59 处未带 key 的 `{#each}` 全部补齐稳定键（达到 0），新增静态守门测试；同步保留 axe 无障碍回归。
- **图谱时间轴跨年修复**：关系图谱时间轴跨年边界改为跟随节点日期并支持注入 `now`，修复跨年断言与显示边界。
- **T-W4-02 共享测试分片**：`ecosystem-reliability` 拆分为 5 个分片 + `_helpers` + 薄 shim，`.lv-kit.lock.json` 同步 generated=55（sourceCommit `2397956b`）。
- **T-W4-07 根仓协同**：API 契约静态基线加严、`--live` 3.9→4.0 只读兼容报告、`--compare-schema` 离线 schema diff 与纯离线 0 外网 guard/allowlist 运行时约束（根仓 PR #85/#86/#87）纳入 12.72 生态基线。

> 12.72 波次中的 T-W2-12 同步安全写盘（其他仓）与 WP2 A 类白名单清理为生态统一基线；本仓本轮无独立 T-W2-12 改动，WP2 维持既有通过基线、无新增白名单条目。

## 本地构建快照（2027-01-01，Windows，非常规发布资产）

- `dist/index.js` 2,238,604 B（gzip 684,933 B；ratchet 721,162 B / hard 760,000 B）
- `dist/index.css` 570,794 B；`dist/kernel.js` 91,817 B；`dist/plugin.json` 2,728 B（version `2026.12.72`）
- `package.zip` 2,851,460 B / SHA-256 `06058938fc36a9b5401b25a1afda5e689aee366d8118d8ac7cfa8750e7a77188`
- dist JS+CSS 合计 6,868,715 B raw / 1,910,231 B gzip（gzip level 6）
- tracked `package.zip.sha256` 保持最新 main 值不变（不预写未发布散列），正式发版资产以 `v2026.12.72` tag CI Linux Release 实测为准

## 验证清单

- `pnpm check`（types / svelte）
- `pnpm test:unit`、`pnpm test:ecosystem:reliability`
- `pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`
- `node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`
- UI 回归（`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`）与 PR CI 全绿

## 升级说明

- 直接从 v2026.12.71 升级即可，无需迁移用户 Markdown、属性视图结构或预算配置。
- 请求超时仅在网络异常/慢响应时中止并走既有错误语义，不改变正常请求结果。

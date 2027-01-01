# 小驴人脉 v2026.12.73 发布说明（v2026.12.72 补发）

- 版本：`2026.12.73`（三段 CalVer，高于 v2026.12.72；v2026.12.72 tag 因发布工作流布局检查未生成 Release，保留不动不复用）
- 发布日期：2027-01-01
- 适用：思源笔记 3.8.5+（原生数据库属性视图）
- 兼容性：不改变用户原始 Markdown、人脉 schema、数据模型、预算阈值、lv-kit 托管内容与 tracked 资产校验口径

## 本版修复

- **发布工作流布局检查（`release.yml`）**：T-W2-17 拼音迁移后包内包含 `asset/pinyin-dict.json`（位于包根 `asset/` 目录），通用发布模板默认的 `reject-^asset/` 检查会误拦合法拼音字典资产；本版将 `verify-archive-layout` 设为 `false`（与 `siyuan-home` 同口径并补注释），`bazaar-release-preflight.mjs` 仍强制校验非空 `package.zip`、包根必要文件 `README.md`/`plugin.json`/`index.js` 与 dot-prefixed 条目。
- 本版功能、数据模型、预算阈值、lv-kit 投影与 v2026.12.72 完全一致，包含：
  - **T-W2-16 fetch 超时 + lv-ial / lv-http Phase 2**：API 传输默认 `AbortController` 超时；接入共享 `lv-http` / `lv-ial` / `lv-pinyin` / `lv-kernel-readonly` 投影，IAL/HTTP 原语统一。
  - **T-W2-17 wave2 薄适配**：本地 `kernel-readonly` transport 与 GH6/3.8 host 适配器收敛为共享 lv-kit 投影薄壳。
  - **T-W3-03 确定性打包尾项**：`repro:audit` 双构建审计（`dist/index.js` / `dist/index.css` / `package.zip`）与 CI 接线守卫。
  - **T-W2-13 无障碍**：59 处未带 key 的 `{#each}` 清零并加静态守门；图谱时间轴跨年边界修复。
  - **T-W4-02 共享测试分片**：`ecosystem-reliability` 拆为 5 分片 + helpers + 薄 shim（lock generated=55）。
  - **T-W4-07 根仓护栏**：API 契约基线、`--live`/`--compare-schema` 兼容报告与纯离线 0 外网 guard 纳入生态基线。

## Release 实际资产（2027-01-01，v2026.12.73 tag CI Linux）

- Release id：`505980022`，published `2027-01-01T00:38:50Z`
- `package.zip`：`2,851,617` B / SHA-256 `3e82d82cda27766262755fc386059dbfcefc405a78148fa22dcb0d126c97f783`
- `package.zip.sha256`：`78` B / asset SHA-256 `c3c5d572df67acce310ae01a0593c90502f66acf2e3d34fa08da5dab62336894`（tracked sidecar 已回写）
- `release-provenance.json`：`10,187` B / SHA-256 `d53ce143386bd36ebd7473ed3be73082a1bc4d0bd9e52f393b508b3b30895f4f`

## 本地构建快照（2027-01-01，Windows，非常规发布资产）

- `dist/index.js` 2,238,604 B（gzip 684,933 B；ratchet 721,162 B / hard 760,000 B）
- `dist/index.css` 570,794 B；`dist/kernel.js` 91,817 B；`dist/plugin.json` 2,728 B（version `2026.12.73`）
- `package.zip` 2,851,871 B / SHA-256 `5ea2aaa8f18237123bfba3b91b799dba8dd456f51bb306195bd5b5935385d37b`（发版准备首轮快照）
- dist JS+CSS 合计 6,868,715 B raw / 1,910,232 B gzip（gzip level 6）
- tracked `package.zip.sha256` 已按 `v2026.12.73` tag CI Linux Release 实际资产回写

## 验证清单

- `pnpm check`（types / svelte）
- `pnpm test:unit`、`pnpm test:ecosystem:reliability`
- `pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`
- `node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`
- UI 回归（`pnpm test:ui` / `test:ui:mobile` / `test:axe`）与 PR CI 全绿

## 升级说明

- 从 `v2026.12.72` 直接升级到 `v2026.12.73`；用户原始 Markdown 与属性视图数据无需迁移。
- 若此前已安装 v2026.12.71 或更早版本，也可直接升级本版。

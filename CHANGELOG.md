# 更新日志 / Changelog

## v2027.1.1 - 2027-01-02

### v2027.1.1 · 收尾版：兼容读门禁、窗口失效总线、内核端点契约与预算收紧（人脉）
> 承接 `v2027.1.0`。本版为 2027.1.1 收尾版之人脉仓：新增 `src/domain/compat-read-gate.ts` 接入 `lv-boundary-schema`，覆盖迁移清单 v2 / 迁移备份 v2 / 迁移包 v1 / 交互备份 v1 / 联合灾备包 v2 五个持久化边界，配 8 份真实历史快照 fixtures、当前读写链、未来版本 fail-closed 与串行迁移链回归；`data-events.ts` 跨窗口失效迁移至 `lv-window-bus` `createWindowInvalidationBus`（保留本地 CustomEvent 与可销毁订阅语义，`onunload` 释放桥）；门面问值/纪念日桥写迁移 `callBridgeOutcome`（显式 `accessMode: "write"`）；接入 T-W4-07 PR4 共享内核端点契约（3.9 全量零 diff、4.0 字段级 diff）；收紧 contacts bundle ratchet 基线 `707022 -> 686065`；同步根仓 #109 kit 投影（日志有界裁剪）。不改用户原始 Markdown、schema、数据模型、预算阈值与 tag；`package.zip.sha256` 与发布说明已按 Release 实际资产回写。

- **兼容读门禁（PR #156）**：新增 `src/domain/compat-read-gate.ts`（398 行），接入 `lv-boundary-schema`：`migrationManifest`（v2）、`migrationBackup`（v2）、`migrationBundle`（v1）、`interactionBackup`（v1）、`drBundle`（v2）；接入 `one-doc-migration.ts`、`migration-bundle.ts`、`interaction-backup.ts`；未来/未知版本 fail-closed；新增 `tests/compat-read-gate.test.ts` 与 `tests/fixtures/compat-read/` 8 份历史快照夹具（README 记录来源）；`tests/architecture.test.ts` 白名单新增 `lv-boundary-schema`。
- **窗口失效总线（PR #156）**：`src/libs/data-events.ts` 迁移至 `lv-window-bus` `createWindowInvalidationBus`（BroadcastChannel → localStorage/storage 事件降级 → no-op），保留本地 `CustomEvent` 派发与可销毁订阅语义；`src/index.ts` 卸载时调用 `disposeDataEventsBridge()`；新增 `tests/data-events-window-bus.test.ts`。
- **legacy 桥写迁移 B8（PR #156）**：`src/services/contact-facade-methods.ts` 问值/纪念日桥写迁移到 `callBridgeOutcome` 并显式 `accessMode: "write"`，`unknown` 不盲目重试；新增 `tests/home-bridge-write-b8.test.ts`。
- **T-W4-07 PR4 共享内核端点契约（PR #153）**：新增 `scripts/kernel-contract-probe.cjs`、`tests/kernel-endpoint-contract.test.mjs` 与共享 `tests/fixtures/siyuan-api-contract.json`（39 端点 / 4 nonKernel，3.9 全量零 diff、4.0 七类字段级 diff）。
- **预算 ratchet 收紧（PR #154）**：`bundle-budget.json` `ratchetBaselineBytes` `707022 -> 686065`（updatedAt 2027-01-02）；`src/index.ts` Doctor 预算常量同步 `Math.floor(686065 * 1.02) = 699786`；`tests/c182-wa-ux-bundle.test.ts` 同源断言同步；`hardMaxBytes` / `warnAtBytes` / `ratchetMaxGrowthPercent` 未改。
- **kit 投影同步（PR #155）**：同步根仓 #109 T-W3-13 PR2：`src/libs/lv-notice-kit.ts` 只读判定统一到 `isHostReadOnly`；`src/libs/lv-kernel-mcp.ts` / `src/libs/lv-secret-host.ts` / `src/libs/ecosystem-bridge-kit.ts` 日志改用 `trimBoundedLogEntries` 有界裁剪；`.lv-kit.lock.json` 同步哈希。
- **v2027.1.0 收口（PR #152）**：回写 `v2027.1.0` Release 实际 sidecar 与发布说明。
- **版本与文档**：`package.json` / `plugin.json` / `src/domain/app-version.ts` / `src/domain/model.ts`、双语 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 与新增 `docs/releases/release-notes-2027.1.1.md` / `docs/v2027.1.1-change-log.md` 同步为 `2027.1.1`。
- **Release 实际构建（2027-01-02，v2027.1.1 tag CI Linux，release id `507092882`，published `2027-01-02T01:03:12Z`）**：`package.zip` 2,863,038 B / SHA-256 `b686c1184a0980db52641b9493fff0ecd1245f5b95fc9edc4bf8d4ddcfa70c63`；`package.zip.sha256` 已按 Release 实际资产回写（78 B asset SHA-256 `651c4bbd5e059a36a74352ac2fe92fd751a1f4d303ccea5430c202145e8add74`）；Release 另含 `release-provenance.json` 10,183 B / SHA-256 `1c2e0a48ad89f984b06b517f5cb9442065934fc59f7a1948803c17a26082449f`；`dist/index.js` 2,252,650 B（gzip 689,890 B，ratchet 上限 699,786 B）、`dist/index.css` 570,794 B（gzip 73,773 B）、`dist/kernel.js` 95,324 B、`dist/plugin.json` 2,726 B（version `2027.1.1`）。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核；`v2027.1.1` 已发布 GitHub Release（release id `507092882`，published `2027-01-02T01:03:12Z`）。

## v2027.1.0 - 2027-01-01

### v2027.1.0 · SQL 无 LIMIT 清零 + O6 strict、四原语加固与首批接入（人脉）
> 承接 `v2026.12.75`。本版为 `v2027.1.0` 统一发版之人脉仓（PR #147–#150）：同步根仓 2027.1.0 lv-kit 投影（四原语加固 + `ecosystem-bridge-kit` B8 写调用 `unknown` fail-closed 与默认串行）；清零剩余 13 处 SQL 无 LIMIT 查询（含 B3 后继模块）并纳入 O6 默认 strict 门禁（0 命中）；首批接入宿主只读守卫（写客户端/写准入/MCP 写/领域写入口统一拦截并保留本地设置保存）与有界日志（MCP 审计/备份/pending 令牌统一 `trimBoundedLogEntries`）；同步 `!important` 基线 6,697/138。不改用户原始 Markdown、schema 与预算阈值；`package.zip.sha256` 与发布说明已按 Release 实际资产回写。

- **SQL 无 LIMIT 清零 + O6 strict（PR #148）**：`av.ts`、`blocks.ts`、`client.ts`、`followup-tasks.ts`、`organization.ts`、`sql-coalescer.ts`、`contacts.ts`、`import-scan.ts`、`roster.ts` 共 13 处分片 `<=64` / keyset 分页 + 显式 `LIMIT`；新增 `tests/w5-contacts-sql-limit.test.ts`（410 行）并扩展 `tests/sql-coalescer.test.ts`；O6 默认 strict 下 0 命中。
- **四原语加固与 kit 投影（PR #148/#149）**：`src/libs/core/{lv-host-readonly,lv-window-bus,lv-bounded-log,lv-boundary-schema}.ts`、`src/libs/ecosystem-bridge-kit.ts`、`src/libs/lv-ai-router.ts`、`src/libs/lv-secret-host.ts` 同步 2027.1.0 投影（`.lv-kit.lock.json` `generated=55`）。
- **宿主只读首批接入（PR #150）**：新增 `src/services/host-write-guard.ts`；`src/api/client.ts` 请求前拒绝写路由并放行只读非内容路由；`mcp-write.ts` / `kernel-contacts-write.ts` 入口与 preview/backup/run/rollback 返回 `HOST_READ_ONLY`；文档区块、人物字段、备注、跟进、组织写、捕获、迁移包、快照恢复与门面写入口统一只读拦截（零写入零状态变更）；`vite.config.ts` 为 kernel goja 构建提供只读虚拟模块；本地 `plugin.saveData` 保持可用；新增 `i18n` key `hostReadOnlyBlocked`。
- **有界日志首批接入（PR #150）**：`src/domain/mcp-write.ts` 审计日志按 `ts` 裁剪 200（旧→新）；备份裁剪保留全部 `status=active` 记录，非 active 保留最新 50；`pendingTokens`/`pendingBaselines` 统一 TTL + 容量裁剪。
- **红线基线（PR #147）**：同步根仓 `!important`/`position:fixed` 基线至 6,697/138。
- **Release 实际构建（2027-01-01，v2027.1.0 tag CI Linux，release id `506656257`，published `2027-01-01T16:20:33Z`）**：`package.zip` 2,853,932 B / SHA-256 `c1463866fdbf80aacffcfac6d64b65b49f9f47ae1c8775b8fa71c4a1686347fd`；`package.zip.sha256` 已按 Release 实际资产回写（78 B asset SHA-256 `8e940b61e5cdb5df1daa6f0732f8f6734b1103a92cf983ac0355b7c243e9f4ec`）；Release 另含 `release-provenance.json` 10,183 B / SHA-256 `0becf26924f3d787b09aa0a296669efc5e4353113385ff91bd1aa8731fee123a`。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核；`v2027.1.0` 已发布 GitHub Release（release id `506656257`，published `2027-01-01T16:20:33Z`）。

## v2026.12.75 - 2027-01-01

### v2026.12.75 · B3 批量 SQL keyset 分页防 64 行截断与底座同步（人脉）

> 承接 `v2026.12.74`。本版为 `v2026.12.75` 统一发版之人脉仓（PR #144 + 根仓 PR #94/#95）：`readMarkedBlocksByRoots` 由每片 200 无 LIMIT 改为分片 `<=64` + keyset 分页（`ORDER BY id LIMIT 64`），`findDuplicateMarkedAttrs` 与 `findOutgoingLinkRoots` 同步补 keyset 分页与显式 `LIMIT`，消除后段文档误判缺失导致的重复重写及会前速查漏资料风险；同步共享底座 `lv-sync-safe-persist`（B1）/ `lv-http`（B9）/ `lv-batch-write`（B10）。不改用户原始 Markdown、schema 与预算阈值；`package.zip.sha256` 与发布说明已按 Release 实际资产回写。

- **B3 批量标记块分页（PR #144）**：`src/api/blocks.ts` `readMarkedBlocksByRoots` 分片 `200→64` 且使用 `id > ? ORDER BY id LIMIT 64` keyset 分页；同步修复 `findDuplicateMarkedAttrs` 与 `findOutgoingLinkRoots` 无界查询；新增 `tests/w5-b3-sql-pagination.test.ts`（200 篇文档假内核 64 行截断回归）并适配 `tests/rm3-migration-rollback.test.ts`。
- **调用方核验**：确认 `one-doc-migration.inspectExistingSectionAttrs` 未命中时会触发 `missing*Block=true` 并跳过指纹守卫进入写/重写分支；修复后第 65 篇起既有受控区块可被正确识别并跳过，`data-sovereignty-backfill` 不再误报缺失，`pre-meeting` 不再漏读第 64 行后联系人。
- **底座同步与生态项（根仓 PR #94/#95）**：同步 `lv-sync-safe-persist.ts`（B1 卸载冲刷 + 60s 看门狗）、`lv-http.ts`（B9 错误体超时）、`lv-batch-write.ts`（B10 去硬编码/告警/摘要去重），`.lv-kit.lock.json` `generated=55`；根仓新增 O6 SQL 无 LIMIT 静态门禁（默认 warn）与 O2 文档清理。
- **Release 实际构建（2027-01-01，v2026.12.75 tag CI Linux，release id `506317583`，published `2027-01-01T09:32:28Z`）**：`package.zip` 2,851,239 B / SHA-256 `5e4f393d838bc3d1162701379a470a9f1445ee4a03f4aab1ebae26b167f7bad8`；`package.zip.sha256` 已按 Release 实际资产回写（78 B asset SHA-256 `607f55eb5165f2ec6eff4a58b86d5b42f1f243050b63cb5bdd7faa7119460f59`）；Release 另含 `release-provenance.json` 10,187 B / SHA-256 `cf51ecd49adc53f8eee4f2388759e892351d24665b6f0320d122fd0d63d6f007`。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核；`v2026.12.75` 已发布 GitHub Release（release id `506317583`，published `2027-01-01T09:32:28Z`）。

## v2026.12.74 - 2027-01-01

### v2026.12.74 · WP2 共享 kit 浅色对比度加深与 `notice-kit` 字号下限 12px（人脉）

> 承接 `v2026.12.73`。本版为 `v2026.12.74` 统一发版之人脉仓：同步根仓 PR #90（Stage B PR #141），将共享 `lv-ui` 浅色 `--lvx-text-muted` 由 `#26262ea3` 加深至 `#26262eb0`（canvas 4.48→5.23、surface 4.63→5.44、sunken 4.30→4.99；暗色 `#ececf3a8` 不变），并将 `lv-notice-kit.ts` 7 处 `<12px` 字号统一抬至 `12px`。根仓 `wp2-whitelist.json` 已从 8 条清至仅剩 4 条已批准例外（PR #91）。不改业务功能、用户原始 Markdown、schema 与预算阈值；`package.zip.sha256` 与发布说明已按 Release 实际资产回写。

- **共享 `lv-ui` muted 对比度加深（PR #141 / 根仓 PR #90）**：`src/libs/ui/lv-ui.css` 与 `src/libs/ui/lv-ui.ts` 浅色 `--lvx-text-muted` `#26262ea3` → `#26262eb0`（暗色不变）。
- **共享 `lv-notice-kit.ts` 字号下限 12px（PR #141 / 根仓 PR #90）**：`src/libs/lv-notice-kit.ts` 7 处 `<12px` 统一抬至 `12px`；`.lv-kit.lock.json` 同步（`generated=55`）。
- **WP2 验证与收口（根仓 PR #91）**：8/8 仓 `wp2-gates` 0 失败 / 0 失效（白名单 8→4）；8 仓通用夹具 findings 30→10（0 回归）。
- **Release 实际构建（2027-01-01，v2026.12.74 tag CI Linux，release id `506137803`，published `2027-01-01T04:50:46Z`）**：`package.zip` 2,850,687 B / SHA-256 `4bdd24722a6b7094f3f7bcdab4f313afd13fadd4870a372283cae2d372fa71e9`；`package.zip.sha256` 已按 Release 实际资产回写（78 B asset SHA-256 `28f29e7df410f9afbd5d90fa658b69a6975935ca02be6e493dd205395e6f25d7`）；Release 另含 `release-provenance.json` 10,187 B / SHA-256 `5db7b9774931df10e1ca18a4e695771808f27da7b66da13b14213b4a7f640926`。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe`、`bazaar-release-preflight`、`bazaar-check` 与 PR CI 复核；`v2026.12.74` 已发布 GitHub Release（release id `506137803`，published `2027-01-01T04:50:46Z`）。

## v2026.12.73 - 2027-01-01

### v2026.12.73 · 补发（人脉）：release.yml 布局检查修复（允许 asset/pinyin-dict.json）与 12.72 改动承接

> 承接 `v2026.12.72`（其 tag 保留不动、未生成 Release，不复用）。本版仅修复发布工作流：T-W2-17 拼音迁移后包内包含合法 `asset/pinyin-dict.json`，通用发布模板默认 `reject-^asset/` 检查会误拦；现将 `verify-archive-layout: false`（与 `siyuan-home` 同口径并补注释），`bazaar-release-preflight.mjs` 仍强制包根必要文件与 dot-prefixed 检查。其余功能/源码/依赖/kit 投影/预算阈值与 12.72 一致；不改用户原始 Markdown、schema、数据模型与 lv-kit 托管内容；`package.zip.sha256` 与发布说明已按 Release 实际资产回写。

- **发布工作流修复**：`.github/workflows/release.yml` 的 `verify-archive-layout` 由 `true` 改为 `false`，允许 `public/asset/pinyin-dict.json` 复制到包内 `asset/pinyin-dict.json`；bazaar preflight 仍无条件校验非空 package.zip、包根 `README.md`/`plugin.json`/`index.js` 与 dot-prefixed 条目。
- **承接 v2026.12.72 全部改动**：T-W2-16 API 传输默认 fetch 超时（PR #134）与 Phase 2 `lv-ial`/`lv-http`/`lv-pinyin`/`lv-kernel-readonly` 共享投影（PR #136）；T-W3-03 `repro:audit` 双构建审计尾项（PR #135）；T-W2-17 wave2 `kernel-readonly`/GH6 薄适配器（PR #137）；T-W2-13 keyed `{#each}` 59→0（PR #131）；图谱时间轴跨年修复（PR #132）；T-W4-02 `ecosystem-reliability` 分片 sync-kit（PR #133，lock generated=55）；T-W2-12/T-W3-11/T-W4-07 生态基线。
- **Release 实际构建（2027-01-01，v2026.12.73 tag CI Linux，release id 505980022，published 2027-01-01T00:38:50Z）**：`package.zip` 2,851,617 B / SHA-256 `3e82d82cda27766262755fc386059dbfcefc405a78148fa22dcb0d126c97f783`；`package.zip.sha256` 已按 Release 实际资产回写（78 B asset SHA-256 `c3c5d572df67acce310ae01a0593c90502f66acf2e3d34fa08da5dab62336894`）；Release 另含 `release-provenance.json` 10,187 B / SHA-256 `d53ce143386bd36ebd7473ed3be73082a1bc4d0bd9e52f393b508b3b30895f4f`。
- **本地构建（2027-01-01，Windows，v2026.12.73 发版准备）**：`dist/index.js` 2,238,604 B（gzip 684,933 B，ratchet 721,162 B / hard 760,000 B）、`dist/index.css` 570,794 B、`dist/kernel.js` 91,817 B、`dist/plugin.json` 2,728 B（version 2026.12.73）、`package.zip` 2,851,871 B / SHA-256 `5ea2aaa8f18237123bfba3b91b799dba8dd456f51bb306195bd5b5935385d37b`（本地 Windows 快照）；dist JS+CSS 合计 6,868,715 B raw / 1,910,232 B gzip；`pnpm build` PASS。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md`、`docs/releases/release-notes-2026.12.73.md`、`docs/v2026.12.73-change-log.md` 同步 `2026.12.73`；README 仅最新 `v2026.12.73` 直显，`v2026.12.72` 移入折叠区。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe` 与 PR CI 复核；`v2026.12.73` 已发布 GitHub Release（release id `505980022`，published `2027-01-01T00:38:50Z`）。

## v2026.12.72 - 2027-01-01

### T-W2-16 fetch 超时 / lv-ial+lv-http Phase 2、T-W3-03 确定性打包尾项、T-W2-17 kernel-readonly 薄壳与 12.72 sync-kit

> 承接 `v2026.12.71`。本版为 2026.12.72 统一发版之人脉仓：完成 T-W2-16 API 传输默认 fetch 超时与 Phase 2 共享 `lv-ial`/`lv-http` 投影接入、T-W3-03 `repro:audit` 双构建审计尾项、T-W2-17 wave2 `kernel-readonly`/GH6 薄适配器、T-W2-13 keyed `{#each}` 清零、图谱时间轴跨年修复与 T-W4-02 `ecosystem-reliability` 分片 sync-kit（lock generated=55）。不改用户原始 Markdown、schema、数据模型、预算阈值、lv-kit 托管内容与 tracked `package.zip.sha256`。

- **T-W2-16 fetch 超时（PR #134）**：`src/api/assets.ts` / `map-asset.ts` / `client.ts` 的 `createHttpKernelTransport` 增加默认 `AbortController` 超时并 abort 底层 fetch、`finally clearTimeout`；保留外部 signal 合并；新增 `tests/w5-t216-fetch-timeout.test.ts`。kernel capability 运行在 goja，不改 `kernel-readonly`/`kernel-write`。
- **T-W2-16 Phase 2（PR #136）**：接入共享 `lv-http.ts` / `lv-ial.ts` / `lv-pinyin.ts` / `lv-kernel-readonly.ts` 投影与 `public/asset/pinyin-dict.json`；api 传输与 `doc-section` / `flashcards` / `pre-meeting-brief` 改用共享 IAL/HTTP 原语；新增 `tests/w5-t216-phase2-ial-http.test.ts`。
- **T-W2-17 wave2（PR #137）**：本地 `kernel-readonly` transport 与 GH6/3.8 host 适配器收敛为共享 lv-kit 投影薄适配器，保留既有导出名、传输形态与错误文案；同步 `.lv-kit.lock.json`（generated=55，sourceCommit `2397956b`）与投影。
- **T-W3-03 确定性打包尾项（PR #135）**：新增 `scripts/reproducible-build-audit.cjs`（`dist/index.js` / `dist/index.css` / `package.zip` 双构建字节与 SHA 比对）与 `pnpm run repro:audit`，CI `post-test-commands` 接线；新增 `tests/wave5-deterministic-zip.test.mjs` 守卫。
- **T-W2-13 无障碍（PR #131）**：59 处未带 key 的 `{#each}` 全部补稳定键（达到 0），新增 `tests/t-w2-13-keyed-each.test.ts` 静态守门。
- **图谱时间轴跨年修复（PR #132）**：`src/domain/graph.ts` 时间轴跨年边界跟随节点日期并支持注入 `now`；新增/更新 `tests/graph-timeline.test.ts`。
- **T-W4-02 共享测试分片（PR #133）**：`ecosystem-reliability` 拆为 5 分片 + `_helpers` + 薄 shim，`.gitattributes` 补齐生成标记；不新增 public 文件名。
- **T-W3-11 / T-W2-12 / T-W4-07 生态基线**：WP2 A 类白名单清理按根仓统一基线执行（本仓无新增白名单）；T-W2-12 sync-safe 为生态共享能力（本仓本轮无独立改动）；根仓 T-W4-07 API 契约基线与 `--live`/`--compare-schema`、纯离线 0 外网 guard 纳入 12.72 生态基线（根仓 PR #85/#86/#87）。
- **本地构建（2027-01-01，Windows，v2026.12.72 发版准备）**：`dist/index.js` 2,238,604 B（gzip 684,933 B，ratchet 721,162 B / hard 760,000 B）、`dist/index.css` 570,794 B、`dist/kernel.js` 91,817 B、`dist/plugin.json` 2,728 B（version 2026.12.72）、`package.zip` 2,851,460 B / SHA-256 `06058938fc36a9b5401b25a1afda5e689aee366d8118d8ac7cfa8750e7a77188`（本地 Windows 快照；tracked `package.zip.sha256` 保持最新 main 值等 Linux Release 回写）；dist JS+CSS 合计 6,868,715 B raw / 1,910,231 B gzip；`pnpm build` PASS。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md`、`docs/releases/release-notes-2026.12.72.md`、`docs/v2026.12.72-change-log.md` 同步 `2026.12.72`；README 仅最新 `v2026.12.72` 直显，`v2026.12.71` 移入折叠区。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm run repro:audit`、`node scripts/check-release.mjs`、`node scripts/check-redlines.mjs`、`pnpm audit:tokens`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe` 由 PR CI 复核；发布资产以 `v2026.12.72` tag CI Release 实际资产为准（本轮不改预算 JSON、基线或 sidecar，不预写未发布散列）。

## v2026.12.71 - 2026-12-31

### W5-B3 P3-2a–2g sharedSlots 迁移与 12.71 Stage B sync-kit

> 承接 `v2026.12.70`。本版为 2026.12.71 统一发版之人脉仓：同步 W5-B3 P3-2a–2g 将 55 个旧全局键迁入 canonical sharedSlots（P3-0 死清理已含于 12.70）；基于根仓冻结 master `4dd62d07` 执行 Stage B `sync-kit --emit-lock`（PR #128），`.lv-kit.lock.json`（generated=45）同步 `lv-notice-kit.ts` / `core/lv-doctor.ts` / `core/lv-shared-slots.ts` 与 6 个重建 chunk（ai-hub/ba-store/compass/compass-settings/daily/dock），无新增 public 文件名，`plugin.json` 未改（`publish.resources` 保持 25 项）。不改用户原始 Markdown、schema、数据模型、预算 JSON 与 tracked `package.zip.sha256`（已按 Release 实际资产回写）。

- **W5-B3 P3-2a–2g sharedSlots 迁移（根仓 PR #69/#70/#71/#72/#74/#75）**：notice-kit / lv-doctor / ai-hub / ba-store / compass / compass-dock / compass-daily / compass-settings 累计 55 键迁入 canonical sharedSlots（legacy mirror 保留，旧插件读写 `__LV_*__` 兼容）；P3-0 死清理已含于 12.70。
- **Stage B sync-kit（PR #128，根仓 `4dd62d07`）**：`.lv-kit.lock.json` generated=45（sourceCommit `2397956b`）；更新 `public/lv-kit-ai-hub.js` / `lv-kit-ba-store.js` / `lv-kit-compass.js` / `lv-kit-compass-daily.js` / `lv-kit-compass-dock.js` / `lv-kit-compass-settings.js` 与 `src/libs/lv-notice-kit.ts` / `src/libs/core/lv-doctor.ts` / `src/libs/core/lv-shared-slots.ts`；无新增 public 文件名，`plugin.json` 未改；capture / reconcile / vault 分包字节 0 变化。
- **12.71 公共底座**：kit 分包实测（raw / gzip）：`lv-kit-ai-hub.js` 98,589→100,939（+2,350/+652）、`lv-kit-ba-store.js` 213,288→221,067（+7,779/+2,680）、`lv-kit-compass.js` 270,666→272,596（+1,930/+565）、`lv-kit-compass-daily.js` 47,518→54,891（+7,373/+2,584）、`lv-kit-compass-dock.js` 132,075→139,478（+7,403/+2,686）、`lv-kit-compass-settings.js` 136,529→138,593（+2,064/+571）；未改预算阈值。
- **本地构建（2026-12-31，Windows，v2026.12.71 发版准备）**：`dist/index.js` 2,235,112 B（gzip 683,702 B；ratchet 721,162 B / hard 760,000 B）、`dist/index.css` 570,794 B、`dist/kernel.js` 90,411 B、`dist/plugin.json` 2,728 B（version 2026.12.71）、`package.zip` 2,800,092 B / SHA-256 `e9ea28435e82d2eb1e5de3a1c8d7862a54e7ffe39cf3a6519170b5be4627d5fd`（本地 Windows 快照留档；已按 Release 实际资产回写）。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 同步 `2026.12.71`；README 仅最新 `v2026.12.71` 直显，旧版保留在折叠区。
- **发布回执**：v2026.12.71 已发布 GitHub Release（release id `505421443`，published `2026-12-31T13:53:07Z`）：`package.zip` 2,800,093 B / SHA-256 `cca1258813b21c5dcf1e3a72c037ad0601d1e5a8f9ec8709627608c6596eae12`（`package.zip.sha256` 资产 78 B / asset SHA-256 `d157bd6c31f56aabd6dd392ae74da55ad7be97f0f838b34d0c83119686a7d483`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9918 B / SHA-256 `e93946d9d5efd595a3ee2c5bf72076008f243a02d70cb70e9dc10878c40d5c81`；本地 Windows 构建 2,800,092 B / SHA-256 `e9ea28435e82d2eb1e5de3a1c8d7862a54e7ffe39cf3a6519170b5be4627d5fd`（字节数差 1 B、散列不同，以 Release 为准）。
- **验证口径**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`node scripts/check-release.mjs`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:axe` 与 `node scripts/check-redlines.mjs` 由 PR CI 复核；发布资产以 `v2026.12.71` tag CI Release 实际资产为准。

## v2026.12.70 - 2026-12-31

### W5-B2 三轮去重与 12.70 Stage B sync-kit

> 承接 `v2026.12.69`。本版为 2026.12.70 统一发版之人脉仓：合入 W5-B2 路径 C 第三轮 libs 复用主包 `lv-ai-gate` sharedSlots（PR #124）；基于根仓冻结 master `7bee932a` 执行 Stage B `sync-kit --emit-lock`（PR #125），`.lv-kit.lock.json`（generated=45）新增 `public/lv-kit-compass-daily.js` 分包，同步 notice-kit #67 host bridge `extractAppendIds` 修复、P2 第四波 6 键与 P3-0 死清理；不改用户原始 Markdown、schema、数据模型、预算 JSON 与 tracked `package.zip.sha256`（已按 Release 实际资产回写）。

- **W5-B2 路径 C 第三轮（PR #124）**：`chunks/libs.js` 经 canonical sharedSlots 槽 `plugin.siyuan-contacts.lv-ai-gate` 复用主包 `lv-ai-gate` 4 个导出，新增 `externalizeContactsSharedKitSlots()` 构建期代理；dist gzip 1,881,338→1,879,086（-2,252）、`package.zip` 2,784,244→2,782,040（-2,204）。
- **Stage B sync-kit（PR #125，根仓 `7bee932a`）**：`.lv-kit.lock.json` generated=45（新增 `public/lv-kit-compass-daily.js` 47,518 B raw / 17,056 B gzip）；同步 `public/lv-kit-ai-hub.js` / `lv-kit-compass.js` / `lv-kit-compass-settings.js` 与 `src/libs/core/lv-shared-slots.ts` / `lv-focus-trap.ts` / `lv-notice-kit.ts` / `lv-safe-mode.ts`；`plugin.json` `publish.resources` 收录 daily；`scripts/check-release.mjs` required/ALLOWED 补 daily，Node 单测 preload 与 compass VM 夹具预注册 daily、隔离 UI 服务映射 `public/lv-kit-*.js`。
- **12.70 公共底座**：随锁同步 P2 第四波 6 键（`__LV_SAFE_MODE__` / `__LV_SAFE_MODE_RECOVER__` / `__LV_FOCUS_TRAP_STACK__` / `__LV_PORTAL_CLOSERS__` / `__LV_ECOSYSTEM_TOGGLES_CACHE_V1__` / `__LV_MUTE_SYNC_BAG__`）迁入 sharedSlots、P3-0 死清理与 #67 `buildChunkHostBridge` 修复；未改预算阈值。
- **本地构建（2026-12-31，Windows，v2026.12.70 发版准备）**：`dist/index.js` 2,232,045 B（gzip 682,505 B；ratchet 721,162 B / hard 760,000 B）、`dist/index.css` 570,794 B、`dist/kernel.js` 90,411 B、`dist/plugin.json` 2,728 B（version 2026.12.70）、`package.zip` 2,788,848 B / SHA-256 `ecb1e0aaa3a7d485e694a85e337608d680f9b7cbbfde10ea25d9f80d9b8ebfcf`（本地 Windows 快照留档；已按 Release 实际资产回写）。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 同步 `2026.12.70`；README 仅最新 `v2026.12.70` 直显，旧版保留在折叠区。
- **发布回执**：v2026.12.70 已发布 GitHub Release（release id `505190566`，published `2026-12-31T10:02:38Z`）：`package.zip` 2,788,850 B / SHA-256 `1f73dc24c1c002486ee184bbbb708d665cb603ae3e7e9ff4d48c261b6f9778a5`（`package.zip.sha256` 资产 78 B / asset SHA-256 `01954e25f42d64f1d05895f6d134f7910f14b8dc85507c82722eb8fbcdcb598a`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9916 B / SHA-256 `89225d6dbb797973679bfe46f69607a4ee985ab20104e30a1bbffd41d2b7d89b`；本地 Windows 构建 2,788,848 B / SHA-256 `ecb1e0aaa3a7d485e694a85e337608d680f9b7cbbfde10ea25d9f80d9b8ebfcf`（字节数差 2 B、散列不同，以 Release 为准）。
- **验证口径**：`pnpm check`、`pnpm test:unit`（2,108）、`pnpm test:ecosystem:reliability`（81/81）、`pnpm build`、`pnpm check:bundle`、`node scripts/check-release.mjs`、`pnpm test:ui`（543/543）、`pnpm test:ui:mobile`（543/543）、`pnpm test:axe`（20/20 场景 critical/serious=0）与 `node scripts/check-redlines.mjs` 由 PR CI 复核；发布资产以 `v2026.12.70` tag CI Release 实际资产为准。

## v2026.12.69 - 2026-12-31

### W5-B3 sharedSlots 迁移与 Stage B sync-kit

> 承接 `v2026.12.68`。本版为 2026.12.69 统一发版之人脉仓：同步根仓 `d993d1eb`（W5-B3 P1 canonical `sharedSlots` 注册表与旧 `__LV_*__` 双写兼容层 + P2 三波旧全局迁移 + #61 投影修复）；Stage B 同步 `.lv-kit.lock.json`（generated=44）、`public/lv-kit-ai-hub.js`、7 个共享库与新增 `core/lv-runtime-v2.ts` / `core/lv-shared-slots.ts` 投影（PR #121）。不改用户原始 Markdown、schema、数据模型、预算 JSON 与 tracked `package.zip.sha256`（已按 Release 实际资产回写）。

- **Stage B sync-kit（PR #121，根仓 `d993d1eb`）**：`.lv-kit.lock.json`（generated=44）新增 `src/libs/core/lv-runtime-v2.ts` 与 `src/libs/core/lv-shared-slots.ts` 投影；更新 `public/lv-kit-ai-hub.js`（98,118 B，SHA-256 `1a28c65c…`）及 `lv-notice-kit.ts` / `lv-ai-gate.ts` / `lv-ai-router.ts` / `lv-theme.ts` / `lv-ui-prefs.ts` / `lv-secret-host.ts` / `ecosystem-bridge-kit.ts` 7 个共享库；`tests/ecosystem-reliability.test.cjs` 更新（81 项）；根仓 `check-kit --lock` 4/4 通过。
- **W5-B3 P1 canonical sharedSlots（root #57）**：在 `Symbol.for("xiaolv.runtime.v2")` canonical 状态树挂载 sharedSlots 命名注册表（`runtime.*` / `ecosystem.*` / `plugin.<id>.*` 命名校验、shared/light-shell 共享、owner 引用计数与幂等释放、版本/冲突策略、诊断计数）；`lv-shared-slots.ts` 提供 get/peek/write/readLegacyOrSlot/delete 与 registerSharedSlotOwner，旧 `__LV_*__` 仍可读写并通过 legacyKey mirror 默认双写；runtime/shim 诊断新增 `sharedSlotCount` / `legacyMirrorWrites` / `legacyFallbackReads`。
- **W5-B3 P2 三波旧全局迁移（root #58/#59/#60）**：`__LV_BACKUP_HUB__` 停写并收敛到 canonical `runtime.backup.hub`；`__LV_KIT_LEADER_EPOCH__` / `__LV_LAUNCHPAD_LEADER_PROXY__` / `__LV_AI_CONFIG_EPOCH__`（→ `runtime.ai.config-revision`）、`__LV_THEME_SINGLETON_V1__` / `__LV_UI_PREFS_CACHE_V1__` / 3 个 bridge 全局、`__LV_SECRET_HOST_DIAGNOSTICS__` / `__LV_SECRET_HOST_WRITE_QUEUE__` / `__LV_AI_ROUTER_PROTOCOL_CONFLICT__` / `__LV_AI_PUBLIC_FREE_EXPECTED_ORIGIN__` 迁移到 sharedSlots（默认 legacy mirror 双写，旧插件读写 `__LV_*__` 仍兼容）。
- **投影修复（root #61）**：补投 `core/lv-runtime-v2.ts`；跨目录相对 import 按落点重写；投影统一输出无扩展名 TS import 并通过严格类型检查（`parts[0]!`）。
- **本地构建（2026-12-31，Windows，v2026.12.69 发版准备）**：`dist/index.js` 2233650 B（gzip 683164 B，ratchet 721162 B 余 37998 B，hard 760000 B 余 76836 B）、`dist/index.css` 570794 B、`dist/kernel.js` 90411 B、`dist/plugin.json` 2695 B（version 2026.12.69）、`package.zip` 2783619 B / SHA-256 `17914382f98ffe2b88f8f46393286ea39b45794f467edc4fec2c2fb4a41eb178`（本地 Windows 快照留档；已按 Release 实际资产回写）。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 同步 `2026.12.69`；README 仅最新 `v2026.12.69` 直显，`v2026.12.68` 及历史移入唯一折叠区。
- **发布回执**：v2026.12.69 已发布 GitHub Release（release id `504795029`，published `2026-12-31T02:09:18Z`）：`package.zip` 2784244 B / SHA-256 `584bba1a5bed4038c8c03f2ea0bd5468a0b0c00bce9b5ecf5a418120c72203b3`（`package.zip.sha256` 资产 78 B / asset SHA-256 `be998ca218f17e1c358e928547b282a1c98c95c0508d3122b0ecee5f82807b85`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9645 B / SHA-256 `c4ad027e9892637b16d208bae716ab4d9b57701732fd882d9cb1745ca5567221`；本地 Windows 构建 2783619 B / SHA-256 `17914382f98ffe2b88f8f46393286ea39b45794f467edc4fec2c2fb4a41eb178`（字节数差 625 B、散列不同，以 Release 为准）。
- **验证口径**：`pnpm check`、完整 `pnpm test`、`pnpm test:ui`、`pnpm test:axe`、`pnpm build`、`pnpm check:bundle`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 由 PR CI 复核；发布资产以 `v2026.12.69` tag CI Release 实际资产为准。

## v2026.12.68 - 2026-12-31

### 分包导出全局泄漏修复、Doctor 结果卡片对比度与 Stage B sync-kit

> 承接 `v2026.12.67`。本版为 2026.12.68 统一发版之人脉仓：同步根仓 `526bf5dc`（W5-B3 P0 8 个 `public/lv-kit-*.js` 外层 IIFE 去 `__LV_KIT_CHUNK_EXPORT__` 全局泄漏；#53 Doctor 结果卡片对比度；`lv-notice-kit.ts` 顶栏哨兵改名）；Stage B 同步 `.lv-kit.lock.json`、8 个分包与 notice-kit 投影（PR #116）。不改用户原始 Markdown、schema、数据模型、预算 JSON 与 tracked `package.zip.sha256`（已按 Release 实际资产回写）。

- **Stage B sync-kit（PR #116，根仓 `526bf5dc`）**：`.lv-kit.lock.json`（generated=42）同步 8 个分包：compass 301,535 B / 85,944 B gzip、compass-settings 130,956 / 40,411（含 #53 Doctor 对比度 token）、dock 132,075 / 38,016、capture 57,461 / 16,425、vault 84,628 / 30,857、ai-hub 92,237 / 29,619、ba-store 213,288 / 60,655、reconcile 157,105 / 40,161；同步 `src/libs/lv-notice-kit.ts` 投影；`tests/kit08-ai-hub-route.test.mjs` 改从 `window.__LV_KIT_CHUNKS__["lv-kit-ai-hub"]` 取 entry 并调用 `init(env)`，同时断言无旧 `__LV_KIT_CHUNK_EXPORT__` 全局导出；根仓 `check-kit --lock` 4/4 通过。
- **分包导出去全局泄漏（W5-B3 P0 / root #54）**：`build-chunks.mjs` 改为外层 `;(function(){ ... })();` IIFE 包裹 + 局部 `lvKitChunkExport`，footer 在函数作用域内回填 `window.__LV_KIT_CHUNKS__[name]` 与 Node `module.exports`，产物不再出现全局 `var __LV_KIT_CHUNK_EXPORT__`；保留分包加载器与 Node `require` 契约并补 root 契约测试。
- **Doctor 结果卡片对比度（root #53）**：浅色 `--lv-lp-text-sub` #64748b→#475569、`--lv-lp-warn` #b45309→#92400e；Doctor 状态胶囊、摘要/详情/结论行与体检失败提示改走语义 token（随 `lv-kit-compass.js` / `lv-kit-compass-settings.js` 同步）。
- **非全局噪音清理（root #54）**：顶栏瞬态哨兵 `__LV_NONE__`→`lv-topbar-display-none`、`__LV_ABSENT__`→`lv-topbar-pinned-absent`（仅 DOM 属性内部值，非全局键）；运行时共享键本轮未改。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 同步 `2026.12.68`；README 仅最新 `v2026.12.68` 直显，`v2026.12.67` 及历史移入唯一折叠区。
- **发布回执**：v2026.12.68 已发布 GitHub Release（release id `504530636`，published `2026-12-30T21:18:12Z`）：`package.zip` 2800543 B / SHA-256 `bd60c8a446e1e0014bc87ce9125e73f797b44c324c62a9144e2b97c1d46518c6`（`package.zip.sha256` 资产 78 B / asset SHA-256 `a034e35a4aee4fda98b74e6b354d93c6d05fd6b6004d4cf64651554b02cdc761`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9645 B / SHA-256 `77455919b0bc0369465dbb4ff7114efe99b83cdb115fdf7241bd0bf4f548e6af`；本地 Windows 构建同字节同摘要（2800543 B / `bd60c8a4…`）。
- **验证口径**：`pnpm check`、完整 `pnpm test`、`pnpm test:ui`、`pnpm test:axe`、`pnpm build`、`pnpm check:bundle`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 由 PR CI 复核；发布资产以 `v2026.12.68` tag CI Release 实际资产为准。

## v2026.12.67 - 2026-12-31

### 微核版本注入与 runtime 去重、设置台 a11y 与 Stage B 共享底座

> 承接 `v2026.12.66`。本版为 2026.12.67 统一发版之人脉仓：同步根仓 `794fb398`（12.67-A 真实版本注入 Doctor/关于页 + 微核 runtime 注入去重；12.67-B 设置台与 Doctor 区 a11y 修复；experience-gate 44px 伪元素热区静态门禁修复）；Stage B 同步 `public/lv-kit-compass-settings.js`、`public/lv-kit-compass.js`、`.lv-kit.lock.json` 与 vendored 微核 shim/runtime。不改用户原始 Markdown、schema、数据模型、预算 JSON 与 tracked `package.zip.sha256`（已按 Release 实际资产回写）。

- **Stage B sync-kit（PR #113，根仓 `794fb398`）**：`.lv-kit.lock.json`（generated=42）同步 `public/lv-kit-compass-settings.js`（130,844 B raw / 40,400 B gzip，SHA-256 `de9a25c7683bc06607ab595986280ab8ffdfbedff546396cb7f229bf82b7d28d`，含 12.67-A 版本解析与 12.67-B 设置台/Doctor a11y）与 `public/lv-kit-compass.js`（301,547 B，SHA-256 `de6f3fdcfc1d16c49ad57dce82a85e8abffe2880a3e1cb0d99568c8d7586ba01`），并同步 `tests/ecosystem-reliability.test.cjs`。
- **微核版本注入与注入去重（12.67-A / root #50）**：更新 vendored `src/libs/lv-kit-shim.ts`（`Symbol.for("xiaolv.kit.version")` 真实版本发布、轻壳可读）与 `src/libs/wave4-canary-shim.ts`（DOM `script#lv-kit-runtime-script` + 宿主 Symbol Promise 单例去重，8 并发仅 1 script）；更新 `public/lv-kit-runtime.js`（11,839 B raw / 3,823 B gzip，SHA-256 `2f1c60c652b220b58bbb096376e09d95926b234968cd523862c787dbc272d7d4`）；`tests/wave4-canary-shim.test.mjs` runtime SHA/bytes 常量同步实测。
- **设置台 a11y 与门禁（root #48/#49/#51）**：设置台与 Doctor 区补齐 ARIA label 与 WCAG AA 语义颜色 token（随 `lv-kit-compass-settings.js` 同步）；根仓 experience-gate 修复 44px 伪元素热区静态误报并接入 root-governance CI（不改插件运行时代码）。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 同步 `2026.12.67`；README 仅最新 `v2026.12.67` 直显，`v2026.12.66` 及历史移入唯一折叠区。
- **发布回执**：v2026.12.67 已发布 GitHub Release（release id `504360171`，published `2026-12-30T18:35:00Z`）：`package.zip` 2800030 B / SHA-256 `635eefea29c83b32dfa34034a753a54a384ccf4d1befdfaf970dbc0a7db96b8d`（`package.zip.sha256` 资产 78 B / asset SHA-256 `5d135ca6a6e53f4b1663d403aa7362349e2f11fde8744673022ffa962e4ef7d3`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9645 B / SHA-256 `695b582c557762026c9727111cd4ab14885a34059a60b68b8ba5bf776e269ebe`；本地构建未记录快照，以 Release 为准。
- **验证口径**：`pnpm check`、完整 `pnpm test`、`pnpm test:ui`、`pnpm test:axe`、`pnpm build`、`pnpm check:bundle`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 由 PR CI 复核；发布资产以 `v2026.12.67` tag CI Release 实际资产为准。

## v2026.12.66 - 2026-12-30

### 微核 shim 接入、axe-core 无障碍门禁与 Stage B 罗盘设置 Doctor 反馈闭环

> 承接 `v2026.12.65`。本版为 2026.12.66 统一发版之人脉仓：接入共享微核 shim 金丝雀（`lv-kit-shim.ts` / `wave4-canary-shim.ts` + 外置 `public/lv-kit-runtime.js`）；接入 `axe-core` 无障碍审计（首页/联系人列表/详情/设置/捕获弹窗共 20 场景，桌面/移动 × 浅/深，critical/serious=0）并修复 5 处真实 a11y 违例；同步根仓 `88387c20`（PR #45 / T-W4-08）Stage B 的 `public/lv-kit-compass-settings.js`（8 仓 SLA 反馈闭环、390×844 移动适配与对比度修复）。不改用户原始 Markdown、schema、数据模型、预算 JSON 与 tracked `package.zip.sha256`（已按 Release 实际资产回写），不删字段、不迁移旧数据。

- **微核 shim 金丝雀接入（PR #109 / W5-B1）**：新增 `src/libs/lv-kit-shim.ts`（471 行）、`src/libs/wave4-canary-shim.ts`（210 行）与 `public/lv-kit-runtime.js`（11,618 B raw / 3,766 B gzip，`plugin.json` publish.resources 登记）；`src/index.ts` 接入 `initWave4CanaryShim` / `disposeWave4CanaryShim`；`scripts/check-release.mjs` 允许新 runtime 资产；新增 `tests/wave4-canary-shim.test.mjs` 6 tests（共享接入/轻壳降级/卸载退任/legacy 只读桥）。
- **axe-core 无障碍门禁（PR #108 / W5-A2）**：复用 `ui-smoke` 的 Vite + Chrome raw CDP 隔离环境，新增 `scripts/e2e/ui-axe.mjs`、`scripts/e2e/ui/axe-audit.js` 与 `scripts/e2e/ui/axe.html`，在桌面/移动 × 浅/深 4 通道扫描首页、联系人列表、联系人详情、设置页与捕获弹窗共 20 个场景，critical/serious 必须为 0；CI `ui-regression-commands` 增加 `pnpm test:axe` 并新增静态契约测试 `tests/w5-contacts-axe-contract.test.mjs`；修复 `PersonCard` 详情按钮 `aria-label` 与可见文本不一致、`PeopleView` tablist 子项补 `role=tab`/`aria-selected`、`PersonDetail` 隐私盾 `aria-label` 包含可见文本并给联系节奏进度条补可访问名称、`QuickRecordComposer` 选人器 `aria-label` 包含可见占位/选中文本。
- **Stage B sync-kit（PR #110，根仓 `88387c20`）**：`.lv-kit.lock.json`（generated=42）与 `public/lv-kit-compass-settings.js` 同步 T-W4-08 新 chunk（129,884 B raw / 40,170 B gzip，SHA-256 `1e2f4ff6f63d303b6d23d59dd1e4b7fad57e3c8a2b3248b0a0d421bc6dfe25dc`）：8 仓 SLA 映射、4 类 Bug 模板直达、URL 控长 ≤3800、白名单 Fail-Closed、0-Key/0-正文脱敏、390×844 反馈行纵向铺满与 axe 对比度修复；其余 41 项 lock 不变。
- **版本与文档**：`package.json`、`plugin.json`、`src/domain/app-version.ts`、`src/domain/model.ts`、中英文 README、`CHANGELOG.md`、`docs/CURRENT-STATUS.md` 同步 `2026.12.66`；README 仅最新 `v2026.12.66` 直显，`v2026.12.65` 及历史移入唯一折叠区。
- **发布回执**：v2026.12.66 已发布 GitHub Release（release id `504107691`，published `2026-12-30T15:13:11Z`）：`package.zip` 2799178 B / SHA-256 `6acad69d738f9285299e03d5bdcd50045059336c148265a5b127738330c8c660`（`package.zip.sha256` 资产 78 B / asset SHA-256 `7b95bbedd59ddbf09f8a6fbb0a5903d67bbde5023c2097e644f3f8e26c10fce1`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9645 B / SHA-256 `5cf3992411424b51cf304ac625adee7883474fb88a68cf044de375c679f3ea2d`；本地构建未记录快照，以 Release 为准。
- **验证口径**：`pnpm check`、完整 `pnpm test`、`pnpm test:ui`、`pnpm test:axe`、`pnpm build`、`pnpm check:bundle`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 由 PR CI 复核；发布资产以 `v2026.12.66` tag CI Release 实际资产为准。

## v2026.12.65 - 2026-12-30

### README MCP 互链、12.64 provenance SHA 笔误修正与 Stage B 动作坞顺序修复

> 承接 `v2026.12.64`。本版为 2026.12.65 统一发版之人脉仓：中英文 README 顶部互链根仓 MCP 指南；修正 v2026.12.64 发布回执中 `release-provenance.json` 的 SHA-256 笔误（改为 Release 实测 `cefa93eabf846ceb1c7cb9d4428150eaa6b2b777fca1f6e7aa5def39ffedb432`）；同步根仓 `11d555b8`（PR #43）Stage B 的 `public/lv-kit-compass.js`（「都显示」布局下快捷动作坞恢复到插件磁贴上方）。不改用户原始 Markdown、schema、数据模型、预算 JSON、lv-kit 业务逻辑与 tracked `package.zip.sha256`（保持 v2026.12.64 官方值），不删字段、不迁移旧数据。

- **README MCP 互链（PR #104 / T-W4-04）**：`README.md` / `README.en-US.md` 顶部版本行下方新增根仓 `docs/MCP-GUIDE.md` 指南链接，中英文对齐。
- **v2026.12.64 文档 SHA 笔误修正（PR #104）**：`CHANGELOG.md` / `docs/CURRENT-STATUS.md` 中 `release-provenance.json` SHA-256 更正为 Release 资产实测 `cefa93eabf846ceb1c7cb9d4428150eaa6b2b777fca1f6e7aa5def39ffedb432`（旧误值全仓零残留）。
- **Stage B sync-kit（PR #105，根仓 `11d555b8`）**：`.lv-kit.lock.json`（generated=42）与 `public/lv-kit-compass.js` 同步新 compass chunk（SHA-256 `513df13b23f3f502b76d5ce5a630e8ed7fd50369e344737098e70f6820fc528e`，raw 301239 B）：桌面 popover 动作坞恢复到磁贴上方、移动 sheet 动作坞恢复到 grid 上方；其余 41 项 lock 不变。
- **本地构建（2026-12-30，Windows，v2026.12.65 发版准备）**：`dist/index.js` 2286643 B（gzip 700069 B，ratchet 721162 B 余 21093 B，hard 760000 B 余 59931 B；700069 略高于 700000 warn 阈值但仍在有效上限内）、`dist/index.css` 570794 B、`dist/kernel.js` 90411 B、`dist/plugin.json` 2668 B（version 2026.12.65）、`package.zip` 2790053 B / SHA-256 `90406d57b2672cb139417502de72cf443e77ac6f974468abe40a125626272a01`（本地 Windows 快照留档；`package.zip.sha256` 已按 Release 实际资产回写）。
- **发布回执**：v2026.12.65 已发布 GitHub Release（release id `503818476`，published `2026-12-30T11:17:56Z`）：`package.zip` 2789817 B / SHA-256 `e180b50053cd48359aeebc290e56f41bb3a1f17c9a78e8f875c28ec828fd86b0`（`package.zip.sha256` 资产 78 B / asset SHA-256 `78c8aa315f02b9e5eaf22ac3370060b891bb11dd32c5100ae379203f11d2bf8d`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9386 B / SHA-256 `b949a2728fd173552a81010e11fd7bba2a3542961a9e460e066c1578e5aae6cc`；本地 Windows 快照 2790053 B / SHA-256 `90406d57b2672cb139417502de72cf443e77ac6f974468abe40a125626272a01`（字节数差 236 B，以 Release 为准）。
- **验证口径**：`pnpm check`、完整 `pnpm test`（unit + ecosystem-reliability 81/81）、`pnpm test:ui`、`pnpm build`、`pnpm check:bundle`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 0 违规、`bazaar-release-preflight --tag v2026.12.65` 与 devkit `bazaar-check --version 2026.12.65` 结果见 `docs/CURRENT-STATUS.md`；发布资产以 `v2026.12.65` tag CI Release 实际资产为准。

## v2026.12.64 - 2026-12-30

### 移动端 44px 胶囊瘦身、chunk DOM id 前缀与 Stage B 共享底座 44px

> 承接 `v2026.12.63`。本版为 2026.12.64 统一发版之人脉仓：移动端次级胶囊/标签/徽标按「视觉 28–34px + 透明 ::after 44px 热区」收紧；chunk DOM id 迁移到 `siyuan-contacts-chunk-*` 专属前缀；同步根仓 `30d1624d`（lv-kit 44px）的罗盘/胶囊/触钮与 `lv-ui` 托管资产。不改用户原始 Markdown、schema、数据模型、预算 JSON、lv-kit 业务逻辑与 tracked `package.zip.sha256`（保持 v2026.12.63 官方值），不删字段、不迁移旧数据。

- **移动端 44px 调优（PR #100）**：`src/index.scss`、`src/chunks/offline-map.scss`、`RelationGraph.svelte`、`OrgMultiSelect.svelte`、`OrgOperationRecovery.svelte`、`QuickRecordComposer.svelte`、`OfflineContactsMap.svelte` 将详情标签/迷你胶囊/锚点胶囊、首页城市/队列胶囊、快捷记录 chips、离线地图视角/隐私/图层/筛选胶囊、图谱寻路胶囊与关系边分段按钮、组织多选删除徽标与恢复胶囊视觉收 28–34px 并以透明 `::after`（视角胶囊文本改内层 span 溢出省略）保留 44px 热区；主按钮/下拉/输入仍 ≥44px；更新 5 个既有 44px 契约测试并新增 `tests/topic203-contacts-44px-compact.test.ts`。
- **DOM id 命名空间隔离（PR #99）**：`src/libs/chunk-loader.ts` 新增 `CONTACTS_CHUNK_DOM_ID_PREFIX = "siyuan-contacts-chunk"` 与 `contactsChunkDomId()`，`invalidateContactsChunk` / `injectCssLink` / `injectChunkScript` 改用 `siyuan-contacts-chunk-js|css-<name>`，不再摘除闪卡/考试的 `lv-chunk-js-*` / `lv-chunk-css-*` 节点（含 hub.css 互删）；`tests/wave4-contacts-chunk-dedupe.test.ts` 新增 DOM id 跨插件隔离回归与源码守卫。
- **Stage B sync-kit（PR #101，根仓 30d1624d）**：`.lv-kit.lock.json`（generated=42）与 `public/lv-kit-compass{-dock,-settings}.js`、`src/libs/ui/lv-ui.{css,ts}` 同步 lv-kit 44px；compass `d699580c…` / compass-dock `3d175846…` / compass-settings `d6c3e4bc…` / lv-ui.css `c8699879…` / lv-ui.ts `c0dca306…`。
- **本地构建（2026-12-30，Windows，v2026.12.64 发版准备）**：`dist/index.js` 2286643 B（gzip 700069 B，ratchet 721162 B 余 21093 B，hard 760000 B 余 59931 B；700069 略高于 700000 warn 阈值但仍在有效上限内）、`dist/index.css` 570794 B、`dist/kernel.js` 90411 B、`dist/plugin.json` 2668 B（version 2026.12.64）、`package.zip` 2790338 B / SHA-256 `eb002637e3f20a9c3d2ce61503f44cb081f87759b51c9ff7bb0aa12f75a54e5e`（本地 Windows 快照留档；`package.zip.sha256` 已按 Release 实际资产回写）。
- **发布回执**：v2026.12.64 已发布 GitHub Release（release id `503613656`，published `2026-12-30T08:09:37Z`）：`package.zip` 2789919 B / SHA-256 `f7f3813c35a02a07c47d276bd0704a449ca7fcb7fa63c668e4d8933d4c235eb2`（`package.zip.sha256` 资产 78 B / asset SHA-256 `e82238947093f82d6c5e0f0e6d7f1bce1a664943a1d28ff9d9dc1dd9c0901574`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9386 B / SHA-256 `cefa93eabf846ceb1c7cb9d4428150eaa6b2b777fca1f6e7aa5def39ffedb432`；本地 Windows 快照 2790338 B / SHA-256 `eb002637e3f20a9c3d2ce61503f44cb081f87759b51c9ff7bb0aa12f75a54e5e`（以 Release 为准）。
- **验证口径**：`pnpm check`、完整 `pnpm test`（unit + ecosystem-reliability 81/81）、`pnpm test:ui`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 0 违规、`bazaar-release-preflight --tag v2026.12.64` 与 devkit `bazaar-check --version 2026.12.64` 结果见 `docs/CURRENT-STATUS.md`；发布资产以 `v2026.12.64` tag CI Release 实际资产为准。

## v2026.12.63 - 2026-12-30

### 紧急热修：分包注册表命名空间隔离，修复与闪卡/考试/拾遗的 __lvChunks 跨插件冲突导致工作台/关系图谱/组织页加载失败

> 承接 `v2026.12.62`。本版为 contacts 单仓紧急热修：将全部 IIFE 分包在共享 `window.__lvChunks` 注册表中的键统一迁移到专属命名空间 `siyuan-contacts:<name>`（`libs` / `relation-graph` / `offline-map` / `settings` / `data-io` / `hub`），不再读写其它插件使用的裸键 `libs` / `hub` / `settings`；修复同一窗口先打开闪卡或考试后，打开人脉工作台/关系图谱/组织页报「人脉共享分包 libs 未就绪（缺少：__lvContactsLibs）」及 `Cannot read properties of undefined (reading 'hubTabOverview')` 的加载失败。不改用户原始 Markdown、schema、数据模型、预算 JSON、lv-kit 与 tracked `package.zip.sha256`，不删字段、不迁移旧数据。

- **根因**：多插件共享 `window.__lvChunks`；闪卡与考试都注册裸键 `libs`（闪卡还注册 `hub`，拾遗注册 `settings`）。v2026.12.62 新增共享 `chunks/libs.js` 前置加载后，`loadContactsChunk("libs")` 看到已存在的 `__lvChunks.libs` 即提前返回，跳过人脉自己的 libs 脚本；随后 `assertContactsLibsReady()` 因 `__lvContactsLibs` 缺失抛错，重试仍命中。v2026.12.61 无 libs 前置链路，故此前未暴露；同类 `hub` / `settings` 冲突也一并消除。
- **修复（PR #96）**：`src/libs/chunk-loader.ts` 新增 `CONTACTS_CHUNK_REGISTRY_PREFIX = "siyuan-contacts:"` 与 `contactsChunkRegistryKey()`，所有读取/删除/复用判断改走命名空间键；`src/chunks/{libs,relation-graph,offline-map,settings,data-io,hub}.ts` 按键合并注册到 `__lvChunks["siyuan-contacts:<name>"]`；`src/libs/contacts-shared-manifest.ts` readiness 读取与 `src/index.ts` Doctor 探针同步；`scripts/e2e/ui/lowfreq-chunk-dev.js` 与相关测试契约同步。
- **回归测试**：`tests/wave4-contacts-chunk-dedupe.test.ts` 新增跨插件命名冲突用例，预置闪卡/考试 `__lvChunks.libs`、闪卡 `__lvChunks.hub`、拾遗 `__lvChunks.settings` 后再加载人脉 `hub` / `settings` / `data-io`，断言仍先加载人脉自身 libs、不误用/覆盖他插件模块且 `__lvContactsLibs` 就绪。
- **兼容性**：保留 `window.__lvChunks` 按键合并语义与其它插件键值不动；旧版本已缓存分包不依赖裸键，本修复无需数据迁移。
- **本地构建（2026-12-30，Windows，v2026.12.63 发版准备）**：`dist/index.js` 2286599 B（gzip 700064 B，ratchet 721162 B 余 21098 B，hard 760000 B 余 59936 B；700064 略高于 700000 warn 阈值，仍在有效上限内）、`dist/index.css` 568802 B、`dist/kernel.js` 90411 B、`dist/plugin.json` 2668 B（version 2026.12.63）、`package.zip` 2789137 B / SHA-256 `6753c6d5abecad2b69950cd896010d1bc029094fae90d347fdf20f37c58489cf`（本地 Windows 快照留档；`package.zip.sha256` 已按 Release 实际资产回写）。
- **验证口径**：`pnpm check`、完整 `pnpm test`（unit + ecosystem-reliability 81/81）、`pnpm test:ui`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 0 违规、`bazaar-release-preflight --tag v2026.12.63` 与 devkit `bazaar-check --version 2026.12.63`（BAZAAR_GATE_OK）结果见 `docs/CURRENT-STATUS.md`；本地 `pnpm check:release` 因 tracked `package.zip.sha256` 保持 v2026.12.62 官方值而仅报本地构建散列差异，发布资产以 `v2026.12.63` tag CI Release 实际资产及回写为准。
- **发布资产**：v2026.12.63 Release（2026-12-30，release id `503511699`，published `2026-12-30T06:19:28Z`）：`package.zip` 2,789,404 B / SHA-256 `aebc29deceef7cb9d61b111789ee700104c42c09fa1730e7410601b7f21aacdc`（`package.zip.sha256` 资产 78 B / asset SHA-256 `3f2fe781657709e4999beb3729b51015242178c3df0d8071ffc6e49b6466f633`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9386 B / SHA-256 `7e8a103e85becb5588b6b1e53f7f0b7a9ca093c2a1939daec8a2211809ac75bd`；本地 Windows 发版准备快照 2,789,137 B / SHA-256 `6753c6d5abecad2b69950cd896010d1bc029094fae90d347fdf20f37c58489cf`（以 Release 为准）。

## v2026.12.62 - 2026-12-30

### Wave 4 共享 domain 与组件 IIFE 两层去重、思源 1.3.0、MCP 语义对齐与 Stage B 基线

> 承接 `v2026.12.61`。本版为 2026.12.62 统一发版之人脉仓（Wave 4）：新增 `__lvContactsShared` 共享域与 `chunks/libs` 两层 IIFE 去重并登记发布资源；`siyuan` 1.2.7 → 1.3.0 单变量升级，`npm-run-all` 切换 `npm-run-all2@^9.1.0`；恢复 `.lvct-closeguard` 的 `layer-ok` 声明注释并对齐 `MCP-WRITE.md` 跨重载令牌/回滚语义；同步 Wave 4 Stage A0/B 共享 `lv-kit`（42 项 lock：罗盘主区默认都显示/可分标签、记事页紧凑胶囊与 × 修复、移动磁贴 CSS 回归修复、通知配置 `compassMainLayout`）。不改用户原始 Markdown、schema、数据模型与预算 JSON，不删字段、不迁移旧数据。

- **共享 domain 与组件 IIFE 两层去重（PR #88）**：新增 `src/chunks/libs.ts`、`src/libs/contacts-shared-host.ts`、`contacts-shared-manifest(.json|.ts)` 与 `__lvContactsShared` 运行时共享层；`vite.config.ts` / `chunk-loader.ts` 接入 `chunks/libs.js|css` IIFE 分包并在 `plugin.json publish.resources` 与 `scripts/check-release.mjs` 登记；新增 `tests/wave4-contacts-chunk-dedupe.test.ts`。
- **工具链升级（T-W4-02）**：`siyuan` 1.2.7 → 1.3.0（单变量）+ 锁文件同步；`npm-run-all` → `npm-run-all2@^9.1.0`；不升其它依赖，不改版本/预算/lv-kit 源码。
- **修复与文档口径（PR #87 / #90）**：恢复 `src/index.scss` `.lvct-closeguard.layer-ok` 声明注释；`docs/MCP-WRITE.md` 对齐 `confirmToken`/`PendingBaseline`/`rollbackToken` 跨重启持久化与回滚语义。
- **Stage A0/B 共享底座（PR #89 / #93）**：`sync-kit --emit-lock` 42 项同步；`lv-storage-layers` / `lv-sync-safe-persist` / `lv-notice-kit`（`compassMainLayout` 默认 `both`）与 `public/lv-kit-compass.js`（300,102 B）、`public/lv-kit-compass-settings.js`（121,535 B）、`public/lv-kit-capture.js`（57,473 B）更新。
- **本地构建（2026-12-30，Windows，v2026.12.62 发版准备）**：`dist/index.js` 2286464 B（gzip 700005 B，ratchet 721162 B 余 21157 B，hard 760000 B 余 59995 B；700005 略高于 700000 warn 阈值，仍在有效上限内）、`dist/index.css` 568802 B、`dist/kernel.js` 90411 B、`dist/plugin.json` 2668 B（version 2026.12.62）、`package.zip` 2788085 B / SHA-256 `817e67a9e80fab65ed455ae156fd18f36a1057bdf03418656574dc89f4087737`（本地 Windows 快照留档；`package.zip.sha256` 已按 Release 实际资产回写，entries=37）；`pnpm check` PASS（tsc 双配置 + svelte-check 0 errors / 447 warnings）、`pnpm build` PASS、`pnpm check:bundle` PASS（700005 ≤ 721162，WARN 仅超 warn 阈值）、`pnpm audit:tokens`、`node scripts/check-redlines.mjs` 全绿 0 新增违规、`bazaar-release-preflight --tag v2026.12.62`（BAZAAR_PREFLIGHT_OK 2788085 B）与 devkit `bazaar-check --version 2026.12.62`（BAZAAR_GATE_OK，issues=0，entries=37）通过；`pnpm check:release` 本地因 Windows 构建 `package.zip` 与 Release 散列不同仍报 checksum 差异，以 tag CI Linux 构建为准
- **发布资产**：v2026.12.62 Release（2026-12-30，release id 503384113，published 2026-12-30T03:40:37Z）：`package.zip` 2,788,935 B / SHA-256 `45887b55c05480b5d51a4ebfec022089ad6393ab6e5b940ff13ea253b5d6bc3e`（`package.zip.sha256` 资产 78 B / asset SHA-256 `7aa8d417cc273cfa56612e8861877608b348fedc01843670c00ad83772e04e78`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9386 B / SHA-256 `c27f85cd0063ea2fca906c6ca5e8f0fdb0ae6ad530ba5c077e0e556a2f34ebc0`；本地 Windows 快照 2,788,085 B / SHA-256 `817e67a9e80fab65ed455ae156fd18f36a1057bdf03418656574dc89f4087737`（差 850 B，以 Release 为准）。
- **文档与验证**：`package.json` / `plugin.json` / `src/domain/app-version.ts` / `src/domain/model.ts`、双语 README、CHANGELOG 与 `docs/CURRENT-STATUS.md` 同步 2026.12.62；README 仅最新 `v2026.12.62` 直显、`v2026.12.61` 及历史并入唯一折叠区；`pnpm check`、完整 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs`、`bazaar-release-preflight --tag v2026.12.62` 与 devkit `bazaar-check --version 2026.12.62` 结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.61 - 2026-12-30

### Wave 3 PersonDetail 子视图拆分、SCSS 去重 26.5%、确定性打包与 Stage B 基线

> 承接 `v2026.12.60`。本版为 2026.12.61 统一发版之人脉仓：拆解 `PersonDetail.svelte` 为 8 个 Svelte 5 子视图并接入 `RequestScope`；`src/index.scss` 等价去重 548,202 → 403,050 B（−26.48%，非 kit `!important` 696 → 664）；vCard `rawExt` + ICS VALARM；MCP 写状态跨重启持久化；确定性 jszip 打包；同步 Wave 3 Stage B lv-kit 42 项 lock 与 `check-redlines.mjs` / `important-baseline.json`。不改用户原始 Markdown、schema、数据模型与预算 JSON，不删字段、不迁移旧数据。

- **PersonDetail 拆分与请求竞态治理（T-W3-07）**：`PersonDetail.svelte` 8,658 → 7,709 行，拆出 8 个 `src/components/people/detail/` 子视图；新增 `src/domain/request-scope.ts`（AbortController-backed RequestScope）接入全部异步加载器，切换联系人或刷新时取消旧请求。
- **SCSS 去重与互通/MCP 增强（T-W3-07）**：`src/index.scss` 548,202 → 403,050 B（−26.48%），非 kit `!important` 696 → 664，编译 `dist/index.css` 605.98 → 568.80 kB，0 视觉/移动/深色回归；vCard 保留 `rawExt`（注入/二进制防护 + `custom-lvct-vcard-rawext` IAL 投影）并新增 RFC 5545 VALARM；MCP 写 `confirmToken`/`PendingBaseline`/`rollbackToken` 跨重启持久化（Goja ES2015 安全，不动 lv-kit 托管文件）；`MiniRelationRadar.svelte` aria-label/≥12px/移动 44px。
- **确定性打包与 Stage B（T-W3-03 / Stage B）**：`scripts/deterministic-zip.mjs` 替换 zip 插件（SOURCE_DATE_EPOCH 优先、CalVer 12:00Z 兜底、确定性 buildId，连续构建字节一致）；42 项 lv-kit lock + `scripts/check-redlines.mjs` / `scripts/important-baseline.json` 原样同步。
- **发布资产**：v2026.12.61 Release（2026-12-29，release id 503122970，published 2026-12-29T22:37:30Z）：`package.zip` 2,950,769 B / SHA-256 `1b9a9b72b5e96f6a618f128f7eaf1b25597274be2e45baaa750ae19ce0fdb203`（`package.zip.sha256` 资产 78 B / asset SHA-256 `17df7245bb51adf801b4203fda398928924cff86b6813d18d451a0d15791a8d9`，已按 Release 实际资产回写）；Release 另含 `release-provenance.json` 9147 B / SHA-256 `e3349ee2543ff1e67b321d30f9d865b1d455084269ac6d744005a557714109e4`。
- **文档与验证**：`package.json` / `plugin.json` / `src/domain/app-version.ts` / `src/domain/model.ts`、双语 README、CHANGELOG 与 `docs/CURRENT-STATUS.md` 同步 2026.12.61；README 仅最新 `v2026.12.61` 直显、`v2026.12.60` 及历史并入唯一折叠区；`pnpm check`、完整 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`pnpm audit:tokens`、`node scripts/check-redlines.mjs`、`bazaar-release-preflight --tag v2026.12.61` 与 devkit `bazaar-check --version 2026.12.61` 结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.60 - 2026-12-29

### Wave 2 共享底座原语、Svelte 分包外置与虚拟人脉体验

> 承接 `v2026.12.57`。本版为 2026.12.60 统一发版之人脉仓：接入 Wave 2 共享底座（同步 lv-kit 2026.12.60 共 36 项、6 个 core 原语与 `check-redlines` 门禁），主包外置 Svelte 与共享运行时、低频分包重组为 `settings` / `data-io` / `hub` 三组，新增「一键体验 3 位虚拟人脉」（可一键清除），并统一 IME 守卫与农历表到共享 `isImeComposing` / `core/lv-lunar`；不改用户原始 Markdown、schema、数据模型与预算 JSON，不删字段、不迁移旧数据。

- **共享底座同步与红线门禁（PR #79）**：Stage B `sync-kit` 36 项，新增 `src/libs/core/lv-sync-safe-persist.ts`、`lv-concurrency.ts`、`lv-storage-layers.ts`、`lv-ime.ts`、`lv-lunar.ts`、`lv-kernel-readonly.ts`；同步 `lv-encrypted-notebook` 与 `lv-notice-kit` 共享资产；接入 `scripts/check-redlines.mjs`，4 个 GitHub Action 固定 SHA 并统一 `linux-zip-preflight.yml` Node 24 预检。
- **共享原语业务接入（PR #80）**：`src/libs/ime.ts` 兼容再导出共享 `isImeComposing(e)`，统一替换 `OccasionDialog`、Ctrl+Enter、文档搜索 Escape 及 34+ 组件/文本搜索 Enter 的 IME 守卫；`src/domain/lunar.ts` 删除 235 行重复农历表，改为再导出共享 `core/lv-lunar.ts` 唯一事实源；`tests/ime-input-guards.test.ts`、`tests/lunar.test.ts` 等回归保持全绿。
- **Svelte 外置与分包重组（PR #78 / T-W2-02）**：`src/index.ts` 通过共享全局变量外置 Svelte 运行时（`svelte`、`svelte/internal/client`、`svelte/reactivity`），原 `contacts-lowfreq` 分包拆分重组为 `settings` / `data-io` / `hub` 三个独立 IIFE 分包并共享同一 CSS；补充 `run-provenance` / `extra-release-assets`、发布关键词与元数据。
- **虚拟人脉体验（PR #78）**：空名册新增「一键体验 3 位虚拟人脉」，创建带 `custom-lvct-demo=true` 标记的 3 位虚拟联系人及两两关系并自动打开图谱；横幅可「一键清除虚拟人脉」，仅解绑并删除本记录创建且仍带标记的文档，不触碰任何已有联系人。
- **单测**：新增 `tests/wave2-demo-people.test.ts`；更新 IME、分包、元数据与农历相关测试；`tests/phase1-contacts-p01-p04-p11.test.ts` 与 `tests/v3-wave1-contacts.test.ts` 动态对齐 `package.json` 版本。
- **本地构建（2026-12-29）**：`dist/index.js` 2265655 B（gzip 692084 B）、`dist/index.css` 605982 B、`dist/kernel.js` 80386 B、`dist/plugin.json` 2619 B（version 2026.12.60）、`package.zip` 2945709 B / SHA-256 `3c0cb1ed7b6353d486f3a0d05858a040054868e7515fe5476b8455f718a7b54d`（本地 Windows 快照留档；`package.zip.sha256` 保持 v2026.12.57 官方 sidecar 不动）；`check:bundle` PASS（692084 ≤ 721162，余 29078 B）。
- **本地验证（2026-12-29）**：`pnpm check` 0 errors（既有 Svelte deprecation warnings 447 条 / 59 文件）；完整 `pnpm test` PASS（unit 2075/2075 + 生态可靠性 81/81）；`pnpm build` PASS；`pnpm check:bundle` PASS（692084 ≤ 721162，余 29078 B）；`node scripts/check-release.mjs` PASS（构建后 sidecar 校验通过，tracked `package.zip.sha256` 已恢复官方 v2026.12.57 sidecar）；`pnpm run audit:tokens` PASS；`node scripts/check-redlines.mjs` 0 违规；`bazaar-release-preflight --tag v2026.12.60` `BAZAAR_PREFLIGHT_OK`（listed=2026.12.57，zip=2945709B）；devkit `bazaar-check` `BAZAAR_GATE_OK`（issues 0，entries 36）；`pnpm test:ui` / `test:ui:mobile` 由 CI 复验。
- **验证与发布**：最终发行资产以 `v2026.12.60` tag CI Release 为准并另行回写；`pnpm test:ui` / `test:ui:mobile` 由 CI 复验。
- **发布资产**：v2026.12.60 Release（2026-12-29，release id 502704949 / `RE_kwDOVo4vIs4d9qs1`，published 2026-12-29T16:47:10Z）：`package.zip` 2,945,706 B / SHA-256 `c64ea3bdcc5678f3d8a58fbf1b67a331741cb1365dbbbd2822d376d4211df0b2`（`package.zip.sha256` 资产 78 B / asset SHA-256 `74830c4b9475ae964489408f026be00ba78e1534e05c35fddb80d3337dc8b32c`，已按 Release 实际资产回写）；本地 Windows 快照 2,945,709 B / SHA-256 `3c0cb1ed7b6353d486f3a0d05858a040054868e7515fe5476b8455f718a7b54d`（差 3 B、平台构建差异，以 Release 为准）；Release 另含 `release-provenance.json` 9147 B / asset digest `7df213e7860706cc4123ef617a544efef6f8bf20f62cc100d5d9b4dcf323212d`。

## v2026.12.57 - 2026-12-29

### 合并快照回滚/7 天撤销、渠道损坏恢复与农历表 1933/2060 修正

> 承接 `v2026.12.56`。本版为 2026.12.57 统一发版之人脉仓：为重复联系人合并增加快照留档、失败自动补偿回滚与 7 天内撤销；通讯渠道属性/受控区块损坏时显式报错并给出恢复指引，不再静默降级为空数组；修正 1933/2060 农历表（60 个公历日错一天）；同步 lv-kit 2026.12.57 与 `check-redlines` 门禁。不改用户原始 Markdown、schema、数据模型与预算 JSON，不删字段、不迁移旧数据。

- **合并快照、失败回滚与 7 天撤销（PR #73）**：新增 `src/domain/merge-snapshot.ts` 与 `src/services/merge-snapshot.ts`；合并任何写操作之前落盘 `contact-merge-snapshots.json`（主次人物摘要、24 个插件自管 JSON 存储键原始值与存在标记、人物文档自定义属性；合并失败自动补偿回滚并标记 `rolled_back` / `rollback_failed`）；成功后保留 7 天、最多 12 条，设置页「合并撤销（7 天内）」列出可撤销合并并二次确认撤销，亦可通过 `listContactMergeUndos` / `undoContactMerge` 调用；i18n 新增 12 条中英键。
- **渠道损坏显式恢复（PR #73）**：`src/domain/person-channels.ts` 新增 `parseChannelsAttribute`（兼容 URL 编码与原始 JSON）与 `PersonChannelsCorruptError`；非法 JSON/非数组时抛出带修复与备份恢复指引的错误，不静默返回空数组、不覆盖原数据。
- **农历表 1933/2060 修正（PR #74）**：`src/domain/lunar.ts` 修正 1933 `0x06e95 → 0x16a95` 与 2060 `0x0a2e0 → 0x092e0`，修复 `1933-07-22..08-20` 与 `2060-04-30..05-29` 共 60 个公历日转农历错一天；`tests/lunar.test.ts` 新增权威表 60 天 + 4 边界日双向回归。
- **lv-kit 同步、红线门禁与发布工作流对齐（PR #75）**：同步 `.lv-kit.lock.json`、`lv-encrypted-notebook`（共享 `sqlAll` / `sqlChunked` 显式 LIMIT ≤64 分页，存在加密本时块归属查询失败 fail-closed 为 `unverified_block`）、`lv-ui` 清理与 `lv-kit-vault.js`，接入 `scripts/check-redlines.mjs` 与 `linux-zip-preflight.yml` Node 24；`release.yml` 的 `plugin-name` 更正为 `siyuan-contacts`。
- **单测**：`tests/contact-write-services.test.ts` 覆盖合并快照/回滚/撤销、`tests/person-channels.test.ts` 覆盖损坏显式报错、`tests/c0-contacts-emergency.test.ts` 更新回归；`tests/lunar.test.ts` 覆盖 1933/2060 权威 60 天与边界。
- **本地构建（2026-12-29）**：`dist/index.js` 2200210 B（gzip 670429 B）、`dist/index.css` 605398 B、`dist/kernel.js` 80386 B、`dist/plugin.json` 2272 B（version 2026.12.57）、`package.zip` 2962332 B / SHA-256 `aff64edb40d6e25129fae65ae00835aa1f7fdda10e154408f4c5df7d62382e8a`（本地 Windows 快照留档；`package.zip.sha256` 保持 v2026.12.56 官方 sidecar 不动）；`check:bundle` PASS（670429 ≤ 721162，余 50733 B）。
- **本地验证（2026-12-29）**：`pnpm check` 0 errors（既有 Svelte deprecation warnings）；完整 `pnpm test` PASS（unit 2071/2071 + 生态可靠性 81/81）；`pnpm build` PASS；`pnpm check:bundle` PASS（670429 ≤ 721162，余 50733 B）；`node scripts/check-release.mjs` PASS（构建后 sidecar 校验通过，tracked `package.zip.sha256` 已恢复官方 v2026.12.56 sidecar）；`pnpm run audit:tokens` PASS；`node scripts/check-redlines.mjs` 0 违规；`bazaar-release-preflight --tag v2026.12.57` `BAZAAR_PREFLIGHT_OK`（listed=2026.12.56，zip=2962332B）；devkit `bazaar-check` `BAZAAR_GATE_OK`（issues 0，entries 32）。
- **验证与发布**：最终发行资产以 `v2026.12.57` tag CI Release 为准并另行回写；`pnpm test:ui` / `test:ui:mobile` 由 CI 复验。
- **发布资产**：v2026.12.57 Release（2026-12-29，release id 502145401，published 2026-12-29T09:25:58Z）：`package.zip` 2,962,331 B / SHA-256 `df25c0aa9186e2378ab41609ec5f4d029496b401ccd59f4ae1edef80372bd8b5`（`package.zip.sha256` 资产 78 B / asset SHA-256 `4530f3e2c0c505fc9c1d96b83a196d5b29898dffe5555fed31308589783249cb`，已按 Release 实际资产回写）；本地 Windows 快照 2,962,332 B / SHA-256 `aff64edb40d6e25129fae65ae00835aa1f7fdda10e154408f4c5df7d62382e8a`（差 1 B、平台构建差异，以 Release 为准）。

## v2026.12.56 - 2026-12-29

### vCard/ICS 互通修复与移动新建联系人按钮无障碍

> 承接 `v2026.12.55`。本版为 2026.12.56 统一发版之人脉仓：修复 vCard 4.0 `TEL;VALUE=uri:tel:` 前缀归一化、ICS 按 UTF-8 字节折行与 CATEGORIES 逐项转义、vCard ORG/ADR 转义分号分段与多 TEL 往返、ICS 孤立 CR 转义及移动端新建联系人 `+` 按钮无障碍（PR #70）；不改用户原始 Markdown、schema、数据模型、预算 JSON、共享 kit 与门禁基线，不删字段、不迁移旧数据。

- **vCard 4.0 TEL URI 归一化（B-VCF-01）**：`src/domain/vcard.ts` 新增 `normalizeTelephoneValue`，对 TEL 值 `unescapeVcf/trim` 后大小写不敏感剥离 `tel:` scheme 并保留 `;ext=102` 等后续参数，覆盖 `phone` / `phoneValues` 与 `methodPreview`；纯 `tel:` 空值继续过滤，不产生预览候选。
- **ICS UTF-8 字节折行（B-ICS-01=F4）**：`src/domain/ical-export.ts` 的 `foldIcsLine` 改为 Unicode 码点遍历 + UTF-8 字节计数（首行 ≤75 octets，续行含前导空格 ≤75 octets，不劈开 emoji 代理对；恰好 75 B 不折、>75 B 必折）。
- **ICS CATEGORIES 分隔符（B-ICS-02）**：`CATEGORIES` 改为逐项 `escapeIcsText` 后用未转义逗号连接，分类内逗号/分号单独转义、列表分隔符不再被误转义。
- **vCard ORG/ADR 与多 TEL 往返（F1/F2）**：ORG/ADR 改用 `rawFirst` 保留原始转义文本，先 `splitUnescaped(";")` 再逐段 `unescapeVcf`（修复 `\;` 误当分隔符）；多 TEL 解析回填 `extraPhones`（按源顺序保留 TYPE，`serializeVcf` 支持逗号多 TYPE），`parseVcf → serializeVcf → parseVcf` 保留全部号码与 TYPE。
- **ICS 孤立 CR 转义（F3）**：`escapeIcsText` 换行转义改为 `/\r\n|\r|\n/g` → `\n`，覆盖孤立 `\r`。
- **移动无障碍（AXE-CT-01）**：`src/components/Workbench.svelte` 移动端隐藏 `.lvct-workbench__header-btn-text` 后，新建联系人 44×44 `+` 按钮补本地化 `aria-label`（`text("peopleCreate", "新建联系人")`），搜索图标按钮同步补本地化 `aria-label`；无裸中文新增。
- **单测**：`tests/vcard.test.ts`、`tests/ical-export.test.ts`、`tests/a11y-contacts-styles.test.ts` 新增 vCard TEL URI、ORG/ADR、多 TEL TYPE 往返、CR/CRLF/LF、UTF-8 折行/emoji/CATEGORIES 与 aria-label 回归断言。
- **本地构建（2026-12-29）**：`package.zip` 2955177 B / SHA-256 `ed572bbf78f8524d62f21955ef6c2526395be844da94ad451c8cf75cc4f50b79`（本地快照留档；本地两阶段回填时为 `<hex>  package.zip`；Release 实际资产见下行并已回写 `package.zip.sha256`）；`dist/index.js` 2189105 B（gzip 666905 B）、`dist/index.css` 605398 B、`dist/kernel.js` 80386 B、`dist/plugin.json` 2272 B（version 2026.12.56）；`check:bundle` PASS（666905 ≤ 721162，余 54257 B）；`pnpm check` 0 errors（447 条既有 Svelte deprecation warnings），全量 `pnpm test` 2063/2063 + 生态可靠性 81/81，`check:release` PASS，`audit:tokens` 通过，`bazaar-release-preflight` `BAZAAR_PREFLIGHT_OK`（version=2026.12.56 listed=2026.12.55 zip=2955177B），devkit `bazaar-check` `BAZAAR_GATE_OK`（issues 0，entries 32）。
- **发布资产**：v2026.12.56 Release（2026-12-29，release id 501755701，published 2026-12-29T02:18:06Z）：`package.zip` 2,955,178 B / SHA-256 `c094e9d93b530c760be28a331b097f61a3f85a8b6492a5a961e3270b486bc029`（`package.zip.sha256` 资产 78 B / asset SHA-256 `2d06628b72fd1d671b889af69024a7e12f687e9d92cb9ff04e447a60c15c08ff`，已按 Release 实际资产回写）；本地 Windows 快照 2,955,177 B / SHA-256 `ed572bbf78f8524d62f21955ef6c2526395be844da94ad451c8cf75cc4f50b79`（差 1 B、平台构建差异，以 Release 为准）。
- **验证与发布**：已通过本地全门禁（`pnpm check`、`pnpm build`、`pnpm test` 2063/2063 + eco 81/81、`check:bundle`、`check:release`、`audit:tokens`、`bazaar-release-preflight`、devkit `bazaar-check`）；最终发行资产以 `v2026.12.56` tag CI Release 为准。

## v2026.12.55 - 2026-12-29

### 人脉精简第二步：完整档案核心化 + 备注提炼要点（可选）

> 承接 `v2026.12.54`。本版落地方向为「默认极简、按需展开、备注兜底、数据不删」的第二步（topic#195 ③④）：完整档案页签默认只展示核心模块，其余低频模块统一收进默认折叠的「更多资料」；新建/编辑备注与完整档案个人备注编辑态下方新增「从备注提炼要点（可选）」，复用 `extractFactsFromText` 生成候选，逐项勾选确认才写入，未确认/取消零写入。不改用户原始 Markdown、schema、数据模型、预算 JSON、门禁与测试基线，不删字段、不迁移旧数据。

- **完整档案核心化（#65）**：`PersonDetail` 完整档案默认只展示 联系方式 → 个人备注 → 单位与职业（组织归属 + 轻量单位 + 职业/技能专长）→ 重要日期与最近交互（生日倒计时、初识溯源/引荐人、最近 3 条互动 + 查看全部互动）；偏好要点、人情行程、身份补充与文档资产统一收进默认折叠的 `<details id="lvct-rec-more">`「更多资料（N 项）」，保留原 `#lvct-rec-identity` / `#lvct-rec-memory` / `#lvct-rec-social` / `#lvct-rec-assets` 分组 id、空模块托盘、按需启用与全部编辑入口；锚点栏新增「单位与职业」「重要日期与最近交互」并保留既有分组锚点，点击低频分组锚点自动展开「更多资料」并定位目标分组；初识溯源移入核心重要日期，单位/职业移入核心单位与职业，分组计数与摘要去重。新增 11 个 `c3_1255_contacts_profile*` 中英键；新增 `tests/issue195-profile-core.test.ts` 与 `scripts/e2e/ui/profile-core-regression.js`。
- **备注提炼要点（可选）（#67）**：新增 `domain/note-fact-extract.ts`（复用 `extractFactsFromText`、忌口标注、去重与原子合并幂等）与共用 `NoteFactExtractor.svelte`：新建联系人、编辑资料与完整档案个人备注编辑态备注框下方新增「从备注提炼要点（可选）」，点击后才生成候选，默认全不勾选，逐项勾选并点击「确认写入所选」后才写入偏好要点；未确认或「取消提炼」零写入，无候选不显示预览；写入失败保留候选与勾选并可重试（丢失回执重试不重复写入）；关闭守卫 busy 纳入写入态、`persistAll`/`submit`/`retryFailed` 并发基线拦截，写前不放行关闭；新建联系人确认后暂存要点随 `ContactExtendedDraft.noteFacts` 创建时一并写入，改备注清空暂存；不自动保存备注或修改单位、生日、关系等其他字段。新增 23 个 `c3_1255_contacts_noteExtract*` / `c3_1255_contacts_factCategory*` 中英键；新增 `tests/note-fact-extract.test.ts`、`tests/issue195-note-extract.test.ts` 与 `scripts/e2e/ui/note-extract-regression.js`。
- **验证口径**：`pnpm check`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens`、`pnpm test`（unit + 生态可靠性 81/81）、`pnpm test:ui` / `pnpm test:ui:mobile`、`bazaar-release-preflight` 与 `release.py bazaar-check` 结果见 `docs/CURRENT-STATUS.md`；发布资产以 `v2026.12.55` tag CI Release 实际资产为准。
- **本地构建（2026-12-29）**：`package.zip` 2954352 B / SHA-256 `421f3a0f0bcf6b934da807917835e567f9fe878f1b1e07dfc47d54e12b965ef9`（本地快照留档；本地两阶段回填时为 `<hex>  package.zip`；Release 实际资产见下行并已回写 `package.zip.sha256`）；`dist/index.js` 2188780 B（gzip 666757 B）、`dist/index.css` 605398 B、`dist/kernel.js` 80386 B、`dist/plugin.json` 2272 B（version 2026.12.55）；`check:bundle` PASS（666757 ≤ 721162，余 54405 B）；`pnpm check` 0 errors（447 条既有 Svelte deprecation warnings，源码未改），全量 `pnpm test` 2054/2054 + 生态可靠性 81/81，`check:release` PASS，`audit:tokens` 通过，`pnpm test:ui` / `pnpm test:ui:mobile` 各 543/543，`bazaar-release-preflight` `BAZAAR_PREFLIGHT_OK`（listed=2026.12.54）、`release.py bazaar-check` `BAZAAR_GATE_OK`。
- **发布资产**：v2026.12.55 Release（2026-12-28，release id 501293322，published 2026-12-28T18:27:33Z）：`package.zip` 2,954,354 B / SHA-256 `81ad3fce31e2b992811415121ada5b76b21169280ab1a3ff0bd3d6a11ac8c0fe`（`package.zip.sha256` 资产 78 B / asset SHA-256 `4afb1b988cccf54fe052231123ef9506e0ed9262c5ee053d1d4423aa32543b2d`，已按 Release 实际资产回写）；本地 Windows 快照 2,954,352 B / SHA-256 `421f3a0f0bcf6b934da807917835e567f9fe878f1b1e07dfc47d54e12b965ef9`（差 2 B、平台构建差异，以 Release 为准）。

## v2026.12.54 - 2026-12-28

### 八仓统一发版（人脉）：受控写入 MCP 最小 PoC + 首屏精简与概览重构 + 联系方式与多电话 + 设置搜索 + 裸中文清零

> 承接 `v2026.12.52`。本版为 v2026.12.54 八仓统一发版之人脉仓：新增默认关闭的 `lv_contacts_write` 受控写入 MCP 最小 PoC（仅 5 个白名单字段、一次性 confirmToken + 基线重核 + 回滚 + 脱敏审计，不改 Markdown/IAL）；联系方式面板置顶、多电话分隔录入与多号码显示、人物小框概览重构、新建/编辑首屏精简第一步（第二步留 12.55）；设置页全局搜索与分区直达；Dependabot #31 依赖升级适配；全仓裸中文 367→0。不改用户原始 Markdown、数据模型与预算 JSON，不改门禁、预算与测试基线。

- **受控写入 MCP 最小 PoC（#55）**：新增独立 capability `lv_contacts_write` / `action: update_person`，只允许对单条联系人修改 phone/email/wechat/group/tags 5 个白名单 AV 字段；默认关闭 `mcpWritesEnabled`（与外部桥开关互不代替），每次写入需先预览脱敏 diff，经一次性 `confirmToken`（TTL 120 秒）+ 现场基线复核，写前备份，支持 `rollback_write` 回滚与脱敏审计（最近 200 条审计、50 条备份）；加密本/只读/锁定等一律 fail-closed，不写人物 Markdown/IAL。
- **联系方式面板与多电话（#51/#53/#52/#56）**：详情页「联系方式」面板置顶常显（手机/微信/邮箱/地址等），支持快捷添加/编辑并与编辑弹窗同源；新建/编辑电话框支持顿号或分号分隔多个号码，首个主号写总表 `phone`、其余写入多条电话渠道，编辑时回显全部号码并保留非电话渠道。
- **概览重构与首屏精简第一步（#54/#58）**：人物详情概览改为固定优先级结构化卡片（单位与组织、职业与特长、关系与重要日期）、地址直显与隐私遮挡、备注限高 4 行摘要，常驻破冰卡与速录收敛到顶部弹窗/活动页；新建联系人首屏只留 姓名/电话/微信/邮箱/分组与备注，其余收进默认折叠「更多资料（可选）」；编辑资料核心区为只读姓名/电话/微信/邮箱/备注/分组/标签，单位与组织（速填 + 正式多选合并同区块）、关系称谓、生日地区网站收进单个折叠，编辑备注与完整档案同源并纳入关闭守卫/并发基线/失败重试；不改 schema、不删字段、不迁移旧数据。
- **设置页全局搜索（#59）**：设置页支持关键词归一化（NFKC/大小写/空白）检索 6 大分区设置项，回车直达并高亮命中项。
- **依赖适配与裸中文清零（#57/#60–#63）**：Dependabot #31 依赖升级适配并修复 IIFE 沙箱与 QuickRecord 响应式循环；人脉裸中文 C1–C4 四片共 367 处清零（静态扫描 367→0），中英词条对齐。
- **验证口径**：`pnpm check`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens`、`pnpm test`（unit + 生态可靠性 81/81）、`pnpm test:ui` / `pnpm test:ui:mobile`、`bazaar-release-preflight` 与 `release.py bazaar-check` 结果见 `docs/CURRENT-STATUS.md`；发布资产以 `v2026.12.54` tag CI Release 实际资产为准。
- **本地构建（2026-12-28）**：`package.zip` 2944672 B / SHA-256 `966bd0eb6ad7d3ebf49cd66715b7e0d9b5266f6e1a21d0a9387100c6b2364b95`（本地快照留档；本地两阶段回填时为 `<hex>  package.zip`；Release 实际资产见下行并已回写 `package.zip.sha256`）；`dist/index.js` 2174548 B（gzip 662914 B）、`dist/index.css` 602091 B、`dist/kernel.js` 80386 B、`dist/plugin.json` 2272 B（version 2026.12.54）；`check:bundle` PASS（662914 ≤ 721162，余 58248 B）；`pnpm check` 0 errors（445 条既有 Svelte deprecation warnings，源码未改），全量 `pnpm test` 2042/2042 + 生态可靠性 81/81，`check:release` PASS，`audit:tokens` 通过，`pnpm test:ui` / `test:ui:mobile` 各 538/538，`bazaar-release-preflight` `BAZAAR_PREFLIGHT_OK`（listed=2026.12.52）、`release.py bazaar-check` `BAZAAR_GATE_OK`。
- **发布资产**：v2026.12.54 Release（2026-12-28，release id 501166932，published 2026-12-28T16:42:55Z）：`package.zip` 2,944,672 B / SHA-256 `c546655959cd63cb7b42ece21af744721070c92133544f7e6b957bba3dcee1ad`（`package.zip.sha256` 资产 78 B / asset SHA-256 `884fe0f89690ac31c4ceb5371b50d6811408c3203c320fc5e9b83343822a8634`，已按 Release 实际资产回写）；本地 Windows 快照 2,944,672 B / SHA-256 `966bd0eb6ad7d3ebf49cd66715b7e0d9b5266f6e1a21d0a9387100c6b2364b95`（大小相同、平台构建差异，以 Release 为准）。

## v2026.12.52 - 2026-12-28

### 维护与减债版（人脉）：裸中文再降 266 处 + Actions 依赖维护

> 承接 `v2026.12.51`。本版为 v2026.12.52 维护+减债版之人脉仓：7 个高频界面组件 266 处裸中文迁至中英 i18n 词条（静态扫描 633 → 367），合并 Dependabot Actions 升级；不改用户原始 Markdown、数据模型与预算 JSON，不改门禁、预算与测试基线。

- **i18n 裸中文再降 266 处**：`RelationGraph`、`PersonEditDialog`、`VCardDialog`、`OrgManagerDialog`、`AddPersonDialog`、`ContactMergeWizard`、`ExchangesHubDialog` 7 个组件旧裸中文命中全部清零（+258 个 `c3_1252_contacts_*` 双语键，zh-CN / en 对齐），静态扫描 633 → 367（目标 ≥250，其余命中保持未增）。
- **依赖维护**：Dependabot `#30` 合并（`actions/upload-artifact` v4 → v7）；npm minor/patch 组 `#31` 因升级后 IIFE 测试环境 `Element is not defined` 暂缓，待后续依赖适配专项。
- **验证口径**：`pnpm check`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`pnpm test`（含生态可靠性 81/81）、`pnpm test:ui` / `pnpm test:ui:mobile` 各 531/531、`bazaar-release-preflight` 与 `release.py bazaar-check` 结果见 `docs/CURRENT-STATUS.md`；发布资产以 `v2026.12.52` tag CI Release 实际资产为准。
- **本地构建（2026-12-28）**：`package.zip` 2879489 B / SHA-256 `50a6328755eb1823353130ff2d4aefda320ee73c0ea0bf25c8629ea5ffceea01`（本地快照留档；本地两阶段回填时为 `<hex>  package.zip`；Release 实际资产见下行并已回写 `package.zip.sha256`）；`dist/index.js` 2151610 B（gzip 656186 B）、`dist/index.css` 594160 B、`dist/kernel.js` 57300 B、`dist/plugin.json` 2272 B（version 2026.12.52）；`check:bundle` PASS（656186 ≤ 721162，余 64976 B）；`pnpm check` 0 errors / 0 warnings，全量 `pnpm test` 1996/1996 + 生态可靠性 81/81，`check:release` PASS，`pnpm test:ui` / `test:ui:mobile` 各 531/531。
- **发布资产**：v2026.12.52 Release（2026-12-28，release id 500408970，published 2026-12-28T05:44:19Z）：`package.zip` 2,879,490 B / SHA-256 `38d038e31afa67d8549d2e584388c09acb59e425d932009f622973bbbf53b709`（`package.zip.sha256` 资产 78 B / asset SHA-256 `94f8550843c6776d404968fe7dc0fbdf95277b6b79c23a1a3e545a48bba923f0`，已按 Release 实际资产回写）；本地 Windows 快照 2,879,489 B / SHA-256 `50a6328755eb1823353130ff2d4aefda320ee73c0ea0bf25c8629ea5ffceea01`（差 1 B、平台构建差异，以 Release 为准）。

## v2026.12.51 - 2026-12-28

### 八仓统一发版（人脉）：移动端 390px 走查修复 + lv_contacts 只读 MCP + C3 i18n 裸中文清零 + 共享底座加固

> 承接 `v2026.12.48`。本版为 v2026.12.51 八仓统一发版之人脉仓：修复移动端详情/速记排版与安全区、主动搜索聚焦、全屏移动弹窗 4px 横向溢出与首页更多工具 44px 热区重叠；新增只读内核 MCP `lv_contacts` 并完成 B1 审计收口；C3 三模块 548 处裸中文迁至 i18n；同步共享 `lv-kernel-mcp.ts` union `schema.type` 校验修复与 `lv-ui.ts` timer 类型加固。不改用户原始 Markdown、数据模型与预算 JSON。

- **移动端走查修复**：详情顶栏与「记一笔」两行自适应、安全区单一归属、Hero 动作自适应与主动搜索聚焦恢复；`.b3-dialog__container.lvct-mobile-dialog` 隐藏宿主桌面弹窗 `resize__*` 缩放把手并 `overflow-x: hidden`，消除全部 8 个移动页面 4px 横向溢出；首页更多工具面板 `gap: 10px`、`max-height: min(65dvh, 420px)`、关闭态面板不参与布局/命中，移动工具区 `flex-wrap: wrap !important`，消除相邻 44px 热区 `165.8×4.0` 重叠。
- **lv_contacts 只读内核 MCP**：新增只读联系人内核 MCP 能力，基于共享 `lv-kernel-mcp.ts` 统一协议/schema/错误信封；按 B1 审计完成 6 HIGH + 8 MINOR 收口；隔离 SiYuan 3.9.1 `/mcp` E2E 通过。
- **C3 i18n 裸中文清零**：`PersonDetail`、`Settings`、`People` 三模块 548 处裸中文迁移至中英词条（新增 452 个 `c3_*` 键），修复 17 处嵌套中文值与 8 处英文间距；静态扫描三模块裸中文 224/222/102 → 0/0/0，中英词条对齐。
- **共享底座加固**：同步共享 `lv-kernel-mcp.ts` union `schema.type` 校验修复与 `lv-ui.ts` `timer: number | undefined` 类型加固，`.lv-kit.lock.json` 锁定一致。
- **验证口径**：`pnpm build`、`pnpm check`、`pnpm check:bundle`、`pnpm test`（含生态可靠性 81/81）、`pnpm check:release`、`pnpm test:ui` / `test:ui:mobile`、`bazaar-check`（`BAZAAR_GATE_OK`）与隔离 SiYuan 3.9.1 走查（8 页 × 桌面/移动 × 深浅主题）结果见 `docs/CURRENT-STATUS.md`；发布资产以 `v2026.12.51` tag CI Release 实际资产为准。
- **本地构建（2026-12-28）**：`package.zip` 2859276 B / SHA-256 `912ef46be98df3f3ead4a8cec2821f1f439f4d097d00a1205c64629fb7989e6c`（本地快照留档；本地两阶段回填时为 `<hex>  package.zip`；Release 实际资产见下行并已回写 `package.zip.sha256`）；`dist/index.js` 2151610 B（gzip 656184 B）、`dist/index.css` 594160 B、`dist/kernel.js` 57300 B、`dist/plugin.json` 2272 B（version 2026.12.51）；`check:bundle` PASS（656184 ≤ 721162，余 64978 B）；`pnpm check` 0 errors / 0 warnings，全量 `pnpm test` 1996/1996 + 生态可靠性 81/81，`check:release` PASS，`pnpm test:ui` / `test:ui:mobile` 各 531/531；`BAZAAR_PREFLIGHT_OK`、`BAZAAR_GATE_OK`。
- **发布资产**：v2026.12.51 Release（2026-12-28，release id 500171996，published 2026-12-28T00:35:24Z）：`package.zip` 2,859,275 B / SHA-256 `408645c3ec895277a241c538044ee2cdde10eafcc05467c55b32ed2077f271a9`（`package.zip.sha256` 资产 78 B / asset SHA-256 `d39467b92be812327377abc972ea1cfb69f3d626b92edc6a35337f99d9d04a2c`，已按 Release 实际资产回写）；本地 Windows 快照 2,859,276 B / SHA-256 `912ef46be98df3f3ead4a8cec2821f1f439f4d097d00a1205c64629fb7989e6c`（差 1 B、平台构建差异，以 Release 为准）。

## v2026.12.48 - 2026-12-27

### 第 0 档收尾小包：共享底座瘦身/实时 getDoc/内核 MCP（人脉）

> 承接 `v2026.12.47`。本版为第 0 档收尾小包统一版本（人脉仓）：同步 lv-kit 2026.12.48 共享底座（`lv-notice-kit.ts` 无损瘦身至 185,051 B、动态 `getDoc()`、`lv-kernel-mcp.ts` 内核 MCP capability 封装；兼容 8 仓 TS5/TS7）；不改用户原始 Markdown、数据模型与预算 JSON，无功能/交互改动。

- **共享底座同步**：同步 lv-kit 2026.12.48（`lv-notice-kit.ts` 瘦身 + 动态 `getDoc()` 根治陈旧 `document` 引用；新增 `lv-kernel-mcp.ts` 内核 MCP capability 统一封装并兼容 8 仓 TS5/TS7）；同步后 `.lv-kit.lock.json` generated=30。
- **版本与文档**：`package.json` / `plugin.json` / `src/domain/app-version.ts` / `src/domain/model.ts` 版本常量 / README 版本与下载链接行 / `docs/CURRENT-STATUS.md` / `tests/v3-wave1-contacts.test.ts` 版本字面量同步为 `2026.12.48`。
- **验证口径**：`pnpm check`、全量 `pnpm test`（含生态可靠性 81/81）、`pnpm build`、`check:bundle`、`check:release` 结果见 `docs/CURRENT-STATUS.md`。
- **本地构建（2026-12-27）**：`package.zip` 2,769,483 B / SHA-256 `ef3a063622ae833da601a6bcd4b111da587cc9857c8fa402a975c7f0941abe6a`（本地快照留档）；`dist/index.js` 2,130,651 B（gzip 651,067 B）、`dist/index.css` 590,178 B、`dist/plugin.json` 2211 B（version 2026.12.48）；`check:bundle` PASS（651,067 ≤ 721,162，ratchet 707,022 +2% 余 70,095 B；700,000 warn 线仅告警）；`pnpm check` 0 errors / 0 warnings，`check:release` PASS；仅作本地记录，发行校验以 tag 后 CI Release 实际资产为准。
- **发布资产**：v2026.12.48 Release（2026-12-27，release id 499219569，published 2026-12-27T05:40:44Z）：`package.zip` 2,769,484 B / SHA-256 `5fe66eea4266e968ebc0b637fc147fc96f1bef68e131510776196501ce84c237`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2,769,483 B / SHA-256 `ef3a063622ae833da601a6bcd4b111da587cc9857c8fa402a975c7f0941abe6a`（差 1 B、平台构建差异，以 Release 为准）。

## v2026.12.47 - 2026-12-26

### 第五波界面现代化（E1+E2+E3）与独立终审 5 项边角收口（人脉）

> 承接 `v2026.12.46`。本版合入 `feat/c182-we-integrated`（`6e353ff6`，含 E1 `93a386f2`、E2 `89e2dddd`、E3 `4e7e13ca` 与终审 5 项收口）；不改用户原始 Markdown、数据模型、预算 JSON 与共享 kit 版本；`src/libs/lv-focus-trap.ts` 还原 kit 精确投影并保持 `.lv-kit.lock.json` 锁定一致，`isImeComposingEvent` 迁至 `src/libs/ime.ts`；README 仅同步版本与下载链接行。

- **E1 首页/纪念日/会前速查**：首页行动卡身份副标题合并 muted 纯文字、仅首因保留带底色标签；窄主栏自动收起右栏速记到顶部「快速记一笔」，下次跟进改浅底轻量芯片且仅首因换底色；纪念日大盘折叠为单行同步条 + 单行 4 KPI，首屏露多条卡片，展开同步设置 3 行；会前速查桌面 3 列逐行等高卡，操作收进 `⋯` 菜单，红线忌口左细线（整卡不重红框），谈资用 Pin 线性图标并保留用户文本，破冰卡浮层绝对定位卡内不拉歪邻卡；移动速记撤销条贴底 64px 导航栏上方。
- **E2 联系人/图谱首屏压层**：联系人桌面 5 层工具条压成 2 层，筛选抽屉折叠 A-Z 索引与标签云；已保存视图快捷芯片原位 `×` 退出且不叠重复条件行；移动端保留快捷芯片行与筛选抽屉；图谱桌面导出收为「导出 ▾」三合一菜单（当前快照/SVG/PNG）并支持键盘、Esc 归还焦点；390px 默认折叠「范围、分组与图例」与「我怎么认识」路径查询，首屏露画布，移动导出菜单不裁切。
- **E3 人物详情/占位/图标/组织懒加载**：PersonDetail 完整档案锚点与区块标题去双套编号、统一简洁中文名，纪念日分类改 `.label` 修复 `[object Object]`；新建联系人职业占位改通用日常示例并同步 zh/en；纪念日分类/今天与会前谈资固定 emoji 改 lucide 线性图标；组织页恢复直达（`historyEntry()` / `preferences.defaultView` 为 `orgs`）与导航 tab 激活按需懒加载，`OrgsView.refresh()` 统一触发名册读取。
- **独立终审 5 项边角**：窄主栏隐藏右栏速记改为 CSS `hidden` 保留 Composer 实例与草稿；组织直达补齐 `orgsActive` 预读并同步文档导航回归；会前速查破冰浮层与 `⋯` 菜单 Esc 逐级收起并 `stopPropagation`（不关大盘）、焦点移入收起按钮/关闭归还 `⋯`、展开态去除 hover `translateY(-1px)`；`QuickRecordDialog` 与 `MobileQuickRecordModal` 取消/保存底栏 sticky 实底 + 细顶边；移动工作台通知保留手动 `×` 关闭钮。
- **回归测试与真核**：新增 `tests/c182-we1-declutter.test.ts`、`tests/c182-we2-firstfold.test.ts`、`tests/c182-we3-polish.test.ts`、`tests/c182-we4-final-minor.test.ts` 等定向契约；统一隔离真核 42 张实拍 PASS、0 `pageerror` / 0 HTTP≥400 / 0 unhandled / 0 `protyle-wysiwyg` 与 `data-node-id` 污染；`pnpm check` 0 errors / 0 warnings，全量 `pnpm test` 1973/1973 + 生态可靠性 81/81，`pnpm test:ui` / `pnpm test:ui:mobile` 各 531/531；只读 i18n 止增扫描 current 1,181 / baseline 1,226 零新增。
- **本地构建（2026-12-26）**：`package.zip` 2,769,345 B / SHA-256 `247e0043dcd07f2a63be632400a714f5cf4473cd11bea1611ee1563e9ab8cf1a`（本地快照留档）；`dist/index.js` 2,133,448 B（gzip 651,016 B）、`dist/index.css` 590,178 B、`dist/plugin.json` 2211 B；`check:bundle` PASS（651,016 ≤ 721,162，ratchet 707,022 +2% 余 70,146 B；700,000 warn 线仅告警）；`pnpm check` 0 errors / 0 warnings，全量 `pnpm test` 1973/1973 + 生态 81/81，`check:release` PASS，`pnpm test:ui` / `pnpm test:ui:mobile` 各 531/531；`bazaar-release-preflight` `BAZAAR_PREFLIGHT_OK`、`release.py bazaar-check` `BAZAAR_GATE_OK`。
- **发布资产**：v2026.12.47 Release（2026-12-26，release id 498095958，published 2026-12-26T05:57:41Z）：`package.zip` 2,769,346 B / SHA-256 `1269e2d249317b6f019b0bba54c6e1dd8252793ca3f806ac11720d493a10da52`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2,769,345 B / SHA-256 `247e0043dcd07f2a63be632400a714f5cf4473cd11bea1611ee1563e9ab8cf1a`（差 1 B、平台构建差异，以 Release 为准）。

## v2026.12.46 - 2026-12-26

### 第四波体验闭环与架构瘦身 · D1 高频体验、D2 离线地图/分包/数据主权与真核终审修复（人脉）

> 承接 `v2026.12.45`。本版合入 `feat/c182-wd-integrated`（`ceb2b574`，含 D1 高频体验闭环、D2 架构瘦身与 MCP 无头阻断、真核走查修复、4 处目视/交互修复与终审 3 P1 + 3 P2 收口）；不改用户原始 Markdown、数据模型与共享 kit；README 仅同步版本与下载链接行。

- **D1 高频体验闭环**：统一速记 Composer 接通桌面右栏/移动端/人物详情/弹窗四入口，支持下次跟进芯片（预设/自定义日期/标题）、独立失败重试与移动端撤销；PreMeeting/CoolingRadar 复用破冰卡并生成会前简报文档；设置「整理与去重」直达 PeopleView 重复候选/TidyDrawer；图谱寻路依据/复制引荐草稿/1–2 跳邻域聚焦/时间轴日期来源与优先级；亲属生日只读投影（仅完整 MM-DD，不写源纪念日表）；新增联系人单一「单位与组织经历」区块；人物详情要点就地编辑与项目关联文档打开；已保存视图快捷芯片、批量设置交往节奏与查重忽略列表；对应 zh/en i18n 键补齐。
- **D2 架构瘦身与 MCP 无头**：离线地图抽独立分包 `chunks/offline-map.js`（gzip 93,972 B，较瘦身前 -36%）与 `offline-map.css`；22 个低频弹窗/抽屉迁入 `chunks/contacts-lowfreq.*`，主样式 `index.css` 584,711 B / gzip 76,090 B（-14% gz）；`doc-section` 去除 `lv-notice-kit` 静态依赖并抽 `doc-section-seam`、资产基址抽零 DOM `lv-asset-base`；`client` 去除顶层 `siyuan` 静态导入并支持可注入 HTTP/SDK 传输，无头 import 回归通过；数据主权归集扩至 20 项受控区并对齐空数据/渠道早退体检契约。
- **真核修复与目视/终审收口**：
  - 隔离真核修复多纪念日行动卡同键崩溃（`DashboardView` reason 键补 `dueDate`/`label`/`anniversaryId`）与移动端速记撤销通知被工作台 Dialog 遮挡（`html.lvct-mobile-workbench-open` 抬升 `#lv-notice-host` 层级）。
  - 目视审查修复 4 处 + 地图复拍确认：`RelationGraph` 桌面工具栏改 flex 横向换行、路径依据去重同义标签、时间轴回放条横向展开不竖挤；`PersonDetail` 390px 锚点胶囊横向可滚动且 ≥44px 热区不重叠裁切；`PeopleView` 移除筛选抽屉重复已保存视图条仅留快捷条；`AnniversariesHubDialog` 分类标签改 `.label` 修复 `[object Object]`、`<select>` 与胶囊 32px 对齐并允许卡片标签换行；桌面离线地图浅/深色复拍确认为旧脚本选择器/时序问题非产品缺陷并改精确视图切换断言。
  - 独立终审 3 P1 + 3 P2：`QuickRecordDialog` 部分成功重试回传真实 `followUpRecorded`/`factRecorded` 并统一紧凑/完整模式重试文案，杜绝重复建跟进；`ActionReason` 新增 `anniversaryId` 并拼入行动卡 UI 键，解决同称谓同日双亲属/同名同日纪念日键冲突；`SQLQueryCoalescer` 改为每 waiter 独立 Promise 与内部批次 `AbortController`，单方 abort 只拒绝自己、仅整批共享 waiter 全部取消才中止底层 SQL；数据主权体检排除非 open/已记录/缺失跟进假阳性并按 `escapeMarkdown` 比对亲属 note；`doc-section-seam` 本地锁队列保存并比较同一 Promise 引用避免 Map 泄漏；`org-service` 合并 `finally` 刷新失败保留任意前置主异常并仍广播事件。
  - 回归测试：新增/扩充 `tests/c182-wd12-final-fixes.test.ts`、`tests/c182-final-review-fixes.test.ts` 等，单测 1954/1954 + 生态可靠性 81/81；桌面/移动 UI 回归各 531/531；只读 i18n 止增扫描 current 1,183 / baseline 1,226 零新增。
- **本地构建（2026-12-26）**：`package.zip` 2762904 B / SHA-256 `1be83ddc05441ec7657dcc28f3f9b725872a1eb0fb54a6559f87adc33eb02f45`（本地快照留档）；`dist/index.js` 2130622 B（gzip 650271 B）、`dist/index.css` 584711 B（gzip 76090 B）、`dist/plugin.json` 2211 B；`check:bundle` PASS（650271 ≤ 721162，ratchet 707022 +2% 余 70891 B；700000 warn 线仅告警）；`pnpm check` 0 errors / 0 warnings，全量 `pnpm test` 1954/1954 + 生态 81/81，`check:release` PASS，`pnpm test:ui` / `pnpm test:ui:mobile` 各 531/531；`bazaar-release-preflight` `BAZAAR_PREFLIGHT_OK`、`release.py bazaar-check` `BAZAAR_GATE_OK`。
- **发布资产**：v2026.12.46 Release（2026-12-26，release id 497880750，published 2026-12-26T00:42:16Z）：`package.zip` 2,762,904 B / SHA-256 `2af82ae0478779294cf094d896faea689fcca697ccd504952e86ee8e84b65ee9`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2,762,904 B / SHA-256 `1be83ddc05441ec7657dcc28f3f9b725872a1eb0fb54a6559f87adc33eb02f45`（同大小、哈希不同，以 Release 为准）。

## v2026.12.45 - 2026-12-25

### 极小热修 · 5 个线上缺陷修复与关闭守卫注释收口（人脉）

> 承接 `v2026.12.44`。本版为小驴人脉极小热修：合入 `fix/c182-ci-ui-regression`（`48750d98`，parent `adcb86e3`）的 10 个文件改动，修复 12.44 线上 5 个真实缺陷并补齐两处关闭守卫 `layer-ok:` 注释（不降 1360/1361 层级）；不改用户原始 Markdown、数据模型、预算 JSON 与共享 kit；README 仅同步版本与下载链接行。

- **新增同名联系人/断点提示报错**：`AddPersonDialog.svelte:738,766` 在 `<p>` 内嵌 `<details>` 属非法 HTML，浏览器拆出 `<details>` 后 Svelte `get_first_child` 抛 `TypeError: Illegal invocation`；改为 `<div>` 容器，恢复同名候选预览与断点提示渲染。
- **采集弹窗同名候选缺稳定 ID**：`CaptureDialog.svelte:614,712` 同名候选/人物目标缺 `docId`/`itemId`，与“请按文档 ID 手动勾选”提示矛盾；恢复重复姓名行的稳定 ID 及目标 option 的 `name · group · docId · itemId`。
- **详情页速记按钮文案/保存不一致**：`PersonDetail.svelte:6138` 互动页统一速记提交按钮误用 `dashRecord`（“记录”）；改回既有 `wb2_quickRecordAction`（“记一笔”），修复详情加载失败后“去记一笔”无法保存。
- **移动端相关人浮层越出视口**：`src/libs/popover.ts:138` `preferBelow` 在锚点贴近/越过视口底边或面板异步增高时未最终钳制 top；补最终 `top = clamp(8, innerHeight - 8 - rect.height)` 钳制。
- **390px 组织成员操作行横向溢出**：`src/index.scss:9688` 组织成员卡片操作行被 `flex-wrap: nowrap` 强制不换行、按钮可收缩，新增「晋升/调岗」后文字溢出；改为可换行、`max-width:100%; min-width:0` 且按钮 `flex-shrink:0`。
- **关闭守卫层级注释收口**：`src/components/close-guard.ts:354`（`z-index:1361`）与 `src/index.scss:6490`（`--lvct-z-guard:1360`）补规范行内 `layer-ok: 关闭守卫需高于确认框(1350)防遮蔽锁死` 注释，不降层级；根仓 `check-layers` 无需豁免即可通过。
- **回归测试**：隔离 UI 回归桌面 `test:ui` 531/531、移动 `test:ui:mobile` 531/531 全绿（含旧断言/夹具漂移同步，不弱化断言）；`pnpm check` 0 errors / 0 warnings、`pnpm build`、`pnpm run check:bundle`、`node scripts/check-release.mjs`、`pnpm test`（单测 1928/1928 + 生态可靠性 81/81）、`bazaar-release-preflight` `BAZAAR_PREFLIGHT_OK`、`release.py bazaar-check` `BAZAAR_GATE_OK` 均通过。
- **本地构建（2026-12-25）**：`package.zip` 2723522 B / SHA-256 `d43568ee0e8b889780fbd1398eb110214e7c19c830430ae59cbeb6ae141aa88a`（本地快照留档）；`dist/index.js` 2085950 B（gzip 635540 B）、`dist/index.css` 688070 B、`dist/plugin.json` 2211 B；`check:bundle` PASS（635540 ≤ 721162，ratchet 707022 +2% 余 85622 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.45 Release（2026-12-25，release id 497428649，published 2026-12-25T14:58:42Z）：`package.zip` 2723523 B / SHA-256 `3b8efc3700e507085a593ad08ce7a07209321228915a79a59cadcd4a316c7097`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2723522 B / SHA-256 `d43568ee0e8b889780fbd1398eb110214e7c19c830430ae59cbeb6ae141aa88a`（差 1 B、哈希不同，以 Release 为准）。

## v2026.12.44 - 2026-12-25

### 三波体验深化 · 数据安全、图谱/组织闭环与隔离真核 11 项收口（人脉）

> 承接 `v2026.12.43`。本版完成小驴人脉三波体验深化（A 数据止血/高危交互/主包瘦身、B 图谱闭环/统一速记/独立纪念日、C 数据健康维护中心/组织升级/合并批量历史），并修复隔离真核全量走查发现的 11 项阻断与视觉缺陷；不改用户原始 Markdown、数据模型与共享 kit。

- **第一波（A）· 数据止血与交互**：合并计划农历校验透传所选方并校验闰月；关系边元数据、迁移包与跨机快照 fail-closed；回收站合并/撤回与稳定 `externalRef`；关闭守卫层级与无保存出口默认聚焦取消；弹窗/浮层 focus trap 与移动端 44px 触控；首页统计口径、纪念日独立通道、逾期跟进真实 +7 天；人物详情 7 个子模块读取失败可读错误与重试、6 处永久删除确认、Tab 3 通讯号码隐私盾；统一速记 Composer 防模板覆盖与空备注拦截。
- **主包瘦身**：22 个低频弹窗/抽屉迁入 `contacts-lowfreq` 懒分包，主包 `dist/index.js` 较 v2026.12.43 减少约 81.3 KB，并通过 `check:bundle` 棘轮。
- **第二波（B）· 图谱与日常闭环**：图谱时间轴跳过引荐人度数、共同活动按 `occasionKey` 计数、桥梁算法 `degree>=2` 完整列表与边开关、寻路栏启用共同组织时动态说明、图谱 Markdown 导出透传关系元数据、雷达唯一 gradientId；独立纪念日提醒按 `anniversaryId` 暂缓/恢复且与生日隔离；合并向导结构化未完成回执、重置默认、农历自定义生日与回收站去向；详情头部上一位/下一位常驻、引荐人 PersonPicker、Tab3 守卫集中；统一速记 Composer 四入口复用与 44px 触控；主流程 i18n 中英同步。
- **第三波（C）· 数据健康与组织升级**：设置新增数据维护中心三卡与 26 项迁移存储体检（`relation-edge-meta.json` 损坏不伪装为空）；vCard 往返补齐组织/部门/微信等多渠道并修正摘要导出；SQL 合并与 HTTP+Token 传输层可注入且默认零行为变化、互动重建读取失败上抛；组织页待升级常用单位聚合与人数去重；组织管理批量逐条汇总并在 finally 刷新、晋升/调岗保留旧职务历史、合并重复组织迁成员并归档副组织；亲属树谱中性称谓/编辑/查重/反向提示；人情往来大账本搜索与保存；热力图触屏反馈与线性图标。
- **隔离真核走查 11 项修复（F1–F11）**：F1/F2 IAL-only 行按 Lute 落盘语义归一与受控区块哈希基线保护；F3 详情首屏加载移至 `$state` 声明之后消除 TDZ；F4「保存」文案与专用键双语对齐；F6 轻量单位升级清空后以 IAL 为权威事实源；F7 批量添加汇总外移常驻可见；F8 26 项体检按正常浅绿、未建立中性灰、待核对浅琥珀、异常红分级，暂缓提醒补联系人姓名并去除文档 ID 尾号；F9 设置行允许换行且按钮不裁切；F10 390×844 首页标题独占一行、工具条换行不叠压、行动芯片不挤成单字；F11 390×844 详情操作行四列等宽并保留右侧安全边距。
- **回归测试**：新增/扩充 `tests/c182-*.test.ts`（三波深化、终审修复、隔离走查修复）与移动密度契约，覆盖数据迁移、回收站、关系边、图谱、组织、vCard、体检与 F1–F11。
- **验证与构建**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、只读 i18n 止增扫描结果见 `docs/CURRENT-STATUS.md`；本地构建实测值在 build commit 回填。
- **本地构建（2026-12-25）**：`package.zip` 2723480 B / SHA-256 `04a05758e5ec94831655b357176e86040b9bcb19a6aa874c5e5d5b01803c69f5`（本地快照留档）；`dist/index.js` 2085881 B（gzip 635532 B）、`dist/index.css` 688045 B、`dist/plugin.json` 2211 B；`check:bundle` PASS（635532 ≤ 721162，ratchet 707022 +2% 余 85630 B；较 v2026.12.43 主包 gzip 减少 81310 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.44 Release（2026-12-25，release id 497330669，published 2026-12-25T13:02:51Z）：`package.zip` 2723475 B / SHA-256 `d11ade1e312274f0d26afd2e4f1bf34dd47de9dc7bc66bc3d86fe3d37b174eb8`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2723480 B / SHA-256 `04a05758e5ec94831655b357176e86040b9bcb19a6aa874c5e5d5b01803c69f5`（差 5 B、哈希不同，以 Release 为准）。

## v2026.12.43 - 2026-12-25

### 第一波核心流程打磨 · 关系边旁路元数据、可编辑关系边与寻路栏（人脉）

> 承接 `v2026.12.42`。本版为 2026.12.43 第一波核心流程打磨之人脉仓：关系图谱新增可编辑关系边（关系类型/亲近程度/引荐人/备注，旁路 JSON 存储不改 AV 结构）与顶部寻路栏（1/2/3 跳、关系筹码、证据跳转），重复合并防丢并补齐关系边旁路元数据；不改用户原始 Markdown、数据模型、预算 JSON 与共享 kit。

- **可编辑关系边**：新增 `src/domain/relation-meta.ts` 与 `src/services/relation-meta.ts`，按无序 docId 键存储关系类型/亲近程度/引荐人/备注（白名单 + 长度上限 + 坏数据归一化 + 二次确认解除关系），只写旁路 JSON `relation-edge-meta.json`，不改 AV 结构与人物文档。
- **寻路栏与图谱 UI**：`RelationGraph.svelte` 增加「我怎么认识」寻路栏（正式关系/引荐/共同组织/同场活动筹码、1/2/3 跳、证据查看），接通图谱路径查询参数与关系边弹窗，移动/深浅主题与 44px 触控达标。
- **合并防丢**：`src/services/duplicate-merge.ts` 合并重复联系人时保留关系边旁路元数据与图谱关系，避免合并后关系丢失。
- **回归测试**：新增 `tests/w1-1243-contacts-ui.test.ts` 与 `tests/contact-write-services.test.ts` / `tests/graph.test.ts` 覆盖关系边元数据纯函数、旁路 JSON 存储、寻路栏接线与合并保留。
- **验证与构建**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`；本地构建实测值在 build commit 回填。
- **本地构建（2026-12-25）**：`package.zip` 2645253 B / SHA-256 `af7d32a3ccec9a57d171ad69be7f5b0673f044a573bd031faee216c94b1d197a`（本地快照留档）；`dist/index.js` 2347747 B（gzip 716842 B）、`dist/index.css` 728281 B、`dist/plugin.json` 2211 B；`check:bundle` WARN（716842 ≤ 721162，ratchet 707022 +2% 余 4320 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.43 Release（2026-12-25，tag CI Linux，release id 496885072，published 2026-12-25T03:24:42Z）：`package.zip` 2645251 B / SHA-256 `23baf8d5b386e0e870aeb19c45d32acc9cc4931b8f50151ec86b17d1cc2cedcf`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2645253 B / SHA-256 `af7d32a3ccec9a57d171ad69be7f5b0673f044a573bd031faee216c94b1d197a`（差 2 B、哈希不同，以 Release 为准）。

## v2026.12.42 - 2026-12-25

### 维护补丁 · 8 仓统一维护性版本同步，无功能改动（修正发版后 CI 门禁兼容）

> 承接 `v2026.12.41`。本版为 2026.12.42 八仓统一维护补丁之人脉仓维护性版本：无功能、交互、样式、数据模型与预算改动，仅同步版本号与发布文档基线；整体补丁用于修正发版后 CI 门禁兼容（本仓无源码改动）；不改用户原始 Markdown、数据模型、预算 JSON 与共享 kit。

- **版本同步**：`package.json` / `plugin.json` 与 `src/domain/app-version.ts`、`src/domain/model.ts` 版本常量升至 `2026.12.42`。
- **文档基线**：README、README.en-US、CHANGELOG 与 `docs/CURRENT-STATUS.md` 同步 2026.12.42 口径。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值在 build commit 回填）。

- **本地构建（2026-12-25）**：`package.zip` 2633561 B / SHA-256 `0d26f6e9bd70411b8eb5446169b0cfe8b8e6afe4ed0232ab0cd63fad4ead5067`（本地快照留档）；`dist/index.js` 2345060 B（gzip 715958 B）、`dist/index.css` 728281 B、`dist/plugin.json` 2211 B；`check:bundle` WARN（715958 ≤ 721162，ratchet 707022 +2% 余 5204 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.42 Release（2026-12-25，tag CI Linux，release id 496754551，published 2026-12-25T00:20:13Z）：`package.zip` 2633562 B / SHA-256 `eaa6485f447441326df6a5e09e28a46c996a1b8de1c514be2d6ac8b8dd44276b`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2633561 B / SHA-256 `0d26f6e9bd70411b8eb5446169b0cfe8b8e6afe4ed0232ab0cd63fad4ead5067`（差 1 B、哈希不同，以 Release 为准）。

## v2026.12.41 - 2026-12-25

### 维护性同步 · 随 2026.12.41 八仓统一发版，无功能改动

> 承接 `v2026.12.40`。本版为 2026.12.41 八仓统一发版之人脉仓维护性版本：无功能、交互、样式、数据模型与预算改动，仅同步版本号与发布文档基线；不改用户原始 Markdown、数据模型、预算 JSON 与共享 kit。

- **版本同步**：`package.json` / `plugin.json` 与 `src/domain/app-version.ts`、`src/domain/model.ts` 版本常量升至 `2026.12.41`。
- **文档基线**：README、README.en-US、CHANGELOG 与 `docs/CURRENT-STATUS.md` 同步 2026.12.41 口径。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值在 build commit 回填）。
- **本地构建（2026-12-25）**：`package.zip` 2633402 B / SHA-256 `ba127f37241760e6691cc4125bc869f9a51c6d777c2a8b602ac2152024ff68bd`（本地快照留档）；`dist/index.js` 2345060 B（gzip 715957 B）、`dist/index.css` 728281 B、`dist/plugin.json` 2211 B；`check:bundle` WARN（715957 ≤ 721162，ratchet 707022 +2% 余 5207 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.41 Release（2026-12-25，tag CI Linux，release id 496458343，published 2026-12-24T18:11:08Z）：`package.zip` 2633402 B / SHA-256 `f9c62ac0a2f146af689307a4761b649aa22fda57e39c3cf0b66a8a71aa06d0b6`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2633402 B / SHA-256 `ba127f37241760e6691cc4125bc869f9a51c6d777c2a8b602ac2152024ff68bd`（平台构建差异，大小相同、哈希不同，以 Release 为准）。

## v2026.12.40 - 2026-12-24

### 城市助手与年度热力图体验修复、紧凑模式与移动端可用性收口

> 承接 `v2026.12.39`。本版聚焦城市助手搜索与联系人卡片可达性、年度热力图流体布局与 ARIA 网格键盘导航、紧凑模式可读性以及移动端通讯条目表单/i18n 主链路修复，不涉及共享底座代码变更；不改用户原始 Markdown、数据模型，不改预算数值（`bundle-budget.json` 未改）。

- **城市助手（地区探索）**：搜索框为左侧图标预留 34px 内边距并撑满宽度；选中态虚线主体 chip 改用主按钮前景色保证对比度；行程类型改用 lucide 图标（替代 emoji）并带 `aria-pressed` 与可访问标签，复制行程备忘标题去掉 emoji；联系人卡片在可打开详情时改为真实 `<button>`（含 `aria-label` 与 `:focus-visible` 焦点环），无跳转时保持静态卡不再有虚假 hover 暗示；窄屏标题/动作区换行自适应（P1-c/P1-d）。
- **年度人脉交往热力图**：桌面按面板宽度流式铺满、窄屏保留横向滚动保底；重构为合法网格语义（`role="grid"` + 7 行 `role="row"` + `role="gridcell"` 与 `aria-rowcount`/`aria-colcount`/`aria-rowindex`/`aria-colindex`），整表单一 Tab 停靠点，支持方向键按周/星期移动及 Home/End（Ctrl+Home/End 到全表首尾），空日/未来日读屏文案明确，补 `:focus-visible` 样式（P1-b）。
- **紧凑模式与密度切换**：紧凑卡片压过通用卡片最小高度/内边距（48px / 6px×10px），名称、单位与电话按比例截断避免重叠；密度切换选中态强化为 accent 色调并补 `aria-pressed`。
- **移动端通讯条目表单**：≤560px 两行网格（标签 + 设为主条目一行、内容独立一行），编辑态两行布局；输入补 `aria-label`，粗指针/窄屏 44px 触控热区（P1-a）。
- **i18n 主链路**：Workbench 向 DashboardView 透传 `i18n`，SettingsView/DashboardView/ReviewReportDialog/RelationGraph 等状态提示统一透传，修复英文界面空文案/回退中文回归；为 `loadPersonNote` 缺失场景补安全降级。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm test:ui`/`test:ui:mobile`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值在 build commit 回填）。
- **本地构建（2026-12-24）**：`package.zip` 2634406 B / SHA-256 `68d17ba864d79df60f0d69593e692a11071f5c85c5505820ced6ab6ebadaba62`（本地快照留档）；`dist/index.js` 2345060 B（gzip 715955 B）、`dist/index.css` 728281 B、`dist/plugin.json` 2211 B；`check:bundle` WARN（715955 ≤ 721162，ratchet 707022 +2% 余 5207 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.40 Release（2026-12-24，tag CI Linux，release id 496086038）：`package.zip` 2634406 B / SHA-256 `d017d83b0a9522e47dcfd0e385a06e9a7b84cfeb4171b429b2538b7052c20bf8`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2634406 B / SHA-256 `68d17ba864d79df60f0d69593e692a11071f5c85c5505820ced6ab6ebadaba62`（平台构建差异，大小相同、哈希不同，以 Release 为准）。

## v2026.12.39 - 2026-12-24

### 快速记一笔防丢稿、首页口径统一与英文主流程扩容

> 承接 `v2026.12.38`。本版聚焦联系人快速记录、首页空态与统计口径以及英文界面主流程体验修复，不涉及共享底座代码变更；不改用户原始 Markdown、数据模型，不改预算数值（`bundle-budget.json` 未改）。

- **快速记一笔防丢稿**：快速记一笔弹窗存在未保存草稿时，取消、Esc、外层 X 与遮罩关闭统一走关闭守卫并提示三选一（保存并关闭 / 放弃修改 / 继续编辑），保存中禁止关闭，空表单直接关闭（`QuickRecordDialog`/`MobileQuickRecordModal`，CT-UX-05）。
- **首页空名册与待联系/待问候口径**：首页 0 联系人显示空名册引导；待联系/待问候卡片标题、数字与点击列表使用同一数据源与口径，空态不再误显示计数（CT-UX-07/08）。
- **英文主流程扩展**：主流程文案、筛选、快捷记录与详情迁双语键，zh/en 同步（`public/i18n/zh-CN.json`/`en.json`，CT-UX-01）；长尾文案未宣称全部覆盖。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值已回填）。
- **本地构建（2026-12-24）**：`package.zip` 2631122 B / SHA-256 `32fa8f64d480297f39ec82d737c61341e83caf0e784826f025745d0cede7365c`（本地快照留档）；`dist/index.js` 2342153 B（gzip 715057 B）、`dist/index.css` 725373 B、`dist/plugin.json` 2211 B；`check:bundle` WARN（715057 ≤ 721162，ratchet 707022 +2% 余 6105 B；700000 warn 线仅告警）。
- **发布资产**：v2026.12.39 Release（2026-12-24，tag CI Linux，release id 495810066）：`package.zip` 2631122 B / SHA-256 `3afb3c6408faec8dd101d8afa3a47b39dba014f33359437059c1c3b2ad2466d1`（`package.zip.sha256` 已按 Release 实际资产回写）；本地 Windows 快照 2631122 B / SHA-256 `32fa8f64d480297f39ec82d737c61341e83caf0e784826f025745d0cede7365c`（平台构建差异，大小相同、哈希不同，以 Release 为准）。

## v2026.12.38 - 2026-12-24

### 紧凑卡键盘可达、新建/编辑初始焦点与 Enter 提交

> 承接 `v2026.12.37`。本版聚焦联系人新建/编辑与紧凑卡片的键盘可达性修复，不涉及共享底座代码变更；不改用户原始 Markdown、数据模型，不改预算数值（`bundle-budget.json` 未改）。

- **紧凑卡片详情按钮**：紧凑卡片姓名区改为可聚焦的详情按钮（`lvct-person-card__compact-open`）并补 `:focus-visible` 样式，键盘与读屏可直达详情（CT-UX-04）。
- **新建/编辑初始焦点与 Enter**：新建联系人打开后聚焦姓名（`#lvct-contact-name`），编辑联系人懒加载完成后聚焦电话（`#lvct-person-edit-phone`）；普通 Enter 提交并保护 IME/组合键/下拉，弹窗底部补充 Enter 提示（CT-UX-06）。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值已回填）。
- **本地构建（2026-12-24）**：`package.zip` 2631066 B / SHA-256 `0c0698da49b4df971c7cb017fc0623e51ea13f16b0accb5e54cfc23b9b2e30fe`（`package.zip.sha256` 已按本地构建回填）；`dist/index.js` 2350831 B（gzip 721131 B）、`dist/index.css` 725373 B；`check:bundle` PASS（721131 ≤ 721162，ratchet 707022 +2% 余 31 B；700000 warn 线仅告警）。

## v2026.12.37 - 2026-12-23

### 共享底座 AI 安全加固、legacy 清零与发布工作流收口

> 承接 `v2026.12.36`。本版同步小驴共享底座 AI 安全修复（P2-4/P2-5/P2-6/P2-7）、8 个 legacy 分包 TypeScript 重建清零（`legacyPatches: []`）、B-01 速记安全加固与共享 focus-trap 修复；8 仓 `release.yml` 切换组织 `reusable-plugin-release` 模板；不改用户原始 Markdown，不改数据模型，不改预算数值（`bundle-budget.json` 未改）。

- **AI 安全修复**：所有显式/共享 API Key 一律必须通过已授权 source 白名单（移除私有 Key 绕过）；模型原始响应不再进入错误文案，错误脱敏 Bearer/sk-/手机号/邮箱/身份证/URL query；AI 等待浮层每实例唯一 id、只清自身栈层，支持初始焦点/Tab 焦点陷阱/关闭恢复焦点。
- **WP-11 legacy 清零**：8 个 legacy 分包全部由 TypeScript 重建——`lv-kit-ai-hub`（含 P2-6/P2-7）、`lv-kit-compass-settings`、`lv-kit-compass-dock`、`lv-kit-compass` 主包（对齐 B-02 toast 只隐藏不代点 + 修复 C-08 51 处多余右括号恢复边框/背景/阴影）；`public/lv-kit-*.js` 与 `.lv-kit.lock.json` 同步，`legacyPatches: []`。
- **B-01 capture 安全修复与 focus-trap**：`lv-kit-capture` 的 title/data-doc-id 统一 HTML 转义，上传扩展名白名单清洗防路径穿越（57,406 B）；`mountPortalOverlay` 用 `parentNode` 判重避免重复挂载（ai-hub 91,504 B）。
- **发布工作流**：8 仓 `release.yml` 切换 `reusable-plugin-release` 模板并完成 dry-run 验证；Linux 预检 Node 24 对齐；不改预算 JSON/基线。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值已回填）。
- **本地构建（2026-12-23）**：`package.zip` 2630129 B / SHA-256 `f76195fbfead72b5f3f9af131d5ab623659ee00fde35ea8144307d6aa1425d12`（`package.zip.sha256` 已按本地构建回填）；`dist/index.js` 2350051 B（gzip 720840 B）、`dist/index.css` 725020 B；`check:bundle` PASS（720840 ≤ 721162，ratchet 707022 +2% 余 322 B；700000 warn 线仅告警）。

## v2026.12.36 - 2026-12-22

### 共享底座批次 0 安全热修与发布门禁收口

> 承接 `v2026.12.34`。本版同步共享底座批次 0 安全热修与发布门禁修复，覆盖 vault/对账/块助手/AI 隐私/通知静默留档；不改用户原始 Markdown，不改数据模型，不改预算数值（`bundle-budget.json` 未改）。

- **共享底座批次 0**：vault 兼容 2026↔2027 跨年联合备份，分片读错 fail-closed 且坏行隔离 quarantine，确认框 fail-closed；对账日志目录空壳清理去掉 300 篇截断、≤250 分批核验、删除前逐篇严格空壳复验、SQL 异常 fail-closed；块助手 3.9 加密本写入 fail-closed/只读保护/属性保留/排版回滚；罗盘确认/输入框 z-index fallback 1350、Enter 仅输入/确认提交。
- **AI 隐私与通知**：AI 官方 ID 精确白名单、缓存源隔离、secret 写入 fail-closed、Tier2 Key allowedHosts 绑定、URL/私网/重定向/路径穿越校验、公共池 expectedOrigin 实际外发绑定；思源官方/第三方 `#message` 右上角 snackbar 保留原样显示，小驴通知中心静默归档，error/升级未读保留；第三方提醒弹窗仅在回执可见时收拢。
- **发版门禁**：release-gate 按 files-schema hardBytes/棘轮校验小驴常用主包预算；根仓与全量 kit 回归随发版流程复跑。
- **验证口径**：`pnpm check`、全量 `pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release`、`audit:tokens` 结果见 `docs/CURRENT-STATUS.md`（本地构建实测值已回填）。

## v2026.12.34 - 2026-12-21

### 八仓统一发版：可访问性与动效收口（触控热区 · 入场动效/reduced-motion · 文本对比度 · i18n 清理）

> 承接 v2026.12.33.1。本版为八仓统一 CalVer `2026.12.34` 收口版，不改用户原始 Markdown、数据模型、预算 JSON 与共享 kit。

- **触控热区**：修复 3 处内联触控热区（设置页、亲属树等）至 44px 最低要求，删除死样式，并新增 `tests/topic158-contacts-inline-touch.test.ts` 静态门禁。
- **动效与 reduced-motion**：补齐划词浮层与移动 sheet 入场 keyframes（`tests/topic158-contacts-motion.test.ts`）；reduced-motion 控制层保留 opacity 淡入并移除重复 `.01ms` 覆盖，确保动画不残留且不误伤淡入提示（`tests/topic158-contacts-reduced-motion.test.ts`）。
- **文本对比度**：32 个组件/样式文件共 155 处普通文本用色由 `--lv-brand`/`--lvct-accent`/`--b3-theme-primary` 切换到 `--lvct-accent-text` 文本专用令牌，默认浅/深色文本对比度达 WCAG AA ≥4.5:1；主色/背景/边框/图形用途保留。
- **i18n 清理**：`PeopleView.svelte` 6 处、`PersonDetail.svelte` 3 处、`ui-coordinator.ts` 1 处（共 10 处）裸中文迁到既有/新增中英双语键（新增 `peopleFilterAll`/`peopleReload`，词典 2709=2709 key parity；notify 回退走 runtime `tx`）；裸中文计数回到根仓基线（PeopleView 129→123、PersonDetail 241→238、ui-coordinator 12→11）。为既定预算，PeopleView 原有 6 处重复 `batchBusyTip` 内联取词提升为单个 `$derived` 变量。
- **验证**：`pnpm check`、全量 `pnpm test`（单元 1830 + 生态 81）、`pnpm build`、`pnpm check:bundle`（既有棘轮内，未改预算 JSON）、`pnpm check:release`、`audit:tokens` 全绿；结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.33.1 - 2026-12-21

### 人脉单仓小版本：住址城市误判修复 + 住址城市自查与修正 + 职业／技能专长字段 + 新建表单方案 A

> 承接 v2026.12.33 的单仓小版本（仅 `siyuan-contacts`，其它 7 仓保持 `2026.12.33`）。不改用户原始 Markdown；不新增 AV 列、不新增自管 JSON（职业／技能存人物文档根属性 `custom-lv-occupations`，无需迁移）；未改预算 JSON、共享 kit 与生态测试计数。对应反馈：住址城市被小区名误判、缺少与单位解耦的职业／技能专长字段、新建表单称呼/关系/标签职责重叠。

- **住址城市误判修复**：`locations.resident`（RegionPicker 标准省市区或高德选点）为同城匹配、地区筛选、城市专题、地图落点与导出的唯一权威。自由文本地址仅按保守行政区划结构解析（显式 `XX市`、省全称+市、省简称+合法城市+区县、开头城市+合法区县；分隔符不是充分边界：「北京 小区」「上海 花园3号楼」「深圳 路88号」「南京 大厦」「杭州 湾小区」「北京 市场」「杭州湾新区」等均不再猜城市；「广州 天河区北京路8号」→广州、「河北省廊坊市三河市燕郊北京小区」→廊坊）；已选省/区但缺城市时保留已选省/区并返回城市未知，`rawText` 不改写省份或混入其它城市区县；冲突/无结构时保留 `rawText`、不填城市/省/区；不再从单位/组织名或普通标签猜城市；高德选点优先使用 `adcode`/`district`；删除旧 132 条重复城市子串表，导航手填无明确城市只存 `rawText`。
- **住址城市自查与修正**：设置页「数据与字段 → 住址城市自查与修正」（位于 `contacts-lowfreq` 低频分包）。只读扫描已存 `custom-lv-locations.resident`，把 `rawText` 重解析结果与已存城市编码/规范名不一致或未确定的记录列为候选（无 `rawText` 的标准选择器/高德直选不参与）；用户逐条/批量确认三种动作：采用新识别（仅 mismatch）/ 清空城市仅留地址与坐标 / 用 RegionPicker 重选。扫描阶段零写；写前对整段 `locations` 基线快照严格比对（扫描后改坐标、区县、省或任何字段变化一律 `stale` 零写），与 `savePersonLocations` 共用 `person-locations:<docId>` 锁；写回只替换动作涉及的 resident 省市区字段，写后回读核验，失败不自动重试。
- **职业／技能专长**：新增独立多值字段，存人物文档根属性 `custom-lv-occupations`（URL 编码 JSON `{schemaVersion:1, items:[{name, kind:"job"|"skill", level?, note?}]}`）。`level` 5 枚举：`main`=主、`side`=兼、`know`=会、`skilled`=熟练、`expert`=精通；≤20 条、name 1–30 字、note ≤120 字、同 `kind+name` 去重保序；per-doc Web Lock 写入并回读校验。外置词库 `public/lvct-occupations.json` 321 条（259 职业 + 62 技能专长、27 类）懒加载联想，顺序为本人最近/常用 → 名册已用词 → 词库（支持别名/类别/拼音首字母），可自由自填。支持搜索、更多筛选按职业／技能 any/all、保存视图、名册派生统计、CSV 模板/导出/导入（新增「职业/技能」列，vCard v1 不扩展）；人物详情展示职业／技能 badge 与编辑入口，编辑器在低频分包内，打开前从人物文档 IAL 新鲜读取，读取失败禁止以空态打开保存覆盖。
- **新建联系人表单方案 A**：常显「TA 是做什么的」组：职业／技能快捷多条（顿号/逗号分隔，支持「泥瓦工（主）、电工（会）」；未标级别默认职业）、单位／机构选填（与职业解耦，可留空）、部门/职位；「补充资料（可选）」按「怎么称呼 TA（其他叫法/别名）」「我和 TA 的关系」「其他（常住地、籍贯/老家、详细地址、人物备注）」语义分组；标签提示改为宏观分类（行业/兴趣/来源），详细地址仅作地址文本与导航，不猜/不覆盖常住地；中英文 i18n 键补齐。
- **已知边界与行为变更**：① 住址严格解析改变了旧版弱推断行为——不再从公司名、小区名、路名、大厦名或普通标签猜城市；旧版已写入 `locations.resident` 的误判数据不会自动迁移或覆盖，请在设置页「住址城市自查与修正」只读扫描后确认修正（也可手工改常住地）；无 `rawText` 的标准选择器/高德直选记录不参与自查。② 新建表单填写「与我的关系」前需先指定「我」的档案（初始化向导可同时建立本人档案或在设置中指定）。③ 职业词库为内置初始版，不自动合并同义词；新建页快捷输入默认职业类型，更细的类型/备注可在详情编辑器中调整。④ 这些版本变更不涉及小驴拾遗/鲸鱼批注等其它插件。
- **验证**：`pnpm run check`（tsc+svelte-check 0/0）、全量 `pnpm test`（单元 1,824 + 生态 81）全绿、`pnpm run build`、`CI=true pnpm run check:release` 通过、`pnpm run check:bundle` 在既有限额内（未改预算 JSON）；隔离真实思源 3.9.0 桌面 Electron 自动实机验收试点 PASS（26 项检查、16 张截图、无 console/page/网络/渲染崩溃，宿主与 golden/workspace-demo 完整性未变），结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.33 - 2026-12-20

### 八仓统一发版：移动端空间与密度规范 v1（人脉 · 首页与人物详情）

> 承接 v2026.12.32。本版为八仓统一 CalVer `2026.12.33`，不改用户原始 Markdown、数据模型与发布预算（未改任何预算 JSON，bundle gzip 仍在既有棘轮内）。本仓落地移动端空间与密度规范 v1 第一批（仅 ≤640px 手机分支；桌面 1440×900 保持原样）。

- **首页首屏更紧凑**：页头标题 + 搜索框 + 搜索键 + 新建 + 关闭收成单行（101 → 59px）；快捷 2×2 卡 gap 10→6（卡约 55→46px）；行动清单头部标题与工具同行（96 → 约 50px）；筛选胶囊单行横滚、隐藏滚动条并保留右缘渐隐（94 → 44px 行）；联系人行改为「主行单行 44 + 操作行视觉 34 / 热区 44」（130 → 86px）；首屏完整可见联系人数 1.6 → 4 条。
- **人物详情收紧**：Hero 205 → 约 170px；收藏键保留 44×44 本体并用纵向负外边距收起标题行（44 → 28px）；操作行四列等分不换行（「记一笔」保持 44 本体，其余视觉 36 + 纵向 4px 透明外扩到 44）；区块间距去双计、卡片内衬与行内按钮收紧，人物详情总高减少 130px 以上。
- **44px 真实热区**：移动端压缩控件统一 `::after` 透明外扩（`--lv-m-hit: 44px`，12 类选择器覆盖筛选胶囊、页头操作、快捷按钮/更多、分组头、视图切换、详情操作/标签/更多/链接、备注按钮、迷你胶囊与事实折叠等）；实测 53/53 命中点通过（读真实 `::after` computed 尺寸 + ±21.5px 探针）。
- **回归与边界**：深色 390×844、320×568、字体 130% 无横向溢出、无裁切；桌面 1440×900 逐字节零回归；覆盖块限定 `@media (max-width: 640px)` 并挂在既有根容器（`.lvct-tab-root / .lvct-dialog-root / .lvct-workbench / .lvct-sheet`）上，不写 `:root`、不新增 `:has(`；覆盖块字号全部 ≥12px。
- **差异项（已知取舍）**：移动端行内录入区隐藏「记录日期」的视觉文字标签（输入框保留 `aria-label="互动日期"`，旁有「今天 / 昨天 / 前天」快捷按钮），在超窄屏与 130% 字号下不截断日期。
- **验证**：`pnpm check`、`pnpm test:unit`（1,802）、`pnpm test:ecosystem:reliability`（81）、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 全绿，结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.32 - 2026-12-20

### 八仓统一发版：共享层 KIT P1 生命周期/安全收口、人脉 UI 回归修复与 CI 门禁收口

> 承接 v2026.12.31。本版为八仓统一 CalVer `2026.12.32`，不改用户原始 Markdown 与数据模型；发布预算按批准的最小增量同步门禁基线（hard 上限不变）。本仓同步共享层 KIT P1 批次，并修复人脉首页 UI 回归与窄容器联系人搜索框下限。

- **共享层 KIT-01（顶栏入口收敛）**：顶栏入口按精确 8 插件白名单显示，关闭后与最后 owner 卸载时恢复原入口；restore 保留原状态、刷新外部基线并保护未接管入口。
- **共享层 KIT-13（外部桥与打卡对账）**：外部桥增加循环/重入防护与 caller-proof 懒重试；打卡结果结构化 outcome，跨包活动链 hop/cycle 生效，互动记录更稳。
- **共享层 KIT-06/07/08（AI 路由与密钥边界）**：AI 路由策略拒绝时降级不中断、`isConfigured` 识别 source；密钥统一走单一写入入口（secret-host），AI gate 默认拒绝、router/notice 不绕过 shell，AI-hub 同步补丁并统一 12px 字号。
- **共享层 KIT-09/10/11（流式与生命周期）**：流式 reader 用 `try/finally` 释放并仅按 404/405 精确回退、移除死 User-Agent；router/gate/ui-prefs 显式 install 生命周期与全局别名可恢复；notice 监听与导入期副作用随 owner 启停、可重载，兼容路径不永久占用 owner、跨 bundle 可恢复。
- **共享层 KIT-04/05（提示与外部弹窗）**：原生 snackbar 改为先投递后隐藏（post receipt）并收窄升级提示文案；外部弹窗/压缩块默认关闭，隐藏不代点、可恢复。
- **人脉 UI 回归修复**：`scripts/e2e/ui/smoke.js` 4 处 D-0043 首页断言对齐（待办总数、年度记录、统计默认展开、活动记录）；窄容器（≤760px）下联系人工具栏容器查询守住 291px 搜索框下限，避免被同排控件挤压（`tests/people-toolbar-naming.test.ts` 回归）。
- **CI 与门禁收口**：补充 `lv-secret-host` 静态导入与生态可靠性 74 项用例接线；发布预算基线按批准最小增量同步（门禁策略不变）。
- **验证**：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 全绿，结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.31 - 2026-12-20

### 八仓统一发版：P1 快修（CT-02/03/04/05）与共享层 KIT-02 无损快照/DR

> 承接 v2026.12.30。本版为八仓统一 CalVer `2026.12.31`（范围=已完成 P0 六条 + P1 快修第 1/2 批），不改用户原始 Markdown、数据模型与发布预算；本仓落地共享层 KIT-02 无损化与 CT-02/03/04/05 四项 P1 快修。

- **共享层 KIT-02**：快照/DR 脱敏无损化，不再用启发式规则误伤普通文本与字段。
- **CT-02 非 UI 层文案 i18n**：facade 通知与活动流水、右键菜单 label（`contactMenuLabels(i18n)`）、雷切首页、`api/client` 与 `api/blocks` 报错（error-code → `err.<code>` 词典键）、受控区块文案、AI 候选人错误与 PersonEditDialog 确认框接入运行时词典；新增 282 个中英 key（2349→2631，占位符一致、英文无中文）及 `tests/ct02-non-ui-i18n.test.ts`。
- **CT-03 互动打卡统一对账**：新增 `checkin-reconcile.json` 持久化对账队列（Web Lock + 写后回读，上限 200 条、attempts/lastError 留底），facade / 外部桥 / 完成跟进三条路径统一走 `syncCheckinEventWithReconcile`；失败入队可重试、启动补写、撤销清留底。
- **CT-04 整篇文档识别改走 API**：右键「识别资料（整篇文档）」不再 `cloneNode(true)+innerText` 同步遍历 DOM，改走 `exportMdContent` 异步导出 + Markdown 保守去壳，新增可取消进度提示与同文档节流。
- **CT-05 地图外链统一高德通道**：`OfflineContactsMap` 三个外链入口统一改调 `launchAmapAddress`，移动端优先高德 App 并回退 web、桌面落 web。
- **验证**：`pnpm check`、`pnpm test:unit`（1794/1794）、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.30 - 2026-12-20

### 八仓统一发版：首页重排收口、字号与对比度、i18n 补齐与共享 kit B 现代卡片

> 承接 v2026.12.29。本版为八仓统一 CalVer `2026.12.30`，不改用户 Markdown、数据模型与发布预算；聚焦 1440/390 首页与地图首屏、字号/对比度可读性、缺失 i18n 双语补齐与共享 lv-kit 样式同步。

- **首页与首屏收口（topic#146/#149）**：首页按推荐方案重排，最近活动/统计默认展开并对齐 1440/390；统计区补齐中英 i18n（新增 40 key）、760/761 断点无缝与 aria-controls 常驻；活动记录命名统一；地图页桌面默认折叠控制台，首屏优先露出地图画布。
- **字号与对比度**：全仓可见字号地板抬到 12px（共享 kit 副本除外，后由 kit B 同步），弱提示文字对比度 ≥4.5:1；桌面/移动工具栏与卡片间距收口。
- **i18n 补齐**：组件内 `text/tr` 字面量扫描出 125 个缺失 key（139 处）并同步补齐 en/zh-CN 双语（键数 2224→2349，占位符一致、新增英文无 CJK）；新增静态门禁 `tests/i18n-literal-keys.test.ts`（字面量 key 全覆盖、动态模板 key 白名单、补齐英文无中文）。
- **共享底座**：同步 lv-kit B「现代卡片」浮层/按钮样式；快记附件与文档选择器移动 44px 热区；sheet 历史/最近 chip 44px 与设置静音分类展示名（内部静音 ID/持久化不变）。
- **验证**：`pnpm check`、`pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见 `docs/CURRENT-STATUS.md`。

## v2026.12.29 - 2026-12-19

### Q 波体验修复（层级令牌、44px 触控、拖拽提示与 Esc 作用域）

> 承接 v2026.12.28。本版聚焦体验修复，不改用户 Markdown 与本地存储格式。

- **Q-01 层级令牌**：确认/弹窗/浮层层级统一令牌化，动态上限 1349。
- **拖拽解析提示层**：Esc/遮罩/关闭钮可关闭，卸载时保焦返回；提示文案本地化，恢复 i18n 止增门禁。
- **Esc 作用域**：注册表改 globalThis Symbol 跨 chunk 单例并补构建回归；嵌套 LvctDialog 只关自身并回焦。
- **Q-02 移动端**：字号 ≥12px；粗指针提示与地图控件、列表 44px 触控底座。
- **阶段 1 P 系列**：P-01 受控区块聚合复核与记账补写/去重、P-02 隐私盾、P-03 清键 null、P-04 地图抽屉焦点、P-11 列表 44px。
- **地图**：在线底图配置收敛与方案 A 隐私边界、双 Key 互链。
- **其他**：反链提及去重与旧版容器块交互修复；共享 lv-kit Wave1 K-03~K-06 同步；只读 Linux zip preflight 工作流。

## v2026.12.28 - 2026-12-18

### 共享底座 K-01/K-02 分包同步与发布门禁白名单对齐
> 承接 `v2026.12.22`。本版不新增功能：同步共享 lv-kit 本轮 K-01（通知套件零行为瘦身）与 K-02（罗盘拆出 `lv-kit-capture.js` 懒分包，备份/恢复族并入 `lv-kit-vault.js`），发布门禁白名单补 `lv-kit-capture.js`；不改用户 Markdown，阶段 1 项按 cut line 顺延。

- **共享底座（K-01/K-02）**：`lv-notice-kit` 零行为瘦身（minified 184,122→178,050 B）；罗盘拆出 `lv-kit-capture.js` 懒分包，备份/恢复族并入 `lv-kit-vault.js`；`plugin.json publish.resources` 与 `scripts/check-release.mjs` 白名单同步登记 `lv-kit-capture.js`，K-01 类型谓词同步。
- **测试**：版本契约字面量更新到 `2026.12.28`。
- **验证**：`pnpm check`、`pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录。

## v2026.12.22 - 2026-12-17

### 地图移动首屏图层抽屉、全量 i18n 与 Key 获取引导
> 承接 `v2026.12.21`。本版聚焦人脉地图移动端体验收口：移动首屏把视角/隐私/在线底图/图层设置收进「图层与底图」抽屉让画布顶部明显前置，地图新增文案补全英文 i18n，Key 面板补充获取说明（不自动外链），并修复 390 图谱横向溢出；不改用户 Markdown，不调用真实高德 Key 在线验证。

- **CT-B1 移动首屏收拢**：`layersDrawerOpen` 默认 false，新增 44px「图层与底图」开关，meta/在线底图/图层/图例控件移入可展开行内抽屉；移动默认隐藏抽屉、四视角单行 44px、筛选/统计紧凑，长口径移入抽屉；桌面保持原全展开布局。
- **CT-B2 地图全量 i18n**：地图组件、在线覆盖层、加载器、PeopleView 与区域浏览透传 i18n，中英各新增 200 个 `offlineMap*` / `amapOnlineMap*` 词条（键数 parity 2061，中文兜底保留）；390 en dark 可见 UI 文案全英文。
- **CT-B3 Key 获取说明**：Key 面板常显「Web 服务 Key vs Web 端（JS API）Key 不通用」说明 + 折叠三步获取指引，不自动外链、无 `<a href>`/`window.open`。
- **CT-B5 横向溢出与字号**：`.lvct-graph-mode` 补 `box-sizing:border-box;max-width:100%` 修 390 图谱约 6px 横溢；地图提示/计数/角色/主标签等字号提升至 ≥12px。
- **测试**：新增 `tests/v2026-12-22-map-ux-i18n.test.ts`，更新 5 个既有地图/i18n 源码断言与版本契约 `tests/v3-wave1-contacts.test.ts`。
- **验证**：`pnpm check`、`pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录。

## v2026.12.21 - 2026-12-17

### 共享底座同步 · 确认框键盘安全、通知/搜索/设置/恢复/AI 诚实文案与块助手修复
> 承接 `v2026.12.19.1`。本版含共享 lv-kit 底座同步（P0 确认框键盘安全与「完成全部今日待办」诚实口径/回执；通知/搜索/速记/设置 9 分区/恢复校验与结果面板/AI 诚实文案与清除 Key；块助手多候选与冲突处理/Alt+B 改绑；治理门禁与全产物基线），同时包含人脉手机首页 UI 修复（移动行动区主/次按钮与 `⋯` 的 44px 触控与统一中性细边层级、底部侧栏 16px 安全区）；不改用户 Markdown。

- **确认框键盘安全（P0）**：危险确认初始焦点落在「取消」，焦点在取消/关闭/弹窗外按 Enter 不确认，Esc 仍取消；保护清空通知历史、完成全部今日待办、新建今日日记等危险确认。
- **「完成全部今日待办」诚实口径/回执**：不再以含补卡机会的徽标数冒充将完成数，0 待办不提供继续执行；成功回执带真实「打开打卡」入口，失败给错误回执，不承诺批量撤销。
- **通知中心补齐**：动态来源筛选、清空已读（保留未读含免打扰分类）、动作按钮字号/触控面积达标、来源名纠正、报错过滤去内部占位文案。
- **搜索与速记**：搜索接力可点现「去雷切搜全库」并支持返回恢复查询词；速记四入口改名分流并保留旧名搜索别名。
- **设置与恢复**：设置中心 9 分区（新增「数据与恢复」「关于与支持」）、移动端去重入口、旧分区 id 别名兼容；恢复校验 M-23 fail-open 修复；导出失败可核清单入口；恢复结果面板。
- **AI 与隐私文案**：如实说明自配 Key 存思源密钥库/旧版可能残留 localStorage、提供「清除已存 Key」；第 4 级公开池仅掩码四类 PII 不含人名；自配通道无统一脱敏；AI 关闭也能用静态表。
- **块助手与治理**：联系人互动多候选/冲突状态分派与异常不回退菜单；AI 伴读去拾遗与只读文案；Alt+B 改绑让位原生反链；release-gate 真话修复、真实 dist-chunk 冒烟、全产物基线与 artifact-meta 校验。
- **验证**：`pnpm check`、`pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录。

- **人脉手机首页 UI 修复**：移动（≤640px）快捷行动作 `⋯` 列宽 44px、`⋯` 统一透明底+中性细边+圆角；主快捷动作去重宿主 outline 样式为 tonal accent 无描边无阴影、次动作中性细边，最小高度 44px 且文字 12px 不换行；工作台侧栏底部 `padding-bottom` 加 `max(..., 16px)` 安全区下限（桌面与模板不变）。

## v2026.12.19.1 - 2026-12-16

### 小驴人脉单仓小版本 · 离线地图 P0 内容增强与可选高德 JS API 2.0 在线底图

> 承接 `v2026.12.19` 的单仓小版本（不升其它插件版本）。本版聚焦小驴人脉地图：离线地图 P0 内容增强 + 可选高德 JS API 2.0 在线底图（默认关闭）；真实高德 Key 在线效果、真实宿主走查与正式 Release 待 lead 复核。

- **离线地图 P0 内容增强**：
  - 四视角统一「1 人 = 1 主锚点，不重复计人」口径并补充视角说明与统计口径；新增工作/居住/求学/籍贯可叠加角色图层（默认全关、每城每角色去重、不改变主气泡人数，含图例颜色/计数/空态）。
  - 选中多址联系人展示全部角色地址与跨城角色弧线（短标签 + 完整 tooltip，Marker 偏移/zIndex 防遮挡；同城多址只列清、不画跨城线）；城市 ↔ 抽屉 ↔ 人 ↔ 详情/名册双向联动（「仅看此城/同乡」与名册区域筛选回地图自动聚焦该城/籍贯视角）。
  - 地图隐私显示三级：默认城市级 / 区县级 / 精确点·仅本机（仅本机 UI 状态，不写入联系人、不持久化、不进导出/备份/云同步；拜访清单、行程笔记、城市专题导出保持城市级；不显示街道、原文或坐标数字）；同城精确点仅精确模式 + 当前选中城市 + 已手动保存 GCJ-02 坐标时显示，同址聚合暖/冷双色 marker，不自动地理编码、不联网。
- **可选高德 JS API 2.0 在线底图（默认关闭）**：
  - 每次进入地图先显示离线示意底图，开启前不加载任何高德脚本；仅用户主动开启并配置自备 Web 端 JS API Key（安全密钥可选，2021-12-02 后申请的 Key 通常必填）后动态加载官方 Loader；不打包高德 SDK/瓦片、不自动加载。
  - Key/安全密钥仅明文保存在本机 localStorage，不进导出/备份/云同步；不调用 geocode/regeo/inputtips/direction/search/静态图，不向高德发送姓名、电话、备注或完整地址。
  - 主城市 1 城 1 主锚点、角色叠加与精确点 marker 对齐离线隐私口径（精确点仅精确模式 + 选中城市 + 已手动选点）；支持 Marker 偏移/zIndex、角色/精确点仅装饰不拦截点击、浅/深色主题切换、在线缩放/复位及 marker 点击联动抽屉；保留高德底图 Logo/版权，不编造审图号；UI 明示个人开发者配额有限、商业用途需自行取得高德授权。
  - 加载失败/超时/无网/Key 无效统一为不含 Key/安全密钥/URL 的通用错误，自动回退离线示意底图并给出 `role="alert"` 提示与重试入口，不自动循环重试；关闭/卸载销毁 map、释放主题订阅与安全配置。
- **验证口径（本地执行）**：`pnpm check`（0 error / 0 warning）；全量 `pnpm test:unit` **1707/1707** 通过；`pnpm build` 通过（`dist/index.js` raw 2,211,955 B、`dist/chunks/offline-map.js` 369,411 B、`package.zip` 2,440,844 B）；`pnpm check:bundle` 通过（gzip 677,383 B ≤ ratchet 700,486 B，baseline 686,751 B + 2%，余量 +23,103 B / +3.3%）；`pnpm check:release` 全部通过；`node scripts/audit-design-tokens.mjs` exit 0。真实高德 Key 在线效果与真实宿主走查待 lead 发版前复核。

## v2026.12.19 - 2026-12-16

### 生态 2026.12.19 · 人脉波次 2：D6 纪念日同步 opt-in、M-02 服务桥默认门控、M-12/D4 人物事实锁与快速记录

> 承接 `v2026.12.18`。本版完成纪念日同步默认 opt-in 与「同步与提醒」一屏卡（D6）、服务桥最小暴露/写入门控（M-02）、人物事实单写加锁去重与快速记录入口（M-12/D4），并同步小驴罗盘 D4（lv-kit）。

- **D6 纪念日同步 opt-in 与「同步与提醒」卡**：新装 `syncOccasionsToCheckin` 默认 `false`；老用户已落盘的 `true`/`false` 原值保留，旧偏好缺字段或旧安装按旧隐式默认 `true` 迁移并给一次可关闭的迁移提示（设备本地种子区分首装，后续初始化不被误判）；打卡推送、管家批量同步与全量 `.ics` 导出收拢到纪念日中心低频分包中的「同步与提醒」一屏卡（开关、立即同步、上次结果、深链、导出），设置页只保留摘要与打开卡片；同步/导出失败如实返回 `read_failed` / `unsupported_capability` 并累计失败，不再误报成功；上次结果只记计数/时间/文件名于设备本地 `localStorage`（`lvct:sync-reminder-log:v1`），不含联系人明文；服务桥协议号/能力数组折叠进「开发者信息」，两门控及默认关闭语义不变。
- **M-02 服务桥最小暴露与默认门控**：搜索/选人默认只返回 5 个摘要字段；电话/邮箱/生日/组织等扩展资料读取（`getPersonProfile` / `getFacts`）与全部写方法（`ensurePerson` / `recordInteraction` / `appendFact` / `recordExchange`）默认拒绝 `bridge_disabled`，需用户在「设置 → 服务桥」分别显式开启「允许读取扩展资料」「允许写入人脉数据」（存于 `contacts-settings.json`，设置修复流程保留该授权，关闭立即生效）；移除未文档化的 `executeCommand`（`rm`/`rm+`）入口，改由稳定 ref 调用 `ensurePerson`/`recordInteraction`。
- **M-12/D4 人物事实单写与快速记录**：人物事实写入统一走 `updatePersonFacts` / `appendPersonFact`，在 `withDocLock` 内读→按 `id`/非空 `sourceRef` 去重→写入→回读核验，内容无变化不写；桥 `appendFact` 在双重锁内幂等重放返回已有事实且零写入，`getFacts`/`appendFact` 均校验 docId 格式、唯一登记与文档可达；快速记录入口在罗盘/移动端可达，并补并发与入口回归测试。
- **罗盘 D4（lv-kit 同步）**：同步 `public/lv-kit-compass.js` 与 `public/lv-kit-compass-dock.js`（快捷栏确认、通知条数清空确认、搜索范围截断说明）；本仓业务代码不变。
- **门禁**：`pnpm check` 0 error / 0 warning、`pnpm build`、`pnpm check:bundle`（gzip 677,202 B ≤ ratchet 700,486 B，raw 2,211,454 B）、`pnpm check:release`、全量 unit 与 ecosystem 72/72 通过。

## v2026.12.18 - 2026-12-15

### 生态 2026.12.18 · 人脉数据安全收尾：RM1–RM6、GH3/GH5 与 lv-kit 同步
> 承接 `v2026.12.17`。本版补齐 RM1–RM6 的数据安全/迁移/媒体资源与测试接线，完成 GH3 能力协商与 GH5 字体布局稳定性，并同步 lv-kit；LP5（块助手/低频工作台拆包）仍 blocked，不在本版。

- **RM1 大库复测**：新增 `scripts/e2e/rm1-large-ui-retest.mjs`，在隔离 3.9 内核 + 8.7 MB 合成库（26,103 块、37 人/7 组织）上复核桌面与 390×844 移动端连续改组织、手写段保留、未知指纹冲突零覆盖、重复受控块清理、连续失败最多额外重试 2 次、重启续存与静置 180 秒零后台写（12/12 通过）；产品代码不变。
- **RM2 写前准入**：在 API 边界统一 fail-closed 写入准入，建文/日记/改名/移动/内容块/块属性/AV 绑定与关系事务先核实目标笔记本与块归属；3.9 加密本（Locked/Unlocked）一律拒绝，清单缺失/重复/超时/异常均拒绝，3.8 保留兼容放行，未登记写路由默认拒绝；新建块索引滞后以 `flushTransaction` 栅栏做有界重试；真实 3.9 内核 + 插件 UI 六态零写 E2E 通过。
- **RM3 迁移快照与回滚**：迁移哈希与 R5 统一 `normalizeLuteComparableMarkdown` 口径；30 天快照补齐旧版 `custom-lvct-locations` 与既有托管区块指纹；回滚补回缺失旧 JSON（现状优先、只补缺失）与 R5 指纹，精确清理中断残留指纹，已回滚状态重复执行零写入零删除；JSON 业务键（称谓、暂缓、别名）现状优先，缺失/非数组全局字段回落 base 防止落盘丢字段；迁移/回滚 UI 移入低频分包并补桌面 UI 回归。
- **RM4 组织与同步**：组织成员写入共用 `org-member-writes` 锁并统一投影；社交偏好支持单项/整人墓碑与双端两种合并顺序（B→A、A→B），删除不复活；迁移包/通知携带完整受影响文档 ID。已记账 5 条边界后续（偏好回滚 `deletedAllField`、`purgePersonSocialPreferences` 无调用、`tombstonesAdded` 恒 0、`affectedDocIds` 多报、畸形 docId 丢整条通知）未在本版修改，留后续单修。
- **RM5 测试与发布接线**：`pnpm test` 拆为 `test:unit` + `test:ecosystem:reliability`，显式覆盖 75 项 `.cjs` 生态可靠性用例并输出实际执行数；CI/release 将 `.cjs` 设为独立阻塞 step，移动 UI 去掉 `continue-on-error` 与桌面同为阻塞门禁，固定样本达到 530/530；新增 `tests/ci-release-wiring.test.mjs` 锁定接线。
- **RM6 媒体资源化与迁移提示**：联系人头像、名片与组织 Logo 新图片经 `/api/asset/upload` 写入工作区 `assets/…` 并逐字节回读一致后才切换引用，写后回读不一致回滚旧图，回滚失败如实报错；存量 Base64 外链/内嵌与旧数据兼容读取、不批量迁移；读/写路径共用 IAL 宽松兜底，转义引号/换行不再阻断保存/清空；迁移包保持纯 JSON，恢复时检查 `assets/…` 存在性并把缺失项写入 `missingAssets` 在设置页可见提示；数据层基准 IAL 29.56 MB→89.76 KB、组织资料 8.39 MB→2.79 KB（非 Electron 首屏）。已知限制见 `docs/DATA-CONTRACT.md`：真机 `/api/asset/upload`、`GET /assets/…`、`flushTransaction`、IAL 转义未验；原生资源选择器返回前导斜杠 `/assets/…` 会被拒；sidecar 须由实际发行 zip 生成。
- **GH3 能力协商**：通过共享 kits 的 `registerRaikiriModuleSafely` / `hasCapability` / `homeModule.retired` 先协商雷切能力，退役工作台表面不再重复注册；补能力协商与重复注册回归测试。
- **GH5 字体与移动布局**：CI 与发版显式安装 Noto CJK 并运行 `scripts/e2e/gh5-font-evidence.cjs` 采集中文字体命中与 390×844 截图；文档导航夹具固定入口条几何，消除字体度量导致的滚动误报。
- **生态底座与 kit 同步**：同步 lv-kit 2026-12-14（含 Doctor 凭据整段脱敏、`lv-safe-mode` 测试桩）与 LP3 Android 返回、对话框可见性/命名空间、ba-store 焦点修复；保留设置页 3.8 兼容模式限制提示。
- **已知边界**：390px 图谱数据源切换 `.lvct-graph-mode` 的 6px 横向滚动为已披露欠账（修复点 `box-sizing:border-box`，本轮未改产品代码）；RM4 五条记账项见上；LP5 不在本版。全量 `pnpm test`（unit 1666 + ecosystem 72）、`pnpm check`、`pnpm build`、`pnpm check:release`、`pnpm check:bundle` 通过；主包 gzip 673,874 B / 棘轮 700,486 B（余 26,612 B）。

## v2026.12.17 - 2026-12-17

### 生态 2026.12.17 · 稳定版：EN-wire、OPT-11a 交互精修与 OPT-11b i18n 兼容
> 8 款插件统一晋级 `2026.12.17`，功能冻结。本版为稳定版收口：补齐 Wave 1b EN-wire，完成移动交互与 i18n 兼容，并恢复桌面 UI 回归门禁。

- **EN-wire（EN-01/03/04）**：Doctor 注册「待问候口径 / 加密本 / 图谱分包」体检项，预算事实按 resource timing 上报；组织双链修复与清空回收站改走 `withPreMigrationSnapshot`，快照失败即拒绝写入；设置页复用 `getWorkspaceWriteBanner`，加密锚点提前可见。
- **低频 UI 懒分包（OPT-07a）**：SettingsView 与 5 个低频弹窗迁入 `chunks/contacts-lowfreq`，主包 `dist/index.js` 2,549,578 → 2,217,389 B（-332,189 B）；新增确定性分包入口、失败重试宿主与发布资源白名单；文档写入统一走 `createDocWithMd` 加密本守卫。
- **移动交互精修（OPT-11a）**：36 处 `vh` 后补 `dvh` 回退（11 个样式文件，桌面取值不变）；390 宽主触控目标补齐 44×44，限定 `(max-width: 768px), (pointer: coarse)`；`lv-notice-kit` 内 UA 兜底保留并单列（替换需在 kit 内改 `pointer: coarse`，本仓禁改 kit）。
- **i18n 兼容（OPT-11b）**：构建期同时产出 `zh-CN/zh_CN`、`en/en_US` 四份 locale（别名与本体 sha256 两两一致，源单一权威），并核对 `package.zip` 内四文件齐全；`plugin.json` 只加 `zh_CN`/`en_US`/`en` 语言键，现有键值不动。
- **桌面 UI 回归恢复**：UI harness 跟齐 11-23 的 `disposePersonPanels` 删除与 `ContactsPluginContext`/`IOrgContext` 契约，桌面 `test:ui` 528/528 全绿并转回阻塞门禁；移动 524/528，4 条与已知设计口径一致、无新增失败。
- **门禁与底座**：CI 改为 Build 先于 Check；新增 gzip 预算门禁；同步 `lv-kit` settings 分包与 EN-04 导出壳。本轮 `pnpm test` 1576/1576，`check` / `build` / `check:bundle` / `check:release` 全过，gzip 676,332 B（棘轮 700,486）。

### 2026.12.17 C0 紧急止血（12.17 补充）

- **写入放大链**：`doc-mirror` 失败改为最多 2 次指数退避补偿，同一人物文档单飞合并；前台保存与后台镜像共用同一调度器，缺 profile 时不再抹掉组织/称谓行。
- **全量同步**：`syncFullPersonDocument` 的 21 区块改严格顺序写，收尾统一批量回读重复标记；`followups` 仅在管理哈希可核验时清理。
- **回读与投影**：Lute 多键注释归一、重复标记块可修复错误、组织投影规范化判等与重复块清理；`managed-section-hashes.json` 纳入迁移包与跨机快照。
- **覆写保护**：回收站恢复与重名合并重读完整人物并显式带上已迁移 channels/locations；`init` 初始化写入前增加加密本守卫。
- **默认冻结**：开机 180s 仅只读体检，不再静默改写 `.sy`；手动回填保留。全局 `.font-size-*` / hover 选择器收进 `.lvct` 插件根。
- **回归门禁**：新增 C0 正负测试（重试上限/单飞、多键注释、缺哈希手改保护、180s 只读、大文档归一化、全局 CSS 负断言）；`pnpm test` 1594/1594、桌面 UI 529/529、移动 525/529（4 项已知基线）不新增失败。

## v2026.12.14 - 2026-12-11

### 生态 2026.12.14 · 撤销竞态收口、静默错误可见与名片折叠
> 承接 `v2026.12.13` 统一 CalVer 序列，全生态 8 款插件同步晋级 `2026.12.14`；本版为 Wave 1 功能版。

- **撤销竞态收口（FUNC-11）**：Undo 先等日记写入 promise 完成再删块；打卡 `externalRef` 与事实段 `savedFactId` 在撤销卡片发射前绑定；删除或回滚失败不再静默，部分联动失败汇总为「已撤销，但部分联动未完成」。
- **静默错误可见（FUNC-17）**：9 处 `onSyncDocProfile` 的静默吞错改为 30 秒节流卡片提示并附「重试同步」；互动已保存但档案/日记同步未完成时，提示具体原因。
- **3.9 加密本共享守卫**：`src/services/encrypted-notebook.ts` 委托 WO-01 落地的 `src/libs/lv-encrypted-notebook.ts`，保留既有导出；日记写入、删除、更新与名片文档写入在落盘前统一准入。
- **名片右栏折叠（UI-12）**：地址与位置、基本档案与重要日期折叠进 `details`，复制、编辑、高德等操作全部保留，移动端右栏更紧凑。
- **AI 端点兜底补强**：3.8 宿主返回异常响应时也触发 `/api/ai/chatGPT` 回退；业务错误仍不回退。
- **验证口径**：新增 `tests/wo06-wave1-contracts.test.ts` 覆盖上述契约；本版未做 6807 真机点击验证，正式构建与全量测试由 WO-09 串行复核。

## v2026.12.13 - 2026-12-11

### 生态 2026.12.13 · 统一版本号与生态同步
> 全生态 8 款插件同步晋级 `2026.12.13`；本版仅统一版本号与版本事实源，本仓无功能改动。

- **统一版本号**：`package.json`、`plugin.json`、`PLUGIN_VERSION` 与中英文 README、CHANGELOG 顶部条目统一为 `2026.12.13`。
- **功能承接**：本仓功能与 `2026.12.12` 一致，未修改业务行为、用户 Markdown 或数据结构。
- **发布门禁**：`pnpm check`、`pnpm build`、`pnpm test` 与 `scripts/check-release.mjs` 全部通过后进入统一发布。

## v2026.12.12 - 2026-12-11

### 生态 2026.12.12 · 3.9 AI 端点探测、加密本准入与只读判定
> 承接 `v2026.12.11` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.12`。

- **3.9 AI 通道探测**：优先使用 3.9 的 `/api/ai/chat`，只有宿主缺少该端点时才回退旧端点 `/api/ai/chatGPT`；业务失败不再被当作「换个端点重试」，去向文案里显示的端点就是真实调用的端点。
- **加密本不再只报错误码**：在加密（未解锁）笔记本里生成个人或批量闪卡时，改为可读中文提示并停止写入，不再抛内核 313。
- **只读准入判定**：读取笔记本的加密/解锁状态，脏值不参与判定；判定失败一律放行，不阻塞正常使用。
- **回归测试补齐**：「新端点优先 / 旧宿主 404 回退 / 业务错误不回退」三类断言已加入 AI 抽取与预检测试。
- **生态底座（lv-kit）**：AI 路由升级为协议 v2，同页多个插件复用同一路由实例；等待总时长改为真正的硬中断，不再出现远超预期的空白等待；新增只读去向预检，各插件统一显示真实首个通道与是否离开本机；第 5 级固定为「离线规则草稿」并如实标注；五级通道文案去掉过度承诺（T4 标注约 45 秒/次与每日 100 次上限）。

## v2026.12.11 - 2026-12-10

### 生态 2026.12.11 · 隐私盾、暗色令牌与 390 触控
> 承接 `v2026.12.10` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.11`。

- **隐私盾（P1，默认关闭）**：需在「设置 → 通用 → 名片私密信息离席隐私保护盾」开启 `privacyShieldEnabled`；开启后名册卡片与表格对手机/微信/邮箱统一脱敏，点击可临时显形 5 秒，截图与投屏不再泄露联系方式。
- **关系温度筛选**：recent 数据未就绪时清空筛选并禁用按钮，不再用空结果误导「查无此人」。
- **捕获快照命名**：快照文档标题与文案统一为「当日人脉事项（快照）」，不再把插件快照称作宿主日记。
- **深浅主题对齐**：portal 浮层补回插件令牌根与 `data-theme-mode`，暗色下不再串色或丢变量。
- **390 触控可达**：顶栏输入与按钮热区提升到 44px；移动端下滑关闭抓手在 ≤760px 恢复可用。
- **跨插件**：人脉→雷切工作台模块不再登记到空实现，雷切侧对已退役表面显式拒绝，不再静默丢登记。
- **生态底座（lv-kit）**：今日活动汇编写入日记改用思源原生块引用 `((blockId "锚文本"))`，不再显示 Markdown 链接原文；活动流按日持久化，重启后今日活动不清零；全库搜索 provider 超时放宽到 2.5s 并把超时单独计数；恢复向导如实说明「按所选快照整份覆盖、恢复前自动备份本机」。

## v2026.12.10 - 2026-12-09

### 用户反馈修复 · 模板类型、互动补日期、单位去重、场景方向
> 承接 `v2026.12.9` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.10`。

- **互动模板记录类型（③）**：模板新增 `type`（可选 `direction`），应用模板时同步切换见面/电话/聚餐/礼物等类型，不再一律写「见面」；旧模板按名称/内容推导，管理页可逐条指定；
- **行内速记补日期（②）**：人物详情概览与活动页速记框新增日期行（今天/昨天/前天/手选，禁止未来），保存按所选日期写入，时间线与最近互动同步；
- **单位去重（①）**：人物文档「人脉基本档案」不再重复轻量单位；概览只保留顶部身份行一处，完整档案分组摘要改为「N 个单位 · N 位关联人」，单位完整列表只在「单位与组织归属」区；
- **礼物类型与互动方向（④）**：新增「礼物」类型与可选方向——拜访/会见、去电/来电、请客/赴宴、送礼/收礼、发出/收到；记录弹窗、行内速记、移动端、时间线编辑、日记/简报/模板均支持，旧数据无方向仍按基础类型显示。
- **走查 P1 修复**：编辑互动改期遵守写入三态（非日记落点不再补写日记）；工作台宿主 ✕/Esc/遮罩/移动端下拉统一走关闭守卫；跟进创建断点在记录落库后立即清除，文档同步失败不再永久锁死该人物；通讯与常住地读取失败时禁止覆盖写并提供重试；「记一笔」等入口的日记写入失败不再静默，按未配置/创建失败/写入失败给出可见原因。

## v2026.12.9 - 2026-12-08

### 生态 2026.12.9 · 互动写入三态与设置迁移
> 承接 `v2026.12.8` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.9`。

- **互动写入三态（topic#90）**：新增「当日日记 / 仅联系人档案 / 不自动写思源文档」三种写入策略，快速记录弹窗与档案页按同一策略落盘，关闭时只保存插件数据；
- **设置说明与迁移指南**：设置页补齐三态的行为、适用场景与风险说明，旧配置自动归一，避免升级后重复写入或丢失互动记录。

## v2026.12.8 - 2026-12-07

### 生态 2026.12.8 · 反链折叠、地址跳转与手机尺度统一
> 承接 `v2026.12.7` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.8`。

- **人物详情反链限高与折叠（topic#81）**：长反链默认限高 200/260px 并渐隐，提供展开/收起，避免详情页被反链淹没；
- **地址行内高德原生跳转**：地址行内提供 ≥44px 跳转入口，直接唤起高德地图；
- **同步期退避**：写入/同步进行中暂停高频刷新，避免同步窗口内的抖动与失败；
- **全生态手机端字号与控件尺寸统一（topic#75）**：390×844 下正文/按钮/触控热区按统一尺度收敛，触控目标 ≥44px，桌面布局不受影响。

## v2026.12.7 - 2026-12-05

### 生态 2026.12.7 · 归档恢复、活动入口与 lv-kit 通知避让
> 承接 `v2026.12.6` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.7`。

- **可选归档与可逆恢复（topic#48）**：回收站抽屉、文档移动归档、失败回滚、重名检测、归档快照与中性位置提示；恢复前先查重，merge 不移动源文档；
- **地区下拉清理（topic#47）**：收起态 popover 监听与资源清理，避免重复绑定；
- **ID 外露收敛（topic#45）**：外部标识改为隐藏 IAL，并兼容旧注释；
- **集体活动入口（topic#49）**：桌面/移动端常驻活动入口，补齐 ARIA 与窄窗顺序；
- **全生态 `lv-kit` 通知卡片移动端避让同步（topic#50）**。

## v2026.12.6 - 2026-12-03

### 生态 2026.12.6 里程碑 · P0 竖排防挤压修复、`doc#68` 文档与交互校准及底座罗盘 Phase 3
> 承接 `v2026.12.5` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.6`。

- **P0 列表竖排挤压修复与 `doc#68` 清零**：修复名册/列表操作栏在中宽视口挤压标题成竖排的 P0 问题，同步校准中英文文档与交互口径；
- **全生态 `lv-kit` 底座罗盘 Phase 3 同步**：同步共享底座罗盘 Phase 3 轻量组合宏、精选预设包与 `doc#68` 底座 7 项清零（保持 `disabledInPublish: false` 与 0 `:has(`）。

## v2026.12.5 - 2026-12-03

### 生态 2026.12.5 里程碑 · 联系人排序记忆与新建直达档案、罗盘快捷动作坞与实机焕新
> 承接 `v2026.12.4` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.5`。

- **联系人排序自动记忆与「保存并完善档案」直达**：名册支持 8 档排序（含最近编辑、久未联系、互动深度等）自动持久化记忆、星标联系人置顶与新建联系人保存后直达完善档案页（含 SQL 降级在途键与竞态防护）；
- **全生态小驴罗盘快捷动作坞（Phase 1 & Phase 2）**：同步 `lv-kit-compass-dock.js`（20 项内置动作 / 3 套场景 / 短别名直触发 / 无代码自定义工坊）；
- **实机视觉与文档闭环**：替换纯浅色多核心子页 `preview.png`，新增轻量 `assets/demo-siyuan-contacts.webp` 实机操作动图，中英文 README 补齐 3,237 区县离线人脉地图、设备独占 Vault 分片路径并直达 `https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇`。

## v2026.12.4 - 2026-12-02

### 生态 Wave 2（2026.12.4）`doc#60` 详情页重构、双轨轻量单位职务 `OrgComboBox` 与 UI 专项 P0 修复
> 承接 `v2026.12.3` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.4`。

- **`doc#60` 详情页显示重构与内容优先排序**：引入共用 `PersonNoteCard`（12 行渐隐展开与原位 auto-grow），实现「有内容自动靠前、空模块沉底收纳」智能排序；
- **双轨轻量单位与职务 `OrgComboBox`**：支持轻量单位/职务速记、组合检索与一键升级转为正式机构文档；
- **UI 专项 P0 修复与全生态 `lv-kit` Wave 2 底座升级**：清理首页冗余、优化深色对比度与 `OrgComboBox` Esc 关闭交互；同步 AV 主键分流与同加密边界/孤儿清理、诊断分离、3.9 原生闪卡图标避让、桌面块助手去延迟、端口防复位与 390px 防溢出，保持 `disabledInPublish: false` 与 0 `:has(`。

## v2026.12.3 - 2026-12-02

### 生态 2026.12.3 紧急热修 · 跨版本混载 `lv-kit` 样式隔离与罗盘自愈
> 承接 `v2026.12.2` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.3`（根治跨版本 `4.1`/`4.2` 混载覆写 `#lv-notice-styles` 抹除罗盘 CSS 故障、集市 `publish.resources` 合规与管家空台账闪烁根治）。

- **全生态 `lv-kit` 样式隔离与单调版本自愈**：同步 `lv-notice-kit.ts` 与 `lv-kit-compass.js` 热修——引入独立 `<style id="lv-chunk-style-...">` 标签、严格 SemVer 单调版本比较防降级、`data-lv-chunks` 升级迁移与桌面/移动打开入口自愈重注，保持 `disabledInPublish: false` 与 0 `:has(`。

## v2026.12.2 - 2026-12-02

### 生态 Wave 1B（2026.12.2）生日编码、数据主权回填、段落重建与 `doc#59` 通知收口
> 承接 `v2026.12.1` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.2`（通用写月分片账本、对账卡片、`doc#59` 通知极简改造、7 项罗盘失效修复与日记「🐴 小驴记录」默认展开开关）。

- **数据主权与人脉核心链路深化**：新增 `birth-date-codec.ts` 生日编解码、加固 `data-sovereignty-backfill.ts` 与 `doc-section.ts`/`interaction-doc-rebuild.ts` 文档段落重建，优化关系图谱、工作台及弹窗交互；
- **全生态 `lv-kit` Wave 1B 底座同步**：同步 `doc#59` 通知极简改造（单卡 1 行、禁用默认 `autoSnooze`）、7 项手机/桌面罗盘失效修复与日记「🐴 小驴记录」默认展开开关（保持 `disabledInPublish: false` 与 0 `:has(`）。

## v2026.12.1 - 2026-12-02

### 生态 Wave 1A（2026.12.1）安全加固与底座全链路收口 · 不可伪造生态桥、可重入锁与目录唯一源
> 承接 `v2026.12.0` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.1`（覆盖 8 P0 + 75 P1 修复、闪卡 v3.8.12 对齐、可重入跨窗锁与局域网 HTTP 降级、不可伪造生态桥凭据、目录唯一源与 12-01 空日记安全清理向导）。

- **不可伪造生态桥凭据与全链路 `callerProof` 接线**：新增 `services/bridge-caller-proof.ts` 接入 `packages/lv-kit` 私有 `WeakMap` `callerProof` 与宿主注册表双重核验，并在静态导入与卸载体下完成全写入路径传参及清理；
- **全生态 `lv-kit` Wave 1A 底座同步**：同步可重入跨窗互斥锁与局域网 HTTP 降级策略、目录唯一源与 `12-01` 空日记安全清理向导、以及 `lv-kit-compass.js` / `lv-kit-reconcile.js` / `lv-notice-kit.ts` / `lv-ai-router.ts`（保持 `disabledInPublish: false` 与 0 `:has(`）。

## v2026.12.0 - 2026-12-01

### 生态 2026.12.0 安全止血与底座一致性升级 · P1 写盘/选区/归档止血加固与严格闭库拦截
> 承接 `v2026.11.1` 统一日历版本序列，全生态 8 款插件同步晋级 `2026.12.0`。

- **P1 块/选区/日记与界面止血加固**：加固 `api/blocks.ts`、`doc-section.ts`、`selection-resolver.ts`、`contact-facade-methods.ts`、`diary.ts`、`ui-coordinator.ts` 与 `PersonDetail.svelte`/`QuickRecordDialog.svelte` 并发写盘、选区解析与边界容错；
- **全生态 `lv-kit` 底座同步**：同步 `lv-kit-compass.js`（`listOpenNotebooksStrict` 严格 Fail-Closed 闭库拦截）、`lv-kit-reconcile.js`、`lv-notice-kit.ts` 与 `lv-ai-router.ts`，保持 `disabledInPublish: false` 与 0 `:has(`。

## v2026.11.1 - 2026-11-30

### 生态 v4.1 统一日历版本里程碑 · 高频地区置顶与同城/同乡双入口、P1 安全补齐、增量图谱与移动端破冰卡
> 全生态 8 款插件自本版起统一启用 `YYYY.M.N` 日历版本号（如 `2026.11.1`），严格单调递增兼容思源集市。

- **高频地区置顶与「同城 / 同乡」人脉双入口**：`RegionPicker` 支持按现有联系人与本地选用频次实时置顶 Top 5 省/市/区县（有界持久化与损坏 JSON 安全兜底），`PersonDetail` 并排展示「同城人脉 / 同乡人脉」双入口（仅填籍贯/老家亦可见），`PeopleView` 支持按同乡城市精准筛选；
- **P1 安全与数据保护清零**：补齐人物归档/删除与同步写盘并发防线、隐私字段脱敏与边界容错；
- **增量关系图谱与移动端会前破冰卡**：关系图谱支持增量节点/边更新降低重绘抖动，移动端补齐会前 30 秒破冰快览卡片；
- **全生态 `lv-kit` v4.1 底座同步**：同步最新 `lv-kit`（`openExternalUrl` 限制 `http/https` 与移除全局挂载、AI 路由路径闸门与底座防重入加固），保持 `disabledInPublish: false` 与 0 `:has(`。

## v0.7.21 - 2026-11-30

### v4.0.1 底座开关思源磁盘持久化、块助手「超级块制卡」上架与联系人/地图顶部工具栏 UI 精修
- **底座开关思源磁盘持久化（防动态端口重启复位）**：同步最新 `lv-kit`，块助手与生态开关持久化落盘至 `/data/storage/petal/lv-kit-prefs.json`（配 `explicitWriteEpoch` 竞态防线与离线静默降级），彻底防止动态端口重启清空 `localStorage` 后开关复位；
- **块助手资产库上架「超级块制卡」**：同步 `make-superblock-card` 动作目录（含默认启用与 `exam` 预设、只读拦截与批量支持），保持 `disabledInPublish: false` 与 0 `:has(`；
- **联系人顶栏折行重叠修复与密度开关迁移**：解除 `PeopleView.svelte` 顶栏与 `.lvct-people__viewtoggle` 的 `flex-wrap: nowrap` / 固定 `height: 36px` 裁切，将仅作用于卡片视图的「详细 | 紧凑」密度切换迁移至下方二级分组标签栏（`.lvct-people__subbar`）右侧对齐，切换「卡片 / 表格 / 地图」时顶栏始终保持单行稳定、零跳动、零遮挡（同步兼容 `390×844` 移动端与深浅双色主题）；
- **离线人脉地图顶部筛选栏垂直对齐**：统一 `.lvct-offline-map__pill`、右侧「全部分组」`.b3-select.lvct-offline-map__group-select` 与计数文字的高度（桌面 `28px` / 触控 `34px`）及垂直居中对齐。

## v0.7.20 - 2026-11-30

### 第四版（v4.0）Pilot 性能拆包 -604 KiB、3 项用户体验升级、Fail-Closed 增量同步与底座升级
- **关系图谱与 3,237 区县外置拆包（主包净减 604 KiB）**：将 `cytoscape`（434 KB）与离线关系图谱拆为独立确定性 `0 require` IIFE 分包 `chunks/relation-graph.js`，并将全国 3,237 区县行政区划与地图数据外置为静态 JSON 按需拉取，缺失分包显式提示与重试；
- **3 项实机反馈与跟进任务 SQL Fail-Closed**：落地用户 3 项高频交互反馈升级，跟进任务同步严格走 SQL + Fail-Closed 防覆写路径（无 DOM 回退）；
- **v4.0 全生态底座同步**：同步最新 `lv-kit`（`lv-notice-kit` 瘦身至 `172.73 KiB`、`ui/lv-ui.ts` 瘦身至 `14.65 KB`、Task Horizon 3 项兼容修复、块助手右槽 `8px` 悬停安全走廊与 BA 延迟卸载竞态防护）；保持 `disabledInPublish: false` 与 0 `:has(`。

## v0.7.19 - 2026-11-30

### v3.1 跨插件闭环、底座块助手方案 B 与安卓真机/桌面窄分栏 Bug 全量清零
- **跨插件生日/纪念日联动闭环与合规升级**：补齐向小驴打卡推送生日/纪念日及撤销互动同步，修复冷启跳转队列与主线静默吞错；完成集市图标压缩（`icon.png <= 20KB`）；
- **全生态 `lv-kit` 块助手方案 B 与底座安全升级**：同步最新 `lv-kit` v210（桌面 `26×26px` 悬停单标与净空退隐、移动端零胶囊融回原生 `#keyboardToolbar`/面包屑/块菜单、根治安卓只读误判、`lvKernelPost` 同步锁重试与报错脱敏）；
- **安卓真机与桌面窄分栏同类 Bug 清零**：桌面与移动底部操作栏改为 100% 不透明实体背景并在软键盘弹起时解除 sticky、`.lvct-workbench__body` 补齐 `env(safe-area-inset-bottom)`；`.lvct-workbench` 接入 `ResizeObserver` + `@container lvct-workbench (max-width: 760px)` 镜像桌面窄分栏侧栏折叠与页头换行；去快捷键提示、组织空态单主 CTA 去重、补过滤「尚未核实」兜底词、`kernelPost` 同步锁退避重试及全线 `requestErrorMessage` 报错脱敏；保持 `disabledInPublish: false` 与 0 `:has(`。

## v0.7.18 - 2026-11-29

### 第三版核心升级：清晰化信息架构与离线人脉地图、全要素多维检索、全国 3237 区县补全及三轮 UI/块助手清零
- **第三版清晰化重构与离线人脉地图**：落地人脉清晰化信息架构与核心功能修复，并上线离线人脉地图 Phase 1（含一人多址 4 视角，0 外网请求）；
- **全要素多维检索 + 全国 3237 离线区县补全**：抽取共享全要素多维检索匹配器（覆盖姓名/别名/单位组织/部门/职位/学校含履历/分组/标签/全渠道/地区地址/关系称谓 + 拼音简拼 + 空格多词 AND），统一接入名册、关系图谱（含组织节点）、全部选人器与划词解析；将离线省市区县数据升级为完整 GB/T 2260 三级行政区划（34 省、348 市、**3,237 区县**，补齐四川广元等遗漏区县），并新增「自定义/手填区县」与「手填/海外」兜底；
- **全生态 `lv-kit` v210 与三轮 UI/块助手深扫清零**：同步最新 `lv-kit`（主入口瘦身至 203.45 KiB、三层 Esc 焦栈仲裁、完整原生 `block_skill` 语义与块助手 3 项 P0 根治——外部留白槽零遮挡与 `¶` 同款静息弱化、锚定触发按钮、仅认 `.protyle-wysiwyg` 彻底排除侧栏/文件树/大纲/预览）；修复热力图/划词/更多工具定位、移除桌面 dialog 压制 `z-index`、补齐时间线/联系方式 IME 守卫、全遮罩 `pointerdown` 防拖选误关、收口 `.b3-dialog` 全局样式及移动端 `>=36px` 触控热区；
- **发布门禁与校验同步**：升级版本号至 `0.7.18`，同步中英文 README 与 `package.zip.sha256` 校验锁。

## v0.7.17 - 2026-11-28

### 第二版统一底座瘦身、跨机容灾首接、文档只读重建、移动 2×2 快捷卡与罗盘图标恢复
- **全生态统一底座 v200 瘦身与罗盘图标修复**：接入 5 件根平铺确定性分包按需加载、唯一块助手收编（默认关闭与原生菜单融合）及 6 大生态开关；恢复小驴罗盘原版思源 3.8+ `litheness` 24×24 线性四宫格+菱形图标并全量加固 `lv-kit` 内联线性 SVG 防染黑；
- **跨机容灾、文档只读重建与 AI 隐私闸门**：首接 `lvSnapshotVault` 联合灾备快照（覆盖核心设置与绑定锚点，Fail-Closed 指针校验 + 可取消空闲预热）、只读安全重建人物文档及全链路 `lvAiGate` 隐私闸门；
- **移动端 `390×844` 2×2 快捷卡与发布校验**：优化移动端首屏 `2×2` 快捷卡排布与触控交互，升级版本号至 `0.7.17` 并同步中英文 README 与 `package.zip.sha256`。

## v0.7.16 - 2026-11-27

### 石墨雾灰扁平重构、30 天回收站批量删防误伤与多轮走查盲区清零
- **石墨雾灰扁平界面重塑**：重构联系人概览、名册列表与仪表盘层级，全面对齐 Graphite Mist 家族像素与深浅主题对比度；
- **批量移入 30 天回收站与输入态安全加固**：批量移除统一接入 30 天可恢复回收站机制；加固 IME 输入法回车拦截、跨页签备注草稿防覆盖、久未联系内联快记聚焦与 Esc 关闭守卫；
- **走查盲区清零与公共底座合龙**：修复空天数显示、`390×844` 移动端 KPI 与卡片触控区适配，同步 `lv-kit` 零 Protyle DOM 残留治理及 Batch 1 A1–A4 规范。

## v0.7.15 - 2026-11-26

### 全生态大重构正式里程碑发布 (Milestone Release)
- **正式版本号晋级与集市对齐**：版本号晋级至 `v0.7.15`，同步更新中英文 `README` 与 `package.zip.sha256` 校验锁，确保思源官方集市用户顺利接收升级；
- **全页配色重塑与 WCAG AA 高对比度**：桌面与移动端全面升级为清爽中性白灰/深炭灰表面层级与全容器作用域，5 套主题明暗实心主按钮全部实测达标（≥ 4.5:1），修复暗色关闭守卫/确认遮罩（`.lvct-overlay`）为深炭通透零泛白，修复移动端搜索框挤压；
- **三大共享中枢与 `#### 🐴 小驴记录` 四级折叠日记区**：深度融合小驴罗盘（顶栏直达人脉主页）、全生态 AI 路由、块助手 1–8 原生底座与自定义双击触发、统一通知/活动总线及联合灾备；日记互动写入严格锁定 `#### 🐴 小驴记录` 四级折叠区与 LifeLog 撤销闭环；
- **块助手零 DOM 侵入与删块瞬时隐身**：同步最新公共底座，块助手胶囊与菜单严格挂载于编辑器外部独立悬浮层（Zero-Touch 零篡改编辑器 DOM），删块、退格与合并瞬间立即隐身并防正文 HTML 污染；
- **统一 AI 等待与取消体验 (`.lv-ai-thinking`)**：AI 辅助功能接入可取消渐进思考卡片与友善笔记来源提示；
- **重复人物合并主次切换与农历/省市区联动**：字段级安全合并支持一键切换主次人物；内置百年农历换算与常住地/籍贯省市区三级联动；
- **60fps 极速性能与发版加固**：严格 0 `:has(`、0 `:root` 泄露与 0 `blur(>=15px)`，O(1) 文档切换过滤与冷启延后自愈。

## v0.7.14 - 2026-11-23
- 文档切换快速过滤：引入内存 Set O(1) 判定，减少非联系人普通文档切换时的 SQL 探测；
- 自愈与默认组织初始化延后：移至首屏就绪后异步触发，降低冷启阶段竞争；
- 卸载守卫与回归测试：覆盖已测卸载场景的异步回写拦截，新增启动优化回归测试；同步合入本周期工作区已验收功能改进与修复。

## v0.7.13（2026-11-17）

### 性能调优、日记防冲突归宿统一与设置规范化 (Performance, Sync Hardening & Settings UX)
- **日记探测与空参容错加固**：`findDailyNoteDocument` 容忍空 `notebookId` 参数，平滑回退至全库日记只读探测，彻底消除历史版本可能抛出块 ID 非法异常阻断日记写入的隐患；
- **日记创建接口兼容原生默认机制**：`createDailyNote` 接口支持缺省参数，未指定笔记本时自动调用思源原生默认日记创建逻辑，排除 `hpath` 冲突副本；
- **设置页 UX 与设计系统对齐**：按照 `$ui-checker` 47 项标准梳理设置页面，修复 Svelte 5 虚拟滚动与标签页键盘焦点流转，增强深色模式视觉反差；
- **公共基础设施定时器与待机能耗优化**：全生态公共保活定时器轻量化，大幅降低打字与后台运行时的无谓唤醒。

## v0.7.12（2026-11-15）

### 体验升级与生态罗盘中枢 (Experience & Launchpad)
- **罗盘中枢顶栏常驻与防横跳**：消除思源 3.8.x 内置重排对顶栏中枢的推挤干扰，彻底根除启动期图标在左侧与右侧反复横跳拉锯；
- **单插件罗盘中枢直达**：单插件环境下依然稳定常驻罗盘中枢，直接进入全功能弹射坞（含 LifeLog 随手记、人脉待跟进、OmniSearch 等）；
- **全生态通知治理与长效免打扰**：新版本升级提示显式高可见微胶囊呈现，重复通知原位折叠（×N）；长效免打扰（未来3天/未来一周）跨会话跨重启严格静音；
- **移动端与窄屏体验优化**：联系人卡片与交往记录弹窗在 390×844 视口下横向零溢出，触控手势响应更为平滑。

## v0.7.11（2026-11-13）

### 全生态基础设施与交互打磨 (Ecosystem & Quality)
- **罗盘启动防抖与顶栏对齐**：桌面罗盘与思源 3.8.x 顶栏 #barMore 严格对齐，重定位添加 600ms 速率保护与 250ms 被动重构节流，根除宿主与插件顶栏回流拉锯闪烁；
- **LifeLog 照片流与原子多块撤销**：LifeLog 记事支持粘贴或上传图片，Canvas 自动压缩（最长边 1600px，JPEG 0.85）并安全存入 /assets/ 目录；支持文本行与图片块一键原子回滚；
- **全生态双向灾备闭环**：新增全生态联合恢复弹窗（openEcosystemRestoreDialog），支持导入历史备份 JSON 预览多插件数据项并安全覆盖恢复；
- **单例全局通知总线**：8 仓 MutationObserver 汇聚为全局单例总线，DOM 监听开销降低 8 倍；
- **移动端全面去电脑化**：剔除桌面端快捷键指示，换用触控手势语义（点按、长按屏幕粘贴、点「保存」入库）。

## v0.7.10（2026-11-12）

### 思源 3.8.10+ 原生特性适配与交互打磨
- **原生资源库头像选取（Issue #21115）**：联系人详情头像支持左键本地上传，右键或点击「资源库」按钮直接唤出原生文件选择器（`openNativeAssetPicker`）；
- **全域头像 URL 解析加固（`resolveAvatarUrl`）**：无缝支持相对资产路径（`assets/...`）与 DataURL，名册卡片、仪表盘、纪念日大盘与回收站全量对齐；
- **原生文档树上下文菜单（Issue #21219）**：关系图谱侧边抽屉、悬浮卡片与组织机构文档支持右键呼出思源原生文档树菜单；
- **半角斜杠标题防截断（`safeDocTitleFromHPath`）**：交往回顾与行程助手生成文档标题安全保留斜杠并剔除富文本标签。

### 修复 (Fixed)
- **输入法合成期误触**：全部 16 处输入提交/导航处理器（双端搜索框、人物速选器、别名、关系称谓、随手记、组织重命名、详情页七类输入等）在拼音候选合成期整体让路，Enter 确认选字不再误触发搜索提交、新建弹窗或保存拼音半成品（16 处修复已固化为回归契约）；
- **键盘可达性闭环**：侧栏互动时间线条目、关系雷达节点、头像上传、组织卡片四处 `role=button` 元素补齐 Enter/Space 激活（此前键盘用户完全无法触达）；
- **关系图谱图例读屏播报**：图例筛选项补齐 `aria-pressed` 按压状态。

### 无障碍与移动端体验 (A11y & Mobile)
- **移动端工作台留白修正**：底部留白对齐 64px 导航 + iOS 安全区（原为失效的 96px 死值，消除约 20px 空白）；
- **桌面端悬停反馈**：折叠区、徽章胶囊与页签按钮增加 hover 高亮（触屏不残留悬停态）；
- **滚动监听降负**：仪表盘/纪念日列表滚动与视口监听改用 passive，头像列表图片懒加载；
- **全生态回归契约护航**：固化 16 处 IME 守卫与全生态剪贴板写入防御覆盖契约测试。

## v0.7.9（2026-11-10 · GitHub 组织迁移版）

## [0.7.8] — 2026-11-04

小驴全生态统一协同与通知降噪系统、内核写锁排队加固、日记双向撤销闭环与穿透搜索版本。

### 新增（Added）
- **全生态统一协同与通知降噪系统（`src/libs/lv-notice-kit.ts`）**：
  - **渐进降噪统一通知（`lvNotify`）**：四级防打扰设计（原位微动效 -> 瞬时微胶囊 -> 交互卡片 -> 静默入库），互动记录、关联关系建立与解绑全量接入携带 5 秒「撤销」动作的微胶囊反馈，稍后提醒与今日免打扰机制杜绝通知轰炸；
  - **小驴罗盘极速弹射坞（`lvLaunchpad`）**：注册人脉极速入口与「快速记录一次人际互动」、「会前30秒关系档案速览卡」、「新建联系人与圈层标签」、「查看近期需要联络预警名单」四项二级行动，携带实时待跟进人数角标；
  - **全局万物穿透搜索（`lvOmnisearch`）**：注册联系人姓名/圈层标签/别名/电话、互动记录全文及组织机构跨插件秒级检索切面，带 1000ms 超时熔断保护与点击直达思源文档；
  - **全生态联合灾备总线（`lvBackup`）**：接入一键联合灾备契约（`dumpData` & `restoreData`），实现 24 模块数据无损转储与一键恢复；
  - **后台主时钟（`lvTicker`）与节电模式**：对齐 10s 微节拍与每小时巡检，失焦/后台自动降频至 60s 节电，跨日 00:00 精准广播；
  - **统一 AI 网关（`lvAi`）**：智能提炼联系人档案支持生态共享 API Key 与模型配置，异常时无缝优雅降级至思源原生 AI。

### 修复（Fixed）
- **文档排队写锁内存泄漏与内核防冲（`src/libs/lv-notice-kit.ts` & `src/services/doc-section.ts`）**：彻底修复 `withDocLock` 任务完成后未正确清理 Map 键的内存泄漏；将人脉基本资料、跟进任务、人情账目、重要纪念日及相关人双向投影全量纳入 `withDocLock` 互斥保护，杜绝并发写入引起的思源内核 `document is locked` 冲突。
- **日记双向撤销全链路闭环（`src/components/people/QuickRecordDialog.svelte`）**：修复快捷记互动弹窗未携带 `eventId` 导致撤销时无法清理日记对应行的缺陷。
- **大盘下钻与弹窗防御（`src/components/dashboard/PreMeetingHubDialog.svelte` & `CoolingRadarDialog.svelte`）**：会前速查与降温预警补齐回调入参保护，直达人物画像与思源原生文档。

## [0.7.7] — 2026-11-02

思源原生文档与日记双向同步闭环、小驴生态联邦互联深化、图谱微交互多粒度演化与全栈隔离 E2E 验收版本。

### 新增（Added）
- **思源笔记原生文档深度联动全域闭环**：原生块引双向贯通 `((docId '姓名'))`；组织文档受控档案 `custom-lvct-org-dossier`；每日日记行级双向同步；全局别名映射到原生 `alias` 属性；大事记纪要导出；组织部门联动。
- **小驴生态联邦互联深化**：快门全局人脉指令（`rm`、`rm+`）；闪卡一键直通制卡；管家日历双向同步；雷切桌面小组件增强。
- **关系图谱微交互与多粒度时间演化**：4 种经典拓扑布局模式（`cose`、`concentric`、`breadthfirst`、`circle`）；多粒度时间演化切片（年/月/日）；邻居聚光与发光路径；节点轻量动作岛。

### 优化（Changed）
- 导航吸顶粘性跟随、字体紧凑阶梯收敛至 10.5px/11.5px、150% 缩放与 390px 窄视口零横向溢出。

## [0.7.6] — 2026-11-01

多通讯条目系统、实体名片档案与全站头像多入口全量贯通版本。

思源笔记原生文档深度联动一期（P0）与常驻隔离浏览器实测体验环境版本。

### 新增（Added）
- **隔离常驻网页预览机制（`pnpm preview:isolated` & `scripts/e2e/e2e-isolated.mjs --keep`）**：支持将隔离思源内核工作区放置于独立隔离目录（如 `../小驴人脉-isolated-preview`），启动并常驻运行中文思源桌面网页（`http://127.0.0.1:43920/stage/build/desktop/`），严格避开日常库端口（`6806`）与小驴管家端口（`43919`），内置样例数据，供用户在宿主浏览器随时体验与交互走查。
- **全链路自动增量文档镜像调度器（`src/services/doc-mirror.ts`）**：监听名册、互动、账本、纪念日变更，在后台 800ms 防抖更新对应人物文档受控区块；自动感知活跃编辑器键盘输入并在打字期间推迟 3 秒同步，零抢光标、零清撤销栈，内容未变 0 次写入，彻底告别手动点击“同步档案到正文”。
- **人物别名直通思源原生 `alias` 属性（`src/services/person-aliases.ts`）**：在增删人物别名时自动同步写入人物文档根块的原生 `alias` 属性，打通思源全局 `Ctrl+P` 别名搜索与 `((` 别名双链引用补全。

### 优化（Changed）
- **补充资料去裸 JSON 化（`src/domain/person-fields.ts` & `src/api/person-fields.ts`）**：将 `custom-lvct-person-fields` 升级为人类可读的两层 Markdown 分组列表（`## 补充资料\n- **分组**\n  - 条目：值`），在思源 Protyle 阅读时排版精致无裸 JSON 乱码，且 100% 兼容无损读取存量 JSON 块。
- **清理待办跟进双轨重复块（`src/services/doc-section.ts`）**：移除原静态 `## 待办跟进` 冗余超级块，人物文档全量统一归口到带 `custom-lvct-followup` 的原生可勾选任务列表块，解决同一事项重复两遍的问题。

## [0.7.4] — 2026-10-31

真实思源桌面宿主（v3.8.9）+ 真实 Chrome 浏览器二轮全界面、按钮与跨弹窗交互链路梳理修复版本（`pnpm e2e:isolated` 扩容至 9 大真机验收环节）。

### 修复（Fixed）
- **文档浮动档案条与独立编辑弹窗回调补齐及冷启动队列（`src/panels/person-panel.ts`、`src/index.ts` & `src/libs/data-events.ts`）**：统一封装 `openPersonEditDialog` 注入完整组织归属、关系称谓回调与 `emitDataChanged` 广播；新增 `requestWorkbenchNavigation` 冷启动队列，解决工作台未打开时点击组织/城市档案条丢失跳转事件的问题，并使城市档案条「行程规划」直开城市与行程助手弹窗；`QuickRecordDialog` 随路写事实改为等待落盘并具备防重复记互动幂等保护。
- **首页活动大盘新建直达与年度活跃热力图点击下钻（`DashboardView.svelte` & `activity-heatmap.ts`）**：修复首页群体活动大盘点击「记录新活动」仅切页不弹窗的断链；为热力图每日节点补齐 `personDocIds` 并接入点击下钻互动联系人与详情。
- **共同机构潜在关联推荐与详情状态闭环（`connections-discovery.ts`、`relations.ts` & `PersonDetail.svelte`）**：移除将普通分组（如“朋友”）误判为共同机构的缺陷，接入 `org-membership.json` 与 `commonOrgs` 真实机构归属；礼物点子「转入账本」自动防重并原地刷新往来账本；手动「同步档案到正文」开启严格错误透传；首页潜在关联弹窗区分读取失败与正常空态。
- **右侧速览栏删人即时清理与确认框统一（`Workbench.svelte` & `confirmDialog`）**：删除或外部变更联系人时同步清空/刷新右侧 `ContextPanel`，消除已删人物残留；全站剩余 7 处原生 `window.confirm` 统一收口至 `confirmDialog`。
- **宿主窄分栏/150% 缩放零溢出、新建弹窗主按钮吸底与令牌校准（`src/index.scss` 等）**：修复思源左侧文档树/右侧速览并存时首页统计卡与热力图网格横向溢出、150% 系统缩放（等效 `853×533`）与 `390px` 窄视口下名册工具栏/底部导航截断；新建/编辑联系人弹窗底部主操作栏吸底固定（125%/150% 缩放首屏直达「创建联系人」）；清理 5 个组件的未定义 `--b3-theme-*` 变量、双图标重叠（`粘贴并识别` / `本周日程视窗`）及无标签输入框 `aria-label`。

## [0.7.3] — 2026-10-31

真实隔离思源内核（v3.8.9）+ 真实 Chrome 桌面浏览器全栈实测加固版本（`pnpm e2e:isolated`）：修复 5 个仅在真实思源宿主/真内核运行期暴露的阻塞性缺陷。

### 新增（Added）
- **一键隔离全栈真内核 + 真浏览器验收命令（`pnpm e2e:isolated` & `scripts/e2e/e2e-isolated.mjs`）**：在独立临时工作区与随机端口启动真实思源内核 + 真实 Chrome 思源桌面网页，串联 11 步内核服务与重启回读、多窗口跨页同步，以及中文 1280×900 向导初始化、建档、名册几何、文档忌口红线 SQL 落盘、互动就地修改、整页刷新持久化与会前速查下钻全流程，并自动输出真实桌面截图至 `output/e2e-isolated/`。

### 修复（Fixed）
- **真实思源宿主 `fetchPost` 吞掉 `code: -1` 导致 10 秒假超时（`src/api/client.ts`）**：实证思源桌面端 `fetchPost` 在内核返回 `code === -1` 时弹提示后直接短路、不触发 `cb` 与 `failCallback`；真实宿主环境切换为 `fetchSyncPost(route, body, undefined, false)`，毫秒级原样返回内核错误码与消息。
- **思源 3.8.9 多级路径 `createDocWithMd` 持续报 `document metadata is not ready`（`src/api/client.ts`）**：首次在空笔记本创建 `/<笔记本>/<联系人>` 或 `/组织/<机构>` 等多级文档时，自动按需逐级补建缺失父路径并刷新事务后重试，消除 3.8.9 建档阻塞。
- **人物文档多段受控区块被思源 Lute 拆分产生孤立标题与校验失败（`src/api/blocks.ts` & `src/services/doc-section.ts`）**：`谈资与关键事实`、`往来记录` 等含标题+列表的多段 Markdown 自动封装为思源原生超级块 `{{{row ... }}}`（`type="s"` 单一原子块），实现原地原子更新且零孤立标题残留。
- **详情页后台刷新冲掉别名输入草稿及读锁吞掉页签切换（`PersonDetail.svelte`、`PersonAliases.svelte` & `RelationshipLabels.svelte`）**：同人物后台刷新不再重置别名草稿、不再闪回跟进/备注骨架，且移除只读加载态对离开/切页守卫的锁定，记完互动可立即切到「互动」页签。
- **清理详情头部残留温度百分比与初始化失焦（`PersonDetail.svelte` & `src/index.ts`）**：移除详情标题行残留的 `score%` 显示；初始化新建笔记本抢走页签焦点时自动切回工作台页签。

## [0.7.2] — 2026-10-31

主线收敛与核心闭环加固版本（D-0040）：聚焦「查人 → 会前回顾 → 记一笔 → 下次联系」唯一主线，补齐互动就地修改、将喜好与忌口红线统一沉淀进人物文档事实段、清除无数据依据的评分面板，并将名册、人物详情与首页收敛到一屏可用。

### 新增（Added）
- **互动记录就地编辑（`interactions.ts` & `PersonDetail.svelte`）**：支持直接修改已记录互动的日期、类型与备注内容；在单个存储锁内墓碑旧事件并追加修正事件，保留来源与场合标识（`externalRef`），同步更新人物文档往来区块并接入未保存离开守卫，旧备份合并不会复活修改前内容。
- **人物文档事实段原生支持忌口红线并打通会前速查（`doc-section.ts`、`pre-meeting-brief.ts` & `pre-meeting.ts`）**：「记住的事（偏好忌口与关键事实）」支持一键标记 `🚫 忌口红线`（写入人物文档 `custom-lvct-facts` 受控块），自动同步至详情头部微标签、会前 30 秒破冰速览与首页全库会前速查大盘。

### 修复（Fixed）
- **名册卡片窄容器挤压与首屏遮挡（`PersonCard.svelte`、`PeopleView.svelte` & `Workbench.svelte`）**：将卡片次级快捷按钮下移至页脚、收紧桌面工具栏 7 个低频管理按钮至「整理与导入」菜单、默认收起右侧空速览侧栏，消除姓名/生日被压成 46px 窄条及首屏看不全第一行卡片的问题。
- **人物文档事实读写异常不再静默覆盖（`services/doc-section.ts` & `PersonDetail.svelte`）**：移除 `loadPersonFactsFromDoc` / `savePersonFactsToDoc` 的静默吞错与空数组兜底，增加多受控块保护及详情页写入前基线核实，防止读取失败时误覆盖既有文档事实。
- **剪贴板假成功、右侧面板隐私遮罩与大盘下钻链路（`PersonDetail.svelte`、`ContextPanel.svelte` & `DashboardView.svelte`）**：清理详情页 4 处复制失败却提示已复制的假反馈；右侧上下文面板接入人物真实联系节奏与离席隐私盾电话/微信打码；修复首页大盘冷启动按 `memberDocIds` 下钻名册与直接打开人物详情的链路。

### 优化（Changed / Removed）
- **清除无数据依据评分并收敛至一屏（D-0040 R3/R4）**：移除详情页六维社交资产分、互惠指数分、生命周期阶段卡、重复联系节奏区块及温度百分比，将「记一笔互动 + 记住的事」提至概览首屏，低频扩展收进底部「更多资料与扩展记录」；移除首页「人脉连接状态极佳」横幅、生命周期合作率卡与空城市卡片，将「今日行动」提至首屏顶部并将低频统计走势默认折叠。

## [0.7.1] — 2026-10-31

标杆融合与全链路加固版本：融合开源 PRM 三大标杆（Monica / Twenty / Simple-PRM）核心体验，完成 24 模块全要素无损迁移包、重复联系人合并 19 项关联迁移、有向引荐边保真、时区统一与界面令牌校准。

### 新增（Added）
- **初识溯源与引荐人链路（`person-origin.ts` & `PersonDetail.svelte`）**：支持记录初识场合/时间、库内引荐人双向关联（在 Cytoscape 关系图谱中生成有向 `introducer` 虚线箭头边）与喜好忌口速记。
- **会前 30 秒破冰速览卡（`pre-meeting-brief.ts` & `PersonDetail.svelte`）**：在人物详情顶部提供可折叠速览卡，聚合上次互动、初识溯源、喜好忌口、禁忌雷区与共同熟人，支持一键复制完整备忘。
- **圈层联络周期预设与名册「待问候」筛选胶囊（`cadence.ts` & `PeopleView.svelte`）**：支持核心圈（14天）/熟人圈（30天）/合作圈（90天）/常青圈（180天）一键设定，名册提供「⌛ 待问候」与「❄️ 渐冷」温度筛选，支持向小驴管家输出逾期问候备忘。
- **Twenty 风格近一年月度互动分布图（`interactions.ts` & `PersonDetail.svelte`）**：在互动时间轴顶部展示近 12 个月互动次数分布柱状图与月峰值统计。
- **全要素 24 模块无损迁移覆盖（`migration-bundle.ts`）**：将 `person-origins.json` 纳入导出、预览与现状优先合并恢复，升级至 24 模块全覆盖。

### 修复（Fixed）
- **初识溯源首次空库保存与清空移除（`person-origin.ts` & `person-origins.ts`）**：修复全新工作区 `person-origins.json` 尚未创建（`null`）时首次保存抛出 `StoreIntegrityError` 的缺陷；支持清空三项内容后自动移除条目；补齐编辑态错误提示、外部刷新草稿保护与未保存关闭守卫。
- **关系图谱有向引荐边方向保真（`graph.ts`）**：修复 `orderGraph` 对有向 `introducer` 边执行无向字典序排序，导致当被引荐人 ID 小于引荐人 ID 时箭头与悬停说明颠倒的缺陷。
- **重复联系人合并补齐 3 类关联数据迁移（`duplicate-merge.ts`）**：合并联系人时新增迁移 `person-origins.json`（含全库第三人 `introducedByDocId` 自动重定向与防自环）、`person-relationship-labels.json` 与 `occasions.json` 出席人名单。
- **已保存视图枚举白名单与全仓本地时区统一（`saved-views.ts` & `date-key.ts`）**：为 `normalizeSavedViews` 补齐 `lifecycleStage` 与 `heatLevel` 白名单校验；清零全仓残留的 26 处 `new Date().toISOString().slice(0, 10)` UTC 切片，消除凌晨跨时区差一天偏差。
- **界面设计令牌与窄屏/高对比度适配（`index.scss` & `PeopleView.svelte`）**：修复名册星标与待问候胶囊误用不存在的 `--lvct-heat-*` 变量，对齐真实 `--lv-heat-cool` 与 `--lv-heat-cold` 令牌；补齐会前速览卡焦点环与窄屏折行；将 Twenty 月度互动分布柱对齐 `--lv-data-amber` 数据金令牌与 `forced-colors` 高对比度保护。

## [0.7.0] — 2026-10-30

里程碑版本：软删除回收站、群体活动大事记大盘、23模块全要素无损数据迁移包、高奢现代设计感知体系与全入口可用性闭环。

### 新增（Added）
- **名册软删除回收站抽屉（`TrashDrawer.svelte` & `PeopleView.svelte`）**：在联系人名册工具栏集成「🗑️ 回收站」直达入口；以列表卡片直观呈现被删除联系人的姓名、电话、分组及标签快照；实时倒计时剩余天数（`剩余 N 天`，临期3天红色预警）；单人一键精准恢复至数据库并即时同步名册；支持二次防误触确认的一键永久清空回收站。
- **群体活动与聚会大事记大盘中枢（`OccasionsHubDialog.svelte` & `DashboardView.svelte`）**：在首页与名册工具栏深度集成「🎪 群体活动」大盘；时光轴倒序排布所有会议研讨、聚餐宴请、婚礼庆典、聚会沙龙、差旅行程与行业峰会；顶部呈现活动总数、累计参会人次、本年场次与关联笔记数；支持按活动类型筛选与关键词检索；头像胶囊一键「名册下钻」在名册中精准筛选参会好友。
- **全系统 23 模块无损数据迁移包（`migration-bundle.ts`）**：将迁移覆盖从 15 模块扩充至全量 23 个自管模块，实现全要素等价往返（Round-trip Equivalence）、无损备份、现状优先合并与旧版包向后兼容。
- **关系图谱核心枢纽与跨界桥梁人拓扑分析（`NetworkHubsModal.svelte`）**：挖掘超级连接者与跨圈层引荐人，提供跨圈标签路径展示与一键画布居中定位。
- **会客拜访行程备忘与行前准备清单（`PersonItinerary.svelte`）**：倒计时动态胶囊、行前核验复选清单与一键转正式交往记录。
- **重要周年纪念日与里程碑大盘中枢（`AnniversariesHubDialog.svelte`）**：整周年高亮提醒、温润贺词填入草稿与全量 RFC 5545 `.ics` 日历导出。
- **双向承诺与信诺履约本（`PersonPromisesLedger.svelte`）**：双向信诺对账与履约率统计。
- **核心社交偏好与红线禁忌速览微标签绶带（`PersonSocialPreferences.svelte`）**：饮食喜好与茶酒忌口红线高光警示。
- **交往历程编年史长卷（`PersonMilestonesTimeline.svelte`）**：纵向发光轨道人生长卷与思源实体笔记沉淀。
- **交往互惠与双向平衡透视（`PersonReciprocityCard.svelte`）**：双向付出天平比例条与综合互惠指数推导。
- **拼音首字母高命中词级缓存（`src/domain/pinyin.ts`）**：引入 2,000 条词级 LRU/FIFO 缓存，极大提升千人名册搜索吞吐。

### 变更（Changed）
- **高奢现代设计感知体系重塑**：
  - 以品牌色（H=22°）为基准推导极浅同相暖米白底（`#FAF8F6`）托纯白卡片（明度差 2.5%），纯靠多层复合漫反射外阴影浮起；
  - 两色严格分工：操作暖干邑橙（`#EA580C`）专职按钮与导航，向阳数据金（`#D97706` / `#FBBF24`）专职连续打卡、热力与成长数据；
  - 形态语言大圆角化（卡片 16px，按钮、搜索与药丸标签全量 9999px 胶囊化）；
  - 嵌套容器圆角依外内差严格递减（12px/8px），消除内外同值；
  - 核心大盘主数据采用 34px/42px 加粗与 `tabular-nums` 等宽排版，形成近 4 倍字号阶梯落差；
  - 首页里程碑横幅重构为带主题色相近黑（`#1C1815`）重点深色对比块，右上角点缀三档明度圆润几何微光。
- **设置页提醒与联系节奏分区完善**：生日窗口、久未联系与宽限期选项补充系统默认值提示，新增「恢复默认阈值」一键重置路径。
- **名册与详情吸顶/吸底固定区划分**：核心操作栏与批量整理条全局固定，长列表滚动时操作不离屏。

### 修复（Fixed）
- **补齐宿主官方 `openSetting` 生命周期钩子**：修复思源插件管理列表点击小驴人脉设置齿轮无响应的问题，实现 1 步直达设置面板。
- **人物事实画像异常可恢复闭环**：修复底层读取超时或失败时静默显示为空白的问题，增加 `factsError` 状态与一键重试按钮。
- **实体文档属性安全保护**：清理闪卡文档、人脉周报、人情账簿、交往回顾与行程备忘等 6 处实体文档属性写入失败时的静默空 catch，增加降级观测与保护。
- **关系图谱 Canvas 暗色主题警告**：消除暗色下 Canvas 解析 `currentColor` 关键字的 20+ 条控制台警告，精准映射属性选择器。
- **选人器浮层冒泡防误关**：消除选人器点击触发时偶发被全局监听误关的时序问题。
- **同名组织标识消歧**：名册与下钻筛选中为同名组织自动附带稳定 ID 后缀 `…{docId.slice(-6)}`。

### 移除（Removed）
- 全面清理所有残留的旧式拟物化内阴影白边（`inset 0 1px 0`）与生硬灰实线描边。

验证：本地 `pnpm check` 0 errors / 0 warnings，全量单元测试 **1038/1038** 100% 通过；三套浏览器 UI 回归全绿（**529/529**）；`pnpm build` 与 `pnpm check:release` 全部通过。

重塑：联系人名册「待安顿联系人智能推荐与批量归纳整理抽屉」（Batch Tidy & Smart Categorization Drawer）

- **待安顿无序联系人挖掘与推断引擎**：`domain/unorganized-tidy.ts` 纯函数识别全库缺少分组、无标签或常驻城市未知的人脉；结合人物组织职位经历与现有分组库，智能推断建议分组（`suggestedGroup`）与推荐画像标签（`suggestedTags`），生成结构化整理计划（`TidyPlanItem`）。
- **名册待安顿抽屉与一键采纳批量保存闭环**：`TidyDrawer.svelte` 与 `PeopleView.svelte` 在操作区集成「待安顿整理」入口（带动态数量标徽）；抽屉清晰列出待安顿条目与推荐卡，支持单个点选采纳与「⚡ 一键采纳全部推荐」，一键批量落盘更新至 Attribute View 数据库单元格。

验证：`pnpm check` 0/0、单测 1027/1027 绿灯、三套 E2E UI 回归各 526/526 全部通过、Release 门禁通过。

## [0.6.55] — 2026-10-29

重塑：联系人名册「多维导出带有 BOM 的 CSV 与复制 Markdown 花名册宽表」（CSV Exporter & Markdown Table Generator）

- **标准 CSV 导出与 Markdown 宽表序列化**：`domain/csv-contacts.ts` 新增 `exportContactsToCsv` 与 `exportContactsToMarkdownTable`；遵循 RFC 4180 规范，字段包含逗号/换行时严格双引号转义；输出首字节自动附加 UTF-8 BOM（`\uFEFF`），彻底解决 Excel / WPS 打开中文花名册乱码痛点；提供排版规整的 Markdown 宽表生成。
- **名册批量栏双通道导出与即时反馈**：`PeopleView.svelte` 批量操作栏新增「导出 CSV」与「复制表格」按钮；点击「导出 CSV」即刻下载 `.csv` 表格文件，点击「复制表格」一键将花名册复制至剪贴板并呈现“已复制 ✓”绿色反馈，无缝满足本地数据流通与笔记协同。

验证：`pnpm check` 0/0、单测 1024/1024 绿灯、三套 E2E UI 回归各 525/525 全部通过、Release 门禁通过。

## [0.6.54] — 2026-10-29

重塑：联系人详情页「协作项目状态流转与进度指示」（Project Progression & Status Lifecycle Tracker）

- **项目状态机与协作者过滤算法**：`domain/projects.ts` 新增 `PROJECT_STATUS_METAS`、`getProjectStatusMeta`、`getNextProjectStatus` 与 `filterOtherCollaborators` 纯函数；规范进行中（`active` / 🚀）、已结项（`completed` / ✅）与已归档（`archived` / 📦）三态循环流转。
- **详情页项目卡片状态切换与联动**：`PersonDetail.svelte` 与 `Workbench.svelte` 完整接线 `onUpdateProject`；在项目条目中呈现状态胶囊按钮，支持一键点击流转状态并即时保存至 `person-projects.json`，提升人脉协作深度管理效率。

验证：`pnpm check` 0/0、单测 1023/1023 绿灯、三套 E2E UI 回归各 524/524 全部通过、Release 门禁通过。

## [0.6.53] — 2026-10-29

重塑：联系人详情页「核心社交偏好与红线禁忌速览微标签」（Social Preferences Ribbon & Micro-Tags）

- **偏好微标签提取与红线优先级排序**：`domain/social-preferences.ts` 纯函数 `extractPreferenceMicroTags` 结构化提取人物的社交偏好；优先排布红线禁忌（`isTaboo` / 🚫），次级排布茶酒咖啡（☕）与饮食习惯（🍲），输出带图标、红线状态与紧凑文案的微标签数据（`SocialPreferenceMicroTag`）。
- **详情页头部微标签绶带展示**：`PersonDetail.svelte` 在人物头部姓名与元数据芯片下方紧凑呈现偏好微标签绶带；红线禁忌以高对比度警示色（`.is-taboo`）醒目渲染，茶酒与饮食偏好以精致胶囊呈现，在外出会客与日常就餐前无需滑动即可 1 秒洞悉关键偏好。

验证：`pnpm check` 0/0、单测 1022/1022 绿灯、三套 E2E UI 回归各 523/523 全部通过、Release 门禁通过。

## [0.6.52] — 2026-10-29

重塑：联系人名册「批量设置交往生命周期阶段与变迁历史追踪」（Batch Lifecycle Stage & Transition History）

- **批量生命周期演进算法与安全存储**：`domain/lifecycle-stage.ts` 与 `data/lifecycle-stage.ts` 新增 `batchUpdatePersonStages` 与 `batchUpdatePersonLifecycleStages`；在单个 Web Lock 临界区内一次性为多位已选联系人原子更新阶段，并各自追加变迁说明历史（`history`），写后回读双重校验。
- **名册批量操作栏与阶段调整弹窗**：`PeopleView.svelte` 批量操作栏新增「设交往阶段」按钮；`BatchLifecycleStageModal.svelte` 弹窗支持一键将多选人脉（当前页或全部筛选）批量流转至目标阶段（初相识、常交流、共合作、核心挚友、沉睡维护）并附带可选备忘，更新后即时同步名册状态。

验证：`pnpm check` 0/0、单测 1021/1021 绿灯、三套 E2E UI 回归各 522/522 全部通过、Release 门禁通过。

## [0.6.51] — 2026-10-29

重塑：联系人名册「关系温度多维交叉筛选与自定义视图持久化」（Relationship Heat Multi-Dimensional Filtering）

- **多维交叉筛选域与存储扩展**：`domain/people-filters.ts` 与 `domain/saved-views.ts` 扩展 `PeopleFilterState` 与 `SavedViewQuery` 支持关系温度分级过滤（`heatLevel`：温热、常温、微凉、渐冻、从未联系、已暂停）；纯函数 `applyPeopleFilters` 结合人物独立联系节奏（`cadences`）精准求值；生效条件行支持 `温度：{level}` 动态条件胶囊与单项点击清除。
- **名册更多筛选面板与视图联动**：`PeopleView.svelte` 更多筛选面板新增关系温度分级下拉选择；与生命周期阶段、地域城市、工作单位、分组及标签形成深度交叉多维矩阵，并支持持久化保存至常用自定义视图。

验证：`pnpm check` 0/0、单测 1020/1020 绿灯、三套 E2E UI 回归各 521/521 全部通过、Release 门禁通过。

## [0.6.50] — 2026-10-29

重塑：联系人详情页「周年纪念里程碑提醒挂件与温情祝贺流」（Anniversary Milestones Banner & Congratulatory Flow）

- **重要纪念日里程碑提取与祝贺文案生成**：`domain/anniversary-milestones.ts` 纯函数计算联系人 14 天内及当天的相识相伴、合作结盟、结婚与特别纪念日；精准计算满 N 周年整年里程碑；根据纪念日分类与年限智能生成温润得体的个性化周年祝贺文案。
- **详情页里程碑挂件与一键填入草稿**：`AnniversaryMilestoneBanner.svelte` 与 `PersonDetail.svelte` 在人物概览顶部以醒目庆祝横幅呈现里程碑标题、整周年勋章与倒计时胶囊（“🎉 今天纪念日！” / “还有 N 天”）；提供一键「填入问候」直接写入互动备注草稿，以及一键复制问候语文本至剪贴板。

验证：`pnpm check` 0/0、单测 1019/1019 绿灯、三套 E2E UI 回归各 520/520 全部通过、Release 门禁通过。

## [0.6.49] — 2026-10-29

重塑：联系人详情页「交往互惠与双向平衡透视」（Mutual Reciprocity & Exchange Balance Audit）

- **双向互惠平衡评估模型**：`domain/reciprocity.ts` 纯函数综合双向信诺（我方承诺 vs 对方承诺）履约率、人情礼尚往来收支差额（应收/付出 vs 应付/受惠）与交往频次，测算 0–100 综合互惠指数；智能裁决均平互利（`balanced`）、付出偏多（`giver_heavy`）、受惠偏多（`receiver_heavy`）与初识浅交（`nascent`）四大平衡态势，输出针对性维系建议。
- **详情页互惠天平卡片与对账透视**：`PersonReciprocityCard.svelte` 与 `PersonDetail.svelte` 在概览页紧凑呈现双向付出天平比例条与三栏指标透视（双向信诺履约、人情往来净差额、互惠行动建议），直观辅助用户审视关系的长期健康度与对等性。

验证：`pnpm check` 0/0、单测 1017/1017 绿灯、三套 E2E UI 回归各 519/519 全部通过、Release 门禁通过。

## [0.6.48] — 2026-10-29

重塑：首页仪表盘「交往生命周期漏斗与转化看板」（Relationship Lifecycle Funnel & Stage Progression Console）

- **全库人脉生命周期漏斗算法**：`domain/lifecycle-funnel.ts` 纯函数统计初相识（`acquaintance`）、常交流（`connection`）、共合作（`collaboration`）、核心挚友（`close_ally`）与沉睡维护（`dormant`）五大阶段人数与百分比分布；自动计算深度合作与盟友率（`healthyMaturityRate`）并输出健康度洞察建议；`services/dashboard.ts` 整合全量生命周期存储计算漏斗报告。
- **漏斗看板卡片与即时穿透联动**：`LifecycleFunnelCard.svelte` 与 `DashboardView.svelte` 在人脉洞察控制台中呈现精致漏斗进度条；支持点击任意阶段行一键下钻至联系人名册（带筛选标签名与人物列表联动），实时掌控人际关系升温与价值共创态势。

验证：`pnpm check` 0/0、单测 1013/1013 绿灯、三套 E2E UI 回归各 518/518 全部通过、Release 门禁通过。

## [0.6.47] — 2026-10-29

重塑：关系网络图谱「核心枢纽与跨界桥梁人」拓扑分析（Network Hubs & Bridge Connectors Analysis）

- **图拓扑核心枢纽与跨圈桥梁算法**：`domain/network-hubs.ts` 纯函数计算全网络节点连接度、网络连接密度与邻接社群分布；精准挖掘具有广泛触达能力的超级连接者（`topHubs`），以及跨越 ≥2 个不同圈层（分组/地域）的跨界引荐桥梁人（`bridgeConnectors`），计算桥梁指数评分。
- **图谱枢纽分析看板与画布定位闭环**：`NetworkHubsModal.svelte` 与 `RelationGraph.svelte` 在关系图谱悬浮工具簇中新增「🌐 枢纽与桥梁分析」入口；弹窗呈现全网节点、总边数、跨圈引荐桥梁数与网络密度大盘指标；支持切换查看跨界桥梁人（展示跨越圈层标签路径）与超级连接者，提供一键「画布定位」与一键直达联系人画像。

验证：`pnpm check` 0/0、单测 1010/1010 绿灯、三套 E2E UI 回归各 517/517 全部通过、Release 门禁通过。

## [0.6.46] — 2026-10-29

重塑：联系人会客拜访行程备忘与行前准备清单系统（Meeting Itinerary & Visit Preparation Checklist）

- **会面行程域模型与存储层**：`domain/itineraries.ts` 与 `data/itineraries.ts` 结构化管理会见日期时间、会面地点、随行/参会人员、行前准备核对清单（`checklists`，如资料/样品/伴手礼）与补充备忘；数据由 Web Lock 锁保护存储于 `person-itineraries.json`；提供 `deriveInteractionFromItinerary` 纯函数一键派生正式交往互动事件。
- **详情页行程看板与交互闭环**：`PersonItinerary.svelte` 与 `PersonDetail.svelte` 呈现待赴约倒计时胶囊（“今天”、“N 天后”、“已逾期”）、交互式行前核验复选框与过滤工具栏；支持一键「履约并记互动」将拜访纪要预填入互动草稿并沉淀至时间线，支持一键「复制行程单 Markdown」供笔记协同。

验证：`pnpm check` 0/0、单测 1008/1008 绿灯、三套 E2E UI 回归各 516/516 全部通过、Release 门禁通过。

## [0.6.45] — 2026-10-29

重塑：首页仪表盘「关系降温预警与破冰重联中枢」（Relationship Cadence Cooling Radar & Reconnect Hub）

- **降温紧急度加权引擎**：`domain/cooling-radar.ts` 纯函数计算全库人脉关系温度，筛选并聚合微凉（`cool`）、渐冻（`cold`）与从未联系（`unknown`）的破冰候选；采用星标 VIP（+100）、深度疏远（+50）与逾期天数综合评分排序；`services/cooling-radar.ts` 纯本地汇编输出指标大盘。
- **降温预警与破冰重联弹窗**：`CoolingRadarDialog.svelte` 与 `DashboardView.svelte` 在人脉温度分布卡提供「🧊 降温预警」入口；弹窗呈现需破冰总数、星标降温、渐冻及微凉核心指标，支持按星标/渐冻/微凉分维筛选，直达人物画像与破冰行动。

验证：`pnpm check` 0/0、单测 1003/1003 绿灯、三套 E2E UI 回归各 515/515 全部通过、Release 门禁通过。

## [0.6.44] — 2026-10-29

重塑：互动备注场景化精选模板库与动态占位符变量插入器（Interaction Templates Rich Presets & Dynamic Variable Inserter）

- **多维动态占位符变量与高频场景预置**：`domain/interaction-templates.ts` 扩充模板占位符支持至 `{{姓名}}`、`{{日期}}`、`{{上次互动}}`、`{{公司}}`（`{{机构}}`）、`{{职位}}`、`{{城市}}`；扩充系统精选内置模板至 9 组高频交往场景（包含商务拜访、咖啡小聚、餐饮宴请、活动论坛、请教咨询、日常问候等）；新增 `insertPlaceholderToContent` 与 `getDefaultTemplates` 纯函数。
- **模板管理变量插入工具栏与一键恢复**：`TemplateManager.svelte` 升级提供变量快捷插入芯片工具栏（点击即插入占位符至光标位置）与「恢复精选预置模板」一键重置闭环；`PersonDetail.svelte` 在应用模板时无缝结合人物组织职位（`work[0]`）与常驻城市（`region`）进行真实上下文变量替换。

验证：`pnpm check` 0/0、单测 1000/1000 绿灯、三套 E2E UI 回归各 514/514 全部通过、Release 门禁通过。

## [0.6.43] — 2026-10-29

重塑：联系人多维画像标签智能建议与一键采纳系统（Persona Smart Tag Inference & Quick Adoption）

- **多维标签智能推断引擎**：`domain/tag-inference.ts` 纯函数分析联系人的组织职位、工作履历、城市地域、生活习性事实（`facts`）、会面谈资（`topics`）、自管社交偏好与雷区（`socialPreferences`）及交往信诺（`promises`），根据完备行业词根与关键词规则推断画像建议标签，并通过 `adoptSuggestedTags` 纯函数保证去重幂等采纳。
- **详情页建议标签云与极速采纳流转**：`PersonDetail.svelte` 在标签栏下方呈现「画像标签推断」建议标签云，支持单标签一键添加（`+ {tag}`）与全部标签批量采纳（`全部采纳 ({count})`），修改经由 `updateContactFields` 写入思源 Attribute View 数据库单元格并即时更新名册缓存。

验证：`pnpm check` 0/0、单测 997/997 绿灯、E2E UI 回归 513/513 全部通过、Release 门禁通过。

## [0.6.42] — 2026-10-29

重塑：首页仪表盘「会前备忘与偏好雷区大盘」（Dashboard Pre-Meeting Brief & Taboo Radar）

- **全景扫雷聚合引擎**：`domain/pre-meeting-hub.ts` 与 `services/pre-meeting.ts` 跨存储聚合全量联系人的红线禁忌（`taboos`）、饮食习惯偏好（`normalPreferences`）、待办承诺（`pendingPromises`）与谈资备忘（`topics`），支持全文本多维搜索与红线/待办过滤。
- **首页一键速查与雷区排查**：`PreMeetingHubDialog.svelte` 与 `DashboardView.svelte` 在今日行动区域提供「🛡️ 会前速查」入口，大盘呈现备忘覆盖人数、全库红线忌口总数与待办承诺，支持一键直达打开人物画像。

验证：`pnpm check` 0/0、单测 996/996 绿灯、E2E UI 回归 512/512 全部通过、Release 门禁通过。

## [0.6.41] — 2026-10-29

重塑：联系人自管社交偏好与交往忌口档案系统（Personal Social Preferences & Taboo Notes）

- **社交偏好与忌口域模型及存储层**：`domain/social-preferences.ts` 与 `data/social-preferences.ts` 结构化管理饮食偏好（`dietary`）、茶酒咖啡（`beverage`）、交往习惯（`habits`）以及敏感雷区（`taboos`）四大维度，支持高亮红线禁忌（`isTaboo`），数据由 Web Lock 锁保护存储。
- **详情页偏好卡片与简报智能联动**：`PersonSocialPreferences.svelte` 与 `PersonDetail.svelte` 支持即时增删与红线切换，并在生成会面准备简报时自动置顶汇编「社交偏好与交往忌口」小节。

验证：`pnpm check` 0/0、单测 994/994 绿灯、E2E UI 回归 511/511 全部通过、Release 门禁通过。

## [0.6.40] — 2026-10-29

重塑：人物视觉名片海报纯 SVG 渲染与多版式导出系统（Persona Visual Business Card & Social Poster Generator）

- **纯 SVG 矢量名片排版模型**：`domain/business-card.ts` 纯函数计算首字渐变头像徽标、姓名职称、联系方式、标签组、社交资产星级与阶段微标，适配品牌轻奢、极简雅白与曜石极夜三套主题，并支持横版（600x380）与立式海报（440x600）双重版式。
- **详情页名片海报弹窗与即时流转**：`BusinessCardModal.svelte` 与 `PersonDetail.svelte` 支持实时切换版式风格，提供一键「复制 SVG 代码」与一键「下载 SVG 名片」，满足社交引荐与笔记内嵌全场景。

验证：`pnpm check` 0/0、单测 991/991 绿灯、E2E UI 回归 510/510 全部通过、Release 门禁通过。

## [0.6.39] — 2026-10-29

重塑：人脉交往历程编年史一键复制 Markdown 全文（Copy Milestones Chronicle Markdown）

- **编年史 Markdown 极速流转**：`PersonMilestonesTimeline.svelte` 编年史工具栏新增「复制全文」按钮，一键将结构化分节的人脉编年史长卷复制到剪贴板，支持在邮件、聊天或外部报告中快捷引用。
- **状态提示与防抖保护**：点击后显示「已复制全文 ✓」绿色状态反馈并在 2 秒后自动复原，完善编年史实体文档沉淀与临时文本流通双通道。

验证：`pnpm check` 0/0、单测 985/985 绿灯、E2E UI 回归 509/509 全部通过、Release 门禁通过。

## [0.6.38] — 2026-10-29

重塑：人脉交往编年史里程碑实体文档一键沉淀（Export Milestones Journey to SiYuan Document）

- **编年史实体文档生成服务**：`domain/timeline-milestones.ts` 与 `services/milestones-doc.ts` 纯函数汇编全量里程碑按年份渲染标准 Markdown，归档至 `/人脉回顾/📜 人脉交往编年史 · 姓名`，附带原生块属性与双链引用。
- **长卷沉淀与直达联动**：`PersonMilestonesTimeline.svelte` 编年史工具栏新增「沉淀为编年史文档」与「打开编年史文档 ↗」快捷入口，直达思源主编辑器展开人生笔记书写。

验证：`pnpm check` 0/0、单测 985/985 绿灯、E2E UI 回归 508/508 全部通过、Release 门禁通过。

## [0.6.37] — 2026-10-29

重塑：联系人详情页「人脉交往回顾与里程碑时间轴长卷」（Comprehensive Contact Milestones & Lifetime Timeline）

- **交往里程碑汇聚引擎**：`domain/timeline-milestones.ts` 纯函数综合提取初次相识（`first_contact`）、生命周期阶段跃迁（`stage_advance`）、重要纪念日（`anniversary`）、已履约信诺（`promise_fulfilled`）与人情往来（`exchange`），按时间倒序排列并支持年份归组与类型过滤。
- **活动页双模切换与时间轴组件**：`PersonDetail.svelte` 活动页新增「往来明细流水」与「历程编年史长卷」子导航切换；`PersonMilestonesTimeline.svelte` 呈现带发光图标轨道的纵向编年史时间轴，生动串联一生交往大事记。

验证：`pnpm check` 0/0、单测 985/985 绿灯、E2E UI 回归 507/507 全部通过、Release 门禁通过。

## [0.6.36] — 2026-10-29

重塑：设置导出中心新增「全量重要日期与纪念日 iCal」导出面板（Global Calendar & Anniversaries Export Panel）

- **全量日历导出与安全关闭守门**：`SettingsView.svelte` 导出中心新增全量纪念日与日历 iCal 导出功能，全库联系人生日与纪念日一键打包导出为 `.ics` 标准文件；全面接入 `useCloseGuard` 挂起阻断，防止下载期间误关窗口。
- **状态通知与再次导出闭环**：结合 `StatusNotice` 反馈导出成功并提供“再次导出”动作，完善名册、互动、跟进与日历的多维数据导出矩阵。

验证：`pnpm check` 0/0、单测 985/985 绿灯、E2E UI 回归 506/506 全部通过、Release 门禁通过。

## [0.6.35] — 2026-10-29

重塑：联系人重要日期与纪念日导出为 iCalendar (.ics) 标准日历文件（Anniversaries & Milestones iCal Export）

- **RFC 5545 iCalendar 标准序列化模型**：`domain/ical-export.ts` 与 `services/ical.ts` 纯函数严格遵守 RFC 5545 规范（CRLF 换行、75 字节自动折行、特殊字符转义与 VEVENT 格式化），支持生日（公历/农历）与周年纪念日循环导出（`RRULE:FREQ=YEARLY`），自动排除免打扰项。
- **详情页纪念日区块导出与浏览器原生下载**：`PersonDetail.svelte` 纪念日卡片标题栏新增「导出 .ics 日历」按钮，一键生成标准日历文件并触发下载，支持无缝导入 Apple Calendar、Google Calendar、Outlook 及各端系统日历。

验证：`pnpm check` 0/0、单测 985/985 绿灯、E2E UI 回归 505/505 全部通过、Release 门禁通过。

## [0.6.34] — 2026-10-29

重塑：联系人自管闪念速记便签板（Person Quick Scratchpad & Ephemeral Memo Pinboard）

- **闪念速记域模型与存储层**：`domain/person-scratchpad.ts` 与 `data/person-scratchpad.ts` 纯函数支持闪念便笺卡片管理、置顶排序、多彩便签标签（暖黄/天蓝/青翠/浅紫/默认）与 Web Lock 锁保护存储。
- **详情页便签图板与一键转互动**：`PersonScratchpad.svelte` 呈现贴纸式随手记板，支持即时记录、置顶切换与删除；一键「转互动」无缝将便签内容填入互动备注输入框。

验证：`pnpm check` 0/0、单测 981/981 绿灯、E2E UI 回归 504/504 全部通过、Release 门禁通过。

## [0.6.33] — 2026-10-29

重塑：名册多维筛选支持「交往生命周期阶段」（Filter & Group Contacts by Lifecycle Stage）

- **生命周期阶段名册筛选引擎**：`domain/people-filters.ts` 与 `domain/saved-views.ts` 扩展 `lifecycleStage` 组合筛选能力，支持按初相识、常交流、共合作、核心挚友与沉睡维护进行过滤，未记录项安全回退为初相识。
- **名册高级筛选与条件胶囊流**：`PeopleView.svelte` 高级筛选浮层集成阶段选择器，生效条件行自动渲染阶段指示胶囊与一键单项清除。

验证：`pnpm check` 0/0、单测 977/977 绿灯、E2E UI 回归 503/503 全部通过、Release 门禁通过。

## [0.6.32] — 2026-10-29

重塑：联系人交往生命周期阶段与历程演进管理（Relationship Lifecycle Stages & Journey Progression）

- **五阶生命周期域模型与存储层**：`domain/lifecycle-stage.ts` 与 `data/lifecycle-stage.ts` 纯函数定义初相识、常交流、共合作、核心挚友与沉睡维护五阶演进模型，配套联络节奏建议，支持 Web Lock 锁保护存储。
- **阶段演进追踪组件与变迁时间线**：`RelationshipStageTracker.svelte` 呈现五阶横向步骤指示条、当前阶段指导建议、变更表单录入与可折叠历程演进时间线。

验证：`pnpm check` 0/0、单测 976/976 绿灯、E2E UI 回归 502/502 全部通过、Release 门禁通过。

## [0.6.31] — 2026-10-29

重塑：联系人会面全景准备简报实体文档沉淀与多维社交资产汇编（Comprehensive Meeting Briefing & Dossier Document Generator）

- **全维度会面简报模型扩充**：`domain/briefing-export.ts` 全量汇编六维社交资产评估（`socialRadar`）、家庭与亲属网络谱系（`kinships`）以及双向承诺约定（`promises`），并提供统一实体文档路径规则（`buildBriefingDocumentHpath`）。
- **实体简报文档生成与直达联动**：`services/briefing-doc.ts` 沉淀 `/会面简报/📝 会面准备简报 · 姓名（日期）` 实体文档；`PersonDetail.svelte` 导出会面简报窗口支持一键「沉淀为思源文档」与「在主编辑器中打开 ↗」。

验证：`pnpm check` 0/0、单测 972/972 绿灯、E2E UI 回归 501/501 全部通过、Release 门禁通过。

## [0.6.30] — 2026-10-28

重塑：联系人详情页「双向承诺与信诺履约本」（Mutual Promises & Commitments Tracker）

- **双向承诺与信诺全生命周期模型**：`domain/promises.ts` 与 `data/promises.ts` 纯函数区分“我承诺对方”与“对方承诺我”，管理待履约、已兑现、已失效三态及约定兑现日期，支持 Web Lock 锁保护存储。
- **信诺追踪本组件与互动联动**：`PersonPromisesLedger.svelte` 呈现待履约统计、履约兑现率、双重胶囊筛选与逾期高亮；一键标记兑现时自动联动填入互动草稿，无缝沉淀交往履约事实。

验证：`pnpm check` 0/0、单测 970/970 绿灯、E2E UI 回归 500/500 全部通过、Release 门禁通过。

## [0.6.29] — 2026-10-28

重塑：联系人详情页「家庭与重要亲属关系树谱」（Family & Kinship Relationship Tree）

- **多层级亲属网络模型**：`domain/kinship.ts` 与 `data/kinship.ts` 纯函数推算长辈、伴侣、同辈、子女与亲属 5 大层级，支持 Web Lock 锁保护存储。
- **家庭谱系树可视化组件**：`FamilyKinshipTree.svelte` 呈现亲属卡片、称谓标签、出生年与备忘，支持一键快捷添加与即时移除。

验证：`pnpm check` 0/0、单测 963/963 绿灯、E2E UI 回归 499/499 全部通过、Release 门禁通过。


## [0.6.28] — 2026-10-28

重塑：联系人全维度社交资本雷达图（Persona Social Capital Radar & Depth Metrics）

- **六维社交资产评估模型**：`domain/social-radar.ts` 纯函数 `computeSocialRadar` 综合活跃度、连接度、记忆度、履约度、交往频度与共同交集 6 大维度推算综合评级与多边形坐标。
- **详情页科技感雷达组件**：`SocialRadar.svelte` 呈现纯 SVG 雷达网、顶点悬停指标提示与社交层级徽章，自适应深浅主题。

验证：`pnpm check` 0/0、单测 961/961 绿灯、E2E UI 回归 498/498 全部通过、Release 门禁通过。


## [0.6.27] — 2026-10-28

重塑：全库人情礼尚往来大账本与实体账簿沉淀（Central Exchanges & Gifts Ledger Hub）

- **全库人情往来汇算**：`domain/exchanges-summary.ts` 纯函数 `computeExchangesSummary` 统计收支指标、待还礼/待答谢事项与全量记录明细。
- **人情账本抽屉与实体沉淀**：`ExchangesHubDialog.svelte` 呈现往来指标大盘，支持一键切换结清状态与一键沉淀 `/人情账本/🧧 人情礼尚往来大账簿` 实体文档。

验证：`pnpm check` 0/0、单测 959/959 绿灯、E2E UI 回归 497/497 全部通过、Release 门禁通过。


## [0.6.26] — 2026-10-28

重塑：名册多选批量制作思源复习闪卡包（Batch Flashcards Deck Generator）

- **多联系人批量闪卡汇编**：`domain/flashcards.ts` 纯函数 `buildBatchFlashcardsDocumentMarkdown` 批量提取选中联系人全要素画像，按章节组装标准思源 Riff 问答卡包。
- **名册批量栏一键生成与直达**：`PeopleView.svelte` 批量栏提供「制作复习闪卡」，自动创建 `/人脉闪卡/🎴 人脉记忆闪卡 · 某某组` 并支持一键打开复习文档。

验证：`pnpm check` 0/0、单测 958/958 绿灯、E2E UI 回归 496/496 全部通过、Release 门禁通过。


## [0.6.25] — 2026-10-28

重塑：关系图谱时间轴演化回放滑块与网络生长动画（Social Graph Timeline Slider & Growth Evolution）

- **图谱演化算法引擎**：`domain/graph.ts` 纯函数 `extractGraphTimeSpan` 与 `filterGraphByMaxYear` 按年份切片过滤节点与关联边并重算度数。
- **悬浮动态播放控制条**：`RelationGraph.svelte` 画布底端集成悬浮播放条，支持自动按年演化播放、年份滑块交互与全图重置。

验证：`pnpm check` 0/0、单测 957/957 绿灯、E2E UI 回归 495/495 全部通过、Release 门禁通过。


## [0.6.24] — 2026-10-28

重塑：人脉常识问答闪卡包生成与思源复习沉淀（Spaced Repetition Flashcard Deck Generator）

- **人脉闪卡提取引擎**：`domain/flashcards.ts` 纯函数 `buildPersonFlashcards` 提取资料、生日、偏好忌口、履历背景、观点与谈资，组装思源标准 Riff 语法。
- **详情页顶栏一键生成与直达**：`PersonDetail.svelte` 顶栏提供「复习闪卡 ↗」，自动创建 `/人脉闪卡/🎴 人脉记忆闪卡 · 某某某` 并支持主编辑器打开。

验证：`pnpm check` 0/0、单测 955/955 绿灯、E2E UI 回归 494/494 全部通过、Release 门禁通过。


## [0.6.23] — 2026-10-28

重塑：相关人面板「潜在交集伙伴与一度破冰引荐」（Co-occurrence & Mutual Ties Recommender）

- **单人交集与破冰引荐引擎**：`domain/connections-discovery.ts` 纯函数 `discoverPersonTies` 综合同场活动、共同机构与共同好友挖掘弱连接。
- **详情页潜在伙伴推荐卡片**：在相关人面板呈现潜在伙伴与多维度理由标签，提供「+ 建立关联」一键确认为正式双向关系。

验证：`pnpm check` 0/0、单测 953/953 绿灯、E2E UI 回归 493/493 全部通过、Release 门禁通过。


## [0.6.22] — 2026-10-28

重塑：年度人脉交往活跃热力图与打卡足迹（Annual Social Activity Heatmap & Streaks）

- **52周热力图挖掘引擎**：`domain/activity-heatmap.ts` 纯函数推算 52 周自然周矩阵，支持 5 档活跃度分级与当前/最长连击统计。
- **仪表盘交互式热力卡片**：`ActivityHeatmap.svelte` 呈现紧凑热力网格与月份/星期刻度，支持悬停互动明细与主题自适应。

验证：`pnpm check` 0/0、单测 952/952 绿灯、E2E UI 回归 492/492 全部通过、Release 门禁通过。


## [0.6.21] — 2026-10-28

重塑：周度人脉交往复盘与回顾实体文档生成（Weekly Social Review & Interaction Digest Doc Generator）

- **周度简报聚合引擎**：`domain/weekly-digest.ts` 纯函数推算 ISO 周区间，聚合本周交往事实、联系人双链纪要与带 `- [ ]` 的下周任务清单。
- **首页周日程滑轨一键沉淀**：周日程滑轨提供「沉淀周报 ↗」，生成 `/人脉周报/2026-Wxx 人脉交往周报` 并支持在主编辑器直达打开。

验证：`pnpm check` 0/0、单测 951/951 绿灯、E2E UI 回归 491/491 全部通过、Release 门禁通过。


## [0.6.20] — 2026-10-28

重塑：仪表盘「历史上的今天」时光记忆胶囊与社交破冰助手（On This Day Capsule & Icebreaker）

- **全库时光记忆挖掘引擎**：`domain/date-review.ts` 纯函数 `findGlobalOnThisDay` 提取往年今天互动交集，排除墓碑与当年，年数层次分明。
- **首页时光胶囊卡片**：展示往昔岁月徽章与当事回忆备注，提供「复制回忆」破冰问候文本与「问候破冰」一键直达。

验证：`pnpm check` 0/0、单测 949/949 绿灯、E2E UI 回归 490/490 全部通过、Release 门禁通过。


## [0.6.19] — 2026-10-28

重塑：互动沟通文本事实画像智能提炼（Fact & Quote Extraction Engine）

- **本地事实画像提炼引擎**：`domain/fact-extraction.ts` 纯函数智能提炼观点、喜好、背景与事实 4 大分类。
- **记互动一键提炼与结构化采纳**：记互动备注支持智能提炼事实条目预览、单项点选与「一键全部采纳」。

验证：`pnpm check` 0/0、单测 948/948 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.18] — 2026-10-28

重塑：单个联系人标准 vCard 3.0 / .vcf 名片导出与一键复制（Single Contact vCard Export）

- **单联系人 vCard 纯函数**：`domain/vcard.ts` 实现 `exportSinglePersonVcf`，全要素高保真序列化。
- **详情页一键导出与复制**：联系人详情页支持直接下载 `${姓名}.vcf` 文件（手机点击即存）与复制 vCard 文本。

验证：`pnpm check` 0/0、单测 945/945 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.17] — 2026-10-28

重塑：Cardhop 式自然语言快捷建档条（Cardhop-Style Instant Contact Input）

- **自然语言单行解析**：`domain/quick-fill.ts` 纯函数支持从混排文本自动提取姓名、电话、邮箱、微信与 `#标签`。
- **名册回车与快捷直建**：名册搜索框支持多要素智能感知、`[⚡ 快捷建档]` 与回车直接唤起预填草稿。

验证：`pnpm check` 0/0、单测 944/944 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.16] — 2026-10-28

重塑：局部社交关系网微雷达（Mini Relation Radar Topology）

- **局部人脉拓扑星系雷达图**：`domain/radar-topology.ts` 与 `MiniRelationRadar.svelte` 实现核心人物 1 度环形星系拓扑雷达。
- **平滑穿透与双模态切换**：点击雷达节点平滑穿透至好友档案，相关人 Tab 支持「📡 关系雷达」与「📋 清单」秒级切换。

验证：`pnpm check` 0/0、单测 943/943 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.15] — 2026-10-28

重塑：名片语义智能画像标签自动推断（Persona Tag Inference Engine）

- **本地智能画像标签推断引擎**：`domain/tag-inference.ts` 从职务背景、谈资喜好、组织与地域自动推断 `#行业/*`、`#偏好/*` 等多层级标签。
- **详情页与编辑弹窗一键采纳**：详情页智能呈现标签建议芯片，编辑弹窗支持单选点缀与「+ 采纳全部建议标签」一键批量添加。

验证：`pnpm check` 0/0、单测 940/940 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.14] — 2026-10-28

重塑：名片隐私保护盾设置项持久化与全渠道用户自主控制（Privacy Shield Preferences）

- **设置页隐私盾自由开关**：新增 `privacyShieldEnabled` 偏好（默认关闭），用户可在设置页自主决定是否开启。
- **全渠道直读或脱敏响应**：无需遮挡的用户保持清晰直读，需要防护的用户开启后支持 5 秒倒计时显形。

验证：`pnpm check` 0/0、单测 937/937 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.13] — 2026-10-28

重塑：离席隐私保护盾（Privacy Mask Shield）与社交衰减失联预警（Cooling Alert）

- **名片私密信息隐私保护盾**：详情页与图谱速查抽屉全面支持电话、微信、邮箱安全打码遮罩与 5 秒显形倒计时自动隐去。
- **社交衰减失联预警横幅**：关系渐冻降温时名片顶部自动展示「❄️ 关系已渐冻冷却」预警横幅并直达记互动破冰。

验证：`pnpm check` 0/0、单测 936/936 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.12] — 2026-10-28

重塑：Task Horizon（任务视界）去中心化点对点直连协同与名片反链穿透

- **Task Horizon 标准任务块注入**：创建跟进时自动向日记追加带 `custom-status`、`custom-priority`、`custom-completion-time` 与 `custom-remark` 的任务块。
- **名片反链穿透**：通过任务备注 `((personDocId '姓名名片'))` 反链，在 Task Horizon 中点击一秒直达人物画像。

验证：`pnpm check` 0/0、单测 932/932 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.11] — 2026-10-28

重塑：属性视图数据库字段全量“一键自动智能嗅探”（Smart Field Mapping）与建库自愈

- **全量字段智能嗅探引擎**：`domain/fields.ts` 实现 `isSemanticallyMatchingColumn`，覆盖 9 大字段与中英常见变体。
- **初始化与对账自愈**：扫描候选与初始化建库全面接入 `smartMatch`，设置页智能匹配增加即时匹配数量反馈。

验证：`pnpm check` 0/0、单测 931/931 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.10] — 2026-10-27

重塑：关系图谱桌面级键盘快捷控制（Graph Keyboard Shortcuts）与度数直跳

- **图谱键盘快捷控制**：支持 `+` / `-` 缩放，`0` 居中适应，`F` 全屏，`R` 重新布局，`1` / `2` 一度/二度关系直跳，`Esc` 退出抽屉。
- **操作簇快捷提示**：FAB 工具按钮增加快捷键提示标签，输入框内智能避让。

验证：`pnpm check` 0/0、单测 929/929 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.9] — 2026-10-27

重塑：仪表盘行动卡直达记互动、原因分类图标胶囊与潜在关联下钻互通

- **行动卡直达记互动**：行动卡更多菜单中「记一笔互动」自动直达互动时间轴视窗，一步到位。
- **原因分类图标微胶囊**：行动标签前置引入 🎂 生日、💍 纪念日、📌 跟进、💬 联络图标。
- **潜在关联下钻与名册定位**：发现面板支持点击人物查看详情与「名册定位」一键对比。

验证：`pnpm check` 0/0、单测 929/929 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.8] — 2026-10-27

重塑：关系图谱轻量速查抽屉直达记互动与常识闪卡快捷提炼

- **图谱速查抽屉直达记互动**：抽屉底部新增「记互动」快捷入口，点击直达人物交往时间流，心流不中断。
- **抽屉事实条目常识闪卡提炼**：抽屉内事实备忘新增微型「制成闪卡」按钮，一秒组装 Q&A 问答复制。

验证：`pnpm check` 0/0、单测 929/929 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.7] — 2026-10-27

重塑：联系人详情页记互动随路事实画像沉淀（Detail Note with Facts）

- **详情页记互动事实沉淀**：`PersonDetail` 记互动区域支持同时沉淀为社交画像事实开关与 4 大分类展开。
- **全渠道沉淀闭环**：档案条快捷弹窗、笔记捕获与详情页全渠道记互动均支持随路提炼长期画像。

验证：`pnpm check` 0/0、单测 929/929 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.6] — 2026-10-27

重塑：出差拜访与城市人脉探访实体文档一键沉淀（Trip Itinerary Doc Generator）

- **出差行程文档沉淀**：城市与行程助手增设「沉淀为行程文档 ↗」操作，根据行程场景一键在当前笔记本生成实体拜访文档。
- **任务复选框与人物双链**：自动汇聚常驻好友原生双链、机构与联系方式，并附带 `- [ ]` 原生任务复选框，支持一键在主编辑器打开。

验证：`pnpm check` 0/0、单测 929/929 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.5] — 2026-10-27

重塑：快捷记互动随路事实画像沉淀（Quick Record with Facts）与双向闭环

- **快捷记互动事实沉淀**：`QuickRecordDialog` 新增同时沉淀为社交画像事实开关与 4 大分类点选。
- **双向无缝流通**：单笔互动兼顾流水记录与长期画像沉淀，自动追加至人物文档 `custom-lvct-facts` 受控区块。

验证：`pnpm check` 0/0、单测 928/928 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.4] — 2026-10-27

重塑：气泡式交往互动时间轴（Dialogue Bubble Timeline）与微触感体验升维

- **气泡式交往时间轴**：将传统时间线节点升级为现代拟物对话气泡卡片，包含专属微图标徽章与自洽层次。
- **视觉层级与微动效**：日期、场合类型、来源出处与正文按视觉权重自然流转，完美自洽深浅色主题。

验证：`pnpm check` 0/0、单测 928/928 绿灯、E2E UI 回归全部通过、Release 门禁通过。


## [0.6.3] — 2026-10-27

重塑：复合斜杠命名原生支持（#19938）与地理位置字段契约扩充（#20325）

- **复合斜杠命名原生支持**：放开姓名中的斜杠限制，支持复合职位命名（如 `张三 / 某某科技CTO`），路径段通过 `sanitizeHPathSegment` 安全防裂。
- **原生地理字段契约扩充**：底层 `AvFieldType` 登记对接思源官方 `location` 控件，无缝兼容空间地理字段。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.6.2] — 2026-10-27

重塑：全仓 SQL 块 ID 防注入加固与 Issue #146 中枢统领排雷规范闭环

- **全仓 SQL 防注入加固**：拼入 SQL 前严格执行 `assertSafeBlockId` 正则校验与 `escapeSqlString` 转义。
- **Issue #146 统领排雷闭环**：`plugin.json` 关键词补全、跨插件事件纠偏、移动端 `visualViewport` 软键盘避让等指标全量达标。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.6.1] — 2026-10-27

重塑：笔记人员捕获事实随路沉淀（Capture with Facts）与双向闭环沉淀

- **捕获事实随路沉淀**：从笔记捕获人脉支持输入观点、喜好、背景、事实，一键追加到所有参与人员文档受控区块。
- **思源双链出处闭环**：沉淀事实自动携带 `siyuan://blocks/{docId}` 原生链接，出处透明可查。
- **状态自证与向导增强**：向导完成屏即时呈现沉淀事实人数统计。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.6.0] — 2026-10-27

里程碑大版本：小驴全生态超级联邦、人脉常识闪卡互通与知识沉淀里程碑

- **全生态超级服务桥与渐进学习流通**：window.LvContacts 新增 appendFact 与 getFacts 协议能力，全面打通与小驴拾遗（观点渐进归档）与小驴闪卡（常识记忆 FSRS 复习）的互通闭环。
- **人脉常识闪卡一键生成**：在事实卡片增设「✨ 一键制成常识闪卡」，一秒生成标准 Q&A 问答文本，推入复习防遗忘。
- **集聚 6.0 时代全景基座**：包含交互式图例过滤、320px 节点抽屉、城市受控刷新、5 大主题色彩方案、vCard 全要素保真、潜在关联挖掘与交往回顾实体文档沉淀。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.99] — 2026-10-27

重塑：人脉交往周期回顾思源实体文档沉淀（Review Doc Generator）与仪式感复盘

- **交往回顾实体文档沉淀**：一键在当前笔记本生成《人脉交往回顾》思源实体文档，承载统计概览、深交人脉与互动流水。
- **思源双链深度咬合**：回顾文档内人物自带 `siyuan://blocks/` 原生双链，生成后支持直达主编辑器浏览。
- **全要素仪式感**：支持本周、本月、自定义区间复盘，数据与思源笔记彻底融为一体。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.98] — 2026-10-27

重塑：潜在人脉关联智能挖掘（Potential Connection Discovery）与一键双向建链

- **潜在关联挖掘算法**：基于同场活动与共同组织计算亲密权重分，自动发现未建链人物对。
- **仪表盘交互面板**：增设「✨ 潜在关联发现」动作徽标，支持专属面板一键双向建链。
- **思源双向双链闭环**：建链自动在双方人物文档追加原生双链，并同步更新属性视图数据库与图谱。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.97] — 2026-10-27

重塑：vCard 通讯录全要素双向高保真互通（微信、常驻城市、组织与职务）

- **vCard 3.0 全要素保真**：序列化与解析全面支持微信号（`X-WECHAT`）、常驻城市（`ADR`）、组织机构与职务。
- **手机系统通讯录完美识别**：导出的 .vcf 导入手机通讯录时城市、微信与头衔全量呈现，打破数据隔离。
- **服务层无感映射**：exportVcfText 自动融合名册、职务与地域提炼数据。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.96] — 2026-10-27

重塑：多主题色彩方案系统（Theme Color Schemes）与全景色调随心切换

- **5 大高阶主题色彩**：打造暖干邑橙、生机翡翠、深海蔚蓝、极光紫罗兰与暗金落叶 5 大色调体系。
- **设置页即时调色盘**：在通用偏好提供色盘交互，点击秒级实时换肤预览并持久化保存。
- **设计令牌全景联动**：基于 `[data-lvct-theme]` 驱动底层令牌，全局微浮雕、阴影与色阶自洽无缝适配。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.95] — 2026-10-27

重塑：人物谈资与事实画像（Quotes & Facts）受控区块与图谱即时备忘流

- **谈资与关键事实受控区块**：新增 `custom-lvct-facts` 受控标记，支持见解、喜好、背景、事实 4 大分类与出处记录。
- **详情页交互卡片**：PersonDetail 支持谈资胶囊点选、一键添加与删除。
- **图谱抽屉即时速览**：Node Quick Drawer 即时投影关键事实，全景会前谈资一目了然。

验证：`pnpm check` 0/0、单测全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.94] — 2026-10-27

重塑：全生态设计令牌色阶深度收敛、全规范闭环与第三方主题高对比度自洽

- **Issue #135 专项闭环**：8 大统领排雷规范全量验收落地，正向关闭 Issue #135。
- **设计令牌色阶深度收敛**：收敛卡片、渐变、开关及徽标中的离散 hex 色值，接入标准 color-mix 动态派生。
- **主题适配强化**：彻底消除第三方深色主题下的硬边缘，全生态温润融合。

验证：`pnpm check` 0/0、单测 918 项全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.93] — 2026-10-27

重塑：关系图谱节点右侧轻量速查抽屉（Node Quick Drawer）与轻奢 Bento 微触感

- **图谱节点右侧速查抽屉**：点击节点右侧自适应滑出 320px 资料抽屉，保留全景画布探索心流。
- **资料速览与快捷复制**：展示姓名、城市、分组、单位，支持电话/微信/邮箱一键复制及对勾微反馈。
- **快捷动作集合**：支持「完整档案 ↗」与「打开文档 ↗」，支持 Esc 快捷收起。

验证：`pnpm check` 0/0、单测 918 项全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.92] — 2026-10-27

重塑：城市人脉专题文档增量受控刷新（Auto-Rebase）与同城关联机构聚合提炼

- **城市人脉增量受控刷新**：后台防抖自动感知常驻城市变动，自动同步已有城市文档受控区块，绝不静默新建。
- **关联机构聚合提炼**：统一多源单位/学校/公司线索提炼为高内聚纯函数，秒级生成机构双链。
- **质量防线**：单测增至 918 项全部通过，类型检查 0 errors / 0 warnings。

验证：`pnpm check` 0/0、单测 918 项全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.91] — 2026-10-27

重塑：关系图谱交互式边图例动态过滤、测试套件动态通配重构与全依赖升级

- **关系图谱交互式边图例**：增设直接关系、组织成员、共同出席及文档引用独立边图例，点击秒级过滤/恢复画布边。
- **测试套件动态通配查找**：重构测试脚本为 Glob 匹配，防范新增测试遗漏，守门测试同步适配。
- **依赖全量安全升级**：升级 @lucide/svelte（^1.61.0）、vite（^8.3.5）、sass（^1.106.1）、svelte-check（^4.7.7）。
- **双语说明归正**：全面更新 README 与历史快照规范。

验证：`pnpm check` 0/0、单测 916 项全绿、`pnpm build` 与 Release 门禁通过。


## [0.5.90] — 2026-10-27

重塑：属性数据库字段智能匹配对齐与健康状态微浮雕自洽

- **字段映射智能匹配**：增设「✨ 智能匹配列」，自动语义扫描对齐电话、微信、生日等列 ID。
- **数据库健康卡微浮雕**：健康状态卡全面接入柔和边框与自控翡翠绿/珊瑚红色阶。

验证：`pnpm check` 0/0、单测 915 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.89] — 2026-10-27

重塑：群体活动日记双向双链自动追加、名册复杂条件流折叠收纳与人机工效学升维

- **多人活动日记全员双链追加**：登记活动自动在当日日记追加全员事项，反链全面穿透。
- **名册条件流折叠收纳**：超 4 项生效条件自动折叠为 `+N 项 ▾`，首屏视野规整开阔。

验证：`pnpm check` 0/0、单测 915 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.88] — 2026-10-27

重塑：全方位功能排查与安全防御加固、城市文档关联组织智能提炼与后续演进总计划发布

- **rootId 严格格式守门**：person-panel 增加严格的思源 ID 正则校验，防范非法 SQL 请求。
- **城市文档关联组织聚合**：生成城市文档自动提取并填充同城联系人所属机构，兼顾双链与文本。
- **发布后续开发总计划**：输出 docs/NEXT-DEV-ROADMAP-2026.md 战略路线图。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.87] — 2026-10-27

重塑：设计方案深化落地——仪表盘人脉温度胶囊空态防误触保护与禁用微样式

- **温度胶囊空态防误触保护**：人数为 0 时胶囊自动禁用且提示「暂无联系人」，杜绝无效跳转。
- **.lvct-chip--empty 规范**：通用 Chip 增加半透明与禁用微样式。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.86] — 2026-10-27

重塑：设计方案深化落地——关系图谱路径链视觉升维与微浮雕按钮自洽

- **最短路径链视觉升维**：接力指示箭头接入暖橙高光，查询节点采用自控微浮雕按钮样式。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.85] — 2026-10-26

重塑：设计方案深化落地——合并向导「保留两者」交互增设与完全自洽微浮雕

- **合并向导增设保留两者**：多电话与多邮箱支持一键顿号合并保留，零信息损失。
- **比对表格微浮雕自洽**：清除宿主生硬边框，表头与预览区接入小驴自控内高光与微浮雕。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.84] — 2026-10-26

重塑：思源文档融合深化——城市实体文档专属浮动档案条（City Doc Strip）与同城人脉筛选直达

- **城市实体文档专属档案条**：打开城市文档自动注入琥珀金微浮雕浮动条，带「同城好友」与「行程规划」直达。
- **人物·组织·城市三位一体闭环**：三大知识实体在思源主视窗中实现全自动挂载与双向穿透。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.83] — 2026-10-26

重塑：思源文档融合深化——组织文档专属浮动档案条（Doc Strip）与成员筛选直达

- **组织文档专属档案条**：打开组织文档自动注入天青微浮雕浮动条，带「名册成员」与「组织全景」直达。
- **思源主编辑器全生态咬合**：人物文档与组织文档均享有小驴人脉主视窗顶部枢纽。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.82] — 2026-10-26

重塑：思源文档融合深化——文档档案条（Doc Strip）视觉重塑、主操作置顶与微触感反馈

- **文档档案条视觉重塑**：头像升级为 Squircle 暖橙微浮雕，徽章接入标准色阶，复制触发翡翠绿光环。
- **记互动置顶为 Primary 主行动点**：思源正文中读笔记时一眼唤起记互动流程。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.81] — 2026-10-26

重塑：思源文档融合深化——组织与城市实体文档一键直达、日记块双向穿透与快捷定位

- **组织与城市实体文档直达**：组织卡片、架构看板与城市助手均增设「打开文档 ↗」无缝直达思源正文。
- **日记块引用支持定位穿透**：时间线与反链支持 Ctrl+点击直接在思源中打开并定位原日记段落。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.80] — 2026-10-26

重塑：城市正式市级文档受控区块重塑与全局记互动日记双链全链路打通

- **正式市级城市文档受控保护**：以标准市级城市命名，采用独立受控区块更新人脉，保障用户在文档中自由手写城市内容不被覆盖。
- **全局记互动日记双链自动同步**：详情页、首页、弹窗全链路记互动自动追加至思源当日日记。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.79] — 2026-10-26

重塑：思源文档深度双向咬合——日记文档互动自动双链追加、城市专题文档一键生成

- **日记互动自动双链追加**：记互动自动写入当日日记文档并带人物块链，日记与反链视窗闭环。
- **城市专题文档一键生成**：一键生成《城市人脉 · {城市}》文档，形成以城市为枢纽的星系图谱。

验证：`pnpm check` 0/0、单测 914 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.78] — 2026-10-26

重塑：设计方案深化落地——「城市与行程助手」场景升维，涵盖出差、出游、路过探访与多维备忘

- **城市与行程多场景模式**：支持商务出差、度假出游、顺路途经等多场景切换，动态生成 Markdown 备忘。
- **全局文案模型升维**：仪表盘与名册统一升级为「城市与行程」，消除单一出差局限。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.77] — 2026-10-26

重塑：设计方案深化落地——出差助手 Squircle 微浮雕头像、周边人脉胶囊化与完全自洽

- **出差助手头像质感升级**：升级为 Squircle 暖橙微浮雕头像，周边人脉重构为胶囊化点选。
- **城市导航自控体系对齐**：全面清理宿主变量，对齐小驴暖橙内高光。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.76] — 2026-10-26

重塑：设计方案深化落地——生效条件流自控高光微浮雕、体检状态芯片色阶与清除微反馈

- **生效条件流高光胶囊**：条件胶囊接入暖橙自控微浮雕，清除全部按钮触发珊瑚红悬浮危险提示。
- **体检状态芯片色阶规范**：建立 success/error/warning 通用 Chip 状态色阶，体检结果清晰直观。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.75] — 2026-10-26

重塑：设计方案深化落地——企业级首字渐变徽标自适应生成、回收站过期胶囊与恢复微动效

- **组织首字渐变徽标自适应**：无 Logo 组织自动生成大字首字符与天青渐变微浮雕徽标。
- **回收站安全交互升维**：剩余天数升级为自控暖橙微胶囊，恢复按钮接入 RotateCcw 矢量图标。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.74] — 2026-10-26

重塑：设计方案深化落地——会面简报等宽代码排版与微绿光环反馈、交往回顾色阶统合

- **会面简报微触感反馈**：预览框改用等宽字体与 1.6 行高，复制成功触发翡翠绿光环微动效。
- **交往回顾色阶统合**：大数字统一暖橙主色，比例条与数据格子实现自控微浮雕。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.73] — 2026-10-26

重塑：设计方案深化落地——概览往来直达锚点、图例自控高光与组织负责人标识纯化

- **概览往来直达锚点**：概览页最近互动卡片新增「全部 N 条往来 >」一键平滑切 Tab 直达。
- **图例与组织徽章纯化**：图谱图例全面对齐小驴暖橙高光，组织负责人徽章统一自控色阶。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.72] — 2026-10-26

重塑：全景设计规范方案落地——日期快捷胶囊、行动就地闭环与组织看板平滑卷入

- **记互动增设快捷日期胶囊**：增加 `[今天/昨天/前天]` 快捷点选，补录交往事实零阻力。
- **首页行动就地闭环**：行动清单菜单增加「记一笔互动」直达通道。
- **组织架构平滑卷入**：点击卡片下方成员架构看板自动平滑卷入视窗。
- **名册卡片长单位截断**：长单位名引入 `line-clamp: 2` 与完整气泡，保护卡片高度整齐。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.71] — 2026-10-26

重塑：全景系统性交互逻辑重构、无断点用户流转闭环与落地设计规范方案发布

- **英雄卡主行动层级置顶**：英雄卡新增 `[+ 记互动]` 与 `[简报]` 高频主操作，平滑聚焦输入框。
- **名册全局 / 快捷搜索**：支持按 `/` 键秒级聚焦搜索框，`Esc` 一键清空。
- **发布全景设计系统规范文档**：输出 `docs/DESIGN-SYSTEM-SPEC.md` 可落地设计方案。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.70] — 2026-10-26

重塑：逐页面用户体验深度升维——名册星标矢量高光、组织搜索一键新建与图谱恢复强引导

- **名册常用分组矢量化**：快捷分组栏星标升级为矢量单色 Star，分组胶囊样式完全自洽。
- **组织空态一键新建**：搜索组织无匹配时一键提供“新建组织（当前搜索词）”直达主操作。
- **图谱空态恢复强引导**：空态清除筛选提升为 Primary 暖橙主操作。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.69] — 2026-10-26

重塑：逐页面用户体验升维——图谱证据卡弹性舒展、周度滑轨即时反馈与多页面微交互闭环

- **图谱证据卡弹性舒展**：悬浮卡片宽度提升至 280px 并注入 pop-in 动效，告别长内容折行。
- **滑轨即时反馈与空态关怀**：周度滑轨就地展开高光色阶对齐，空态提供双向关怀入口。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.68] — 2026-10-26

重塑：全场景杂色清剿、分组头像渐变色纯化与品牌色阶无缝融合

- **全场景杂色清剿**：清除粉紫与鸭羽绿等冲突杂色，统合成高阶四色高光与暖橙品牌基准。
- **分组头像动态派生**：头像渐变统一由对应分组变量动态派生，杜绝割裂与不协调。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.67] — 2026-10-26

重塑：全插件色彩体系大一统、人脉温度高质感色谱与全场景色彩匹配度跃迁

- **建立标准人脉温度五阶色谱**：统一温度直方条、微胶囊、行动标签与徽章，消除历史色彩倒挂。
- **现代高阶分组调色盘升级**：升级 6 大核心分组与明暗模式高光配方，全面提升质感与对比度。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.66] — 2026-10-26

重塑：逐页面微观空间秩序重塑——首字母索引条品牌高光、设置页面板 28px 呼吸感与深层自洽

- **首字母索引条小驴高光**：A-Z 索引条全面接入自控暖橙高光与立体投影。
- **设置页空间秩序升级**：面板内边距提升至 28px，子导航项对齐品牌激活药丸。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.65] — 2026-10-26

重塑：组织看板 Master-Detail 空间升维、成员网络自适应栅格与视觉系统完全自洽

- **组织看板 Master-Detail 空间升维**：全面清理宿主依赖，成员列表采用 auto-fill 弹性流式栅格与 stable 滚动防抖。
- **成员微卡片浮雕交互**：自控圆角、柔和边框与悬浮微浮雕动效。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.64] — 2026-10-26

重塑：工作台页眉空间轻量化、名册栅格防抖重塑与超宽屏 1400px 布局升维

- **工作台页眉轻量化**：页眉释放 24px 首屏纵向空间，主体最大宽度展开至 1400px。
- **名册栅格防抖重塑**：卡片网格引入 stable 滚动凹槽，杜绝滚动抖动并优化列宽。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.63] — 2026-10-26

重塑：页面布局网格自适应重塑、周度滑轨空间秩序梳理与多端分屏响应式跃迁

- **自适应流式图表网格**：图表区升级为 auto-fit 流式网格，自适应任意分屏与窗口宽度。
- **周度滑轨空间秩序梳理**：全面接入自控品牌色阶与高对比度文字层级，居中对齐圆点指示。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.62] — 2026-10-26

优化：全流程交互连贯性升级、按钮布局逻辑优化与人机工效学体验进化

- **人机工效学按钮布局**：破坏性操作空间隔离防误触，批量操作栏暖橙浮岛高光强化。
- **流程连贯性与交互闭环**：名册快捷操作按压微触感，全链路事件总线秒级同步。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.61] — 2026-10-26

重塑：全景像素级 UI/UX 巅峰重塑——自主品牌色彩、按压微触感动效与全场景轻奢质感

- **全控件按压微触感动效**：按钮与卡片注入物理按压回弹与微浮雕投影。
- **全页面与弹窗精修**：仪表盘、名册卡片、详情弹窗与反链视窗全面接入自洽品牌设计语言。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.60] — 2026-10-26

重塑：建立宿主主题隔离屏障、独立自主设计语言重塑与全场景高阶质感梳理

- **建立宿主主题隔离屏障**：全面接管插件域内的宿主主题变量，彻底摆脱第三方主题干扰与样式撕裂。
- **梳理核心控件与卡片**：导航项专属橙色激活态、全卡片统一微浮雕与深色沉浸式高阶曜石质感。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.59] — 2026-10-25

新增：多级目录日记智能时间解析、往来历史「🔗 原文」块引用一键溯源与双向穿透

- **多级层级路径日期提取**：智能解析形如 `/日记/2026年/10月/24日/` 等深度嵌套目录中的真实发生日期。
- **时间线转录条目「🔗 原文」块引复制**：往来历史中的反链事件支持一键复制思源深度块引链接并带微反馈。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.58] — 2026-10-25

修复与优化：全局响应式事件总线闭环排雷、文档档案条记互动即时同步与生态打卡联动

- **补齐互动与账本全局事件广播**：`recordInteraction`、`deleteInteraction` 与 `exchanges` 账本变动全部接入 `emitDataChanged`。
- **文档档案条记互动闭环**：`QuickRecordDialog` 保存后自动广播数据变化并触发生态打卡联动。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.57] — 2026-10-25

修复与优化：全链路参数防截断排雷、反链段落级去重与多行文本列表符深度清洗

- **修复工作台 onRecord 截断**：补齐 Workbench 透传 options 参数，确保反链历史时间戳 100% 直达底层。
- **反链段落级查重**：消除同一段落多次引用导致的重复行，兼容根块引索引形态。
- **多行列表符深度清洗**：优化清洗顺序，完整剥离多行段落每一行的列表符与复选框。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.56] — 2026-10-25

新增：会面简报融合笔记反链提及、反链摘要一键导出与深度知识互联

- **会面简报融合笔记反链**：会面简报自动携带最近日记提及段落与原块定位链接。
- **一键导出反链摘要**：反链视窗右上角新增一键复制全部反链 Markdown 列表能力。

验证：`pnpm check` 0/0、单测 911 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.55] — 2026-10-25

新增：反链智能时序按月分组、块引深度定位链接复制与双向知识图谱深度融合

- **按月智能时序分组**：反链视窗自动按月份聚合并清晰呈现统计，多反链场景下结构层次分明。
- **单段落深度块引一键复制**：支持一键复制反链对应段落的 `siyuan://blocks/${id}` 深度定位链接并提供微反馈。

验证：`pnpm check` 0/0、单测 910 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.54] — 2026-10-25

新增：思源深度块引原生穿透、反链往来双向双链闭环与时间线 Markdown 一键复制导出

- **思源深度块引穿透**：正文往来记录中的出处自动升级为 `[《笔记》](siyuan://blocks/id)`，点击直达原日记段落。
- **往来时间线一键复制**：详情页互动时间线支持一键格式化为 Markdown 复制并提供 `已复制往来记录 ✓` 微反馈。
- **标准分类补齐**：补齐 meeting 与 email 标准类型在正文中的语义图标映射。

验证：`pnpm check` 0/0、单测 910 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.53] — 2026-10-25

优化：反链即时刷新与图文引导空态、邮箱快捷复制微反馈与全场景视觉去噪

- **反链即时重新扫描**：反链视窗右上角增加「刷新反链」动作，支持就地即时重载最新笔记反链。
- **图文引导空态**：反链无结果时呈现居中文档图标与清晰引导说明。
- **名册卡片邮箱快捷复制**：名册卡片邮箱支持快捷复制并显示 `已复制邮箱 ✓` 微反馈。

验证：`pnpm check` 0/0、单测 909 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.52] — 2026-10-25

优化：全模块视觉去 Emoji 矢量化重塑、图谱与看板层级优化与剪贴板鲁棒降级

- **全模块视觉去噪矢量化**：仪表盘温度/日程/图表、图谱拓扑、组织看板与详情条目全面升级为单色 SVG 图标。
- **消除双重冗余图标**：清理图谱菜单中同时出现的 SVG + Emoji 重复符号，界面高度纯净专业。
- **剪贴板跨环境平滑降级**：writeText 权限受阻时自动降级至选区复制，确保各沙箱环境下交互顺畅。

验证：`pnpm check` 0/0、单测 909 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.51] — 2026-10-25

优化：UI/UX Pro Max 级视觉美学重塑——统一内联矢量图标、Bento 悬浮瓷贴与微触觉反馈

- **统一内联矢量图标**：全面以 Lucide SVG 替代裸露系统 Emoji，彻底消除跨平台渲染割裂。
- **Bento 悬浮瓷贴**：反链视窗升级为 `.lvct-backlink-card` 结构，融合双主色天青与暖橙胶囊。
- **QuickRecordDialog 微动效**：文本框自动对焦，按键微触感物理反馈。

验证：`pnpm check` 0/0、单测 909 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.50] — 2026-10-25

新增：思源文档顶部档案条直接记互动、原地即时刷新与 QuickRecordDialog 闭环

- **文档档案条直接记互动**：打开联系人笔记直接通过顶部横幅条点击「记互动」，无需切换面板。
- **QuickRecordDialog 快捷弹窗**：支持点选分类、选择日期与快捷备注，支持快捷键秒级保存。
- **原地刷新与正文落盘**：保存后档案条关系温度与最近互动即时原地重算，并同步落盘笔记正文。

验证：`pnpm check` 0/0、单测 909 项全绿、三套 UI 回归各 488/488 完整通过、Release 门禁通过。


## [0.5.49] — 2026-10-25

新增：反链已转录跨会话永久记忆、关键词实时检索与批量转录合并防抖

- **跨会话永久记忆**：透传 `externalRef`，重新打开或重启后已转录条目自动保持 `✓ 已转互动`。
- **反链即时搜索与形态筛选**：反链视窗支持按关键词、日期、双链/提及形态快速筛选过滤。
- **批量转录合并落盘**：批量入库启用 `skipDocSync` 防抖，彻底消除多余写放大。

验证：`pnpm check` 0/0、单测 909 项全绿、三套 UI 回归各 487/487 完整通过、Release 门禁通过。


## [0.5.48] — 2026-10-25

新增：双链转互动交互跃迁——微调转入 (Inline Edit)、一键全部转录与折叠治理

- **内联微调转入面板**：就地微调发生日期、互动类型与备注内容，一键确认转入。
- **一键全部转录**：反链视窗右上角提供 `⚡ 全部转为互动（n）` 批量入库。
- **清爽折叠与状态胶囊**：反链视窗支持随时折叠展开，并带有待转入计数提醒。

验证：`pnpm check` 0/0、单测 908 项全绿、三套 UI 回归各 487/487 完整通过、Release 门禁通过。


## [0.5.47] — 2026-10-25

新增：双链转互动深度优化——还原历史真实时间、语义智能推断与内容纯净提炼

- **还原历史真实时间**：按照当时双链发生的时间（日记标题日期/块真实创建时刻）写入互动，而非转入时的当前时间。
- **转换内容纯净提炼**：清洗双链括号代码、Markdown 列表符与任务框，智能附加笔记出处来源。
- **互动类型语义推断**：根据内容自动将互动智能分类为见面、电话、聚餐、消息或邮件。

验证：`pnpm check` 0/0、单测 908 项全绿、三套 UI 回归各 486/486 完整通过、Release 门禁通过。


## [0.5.46] — 2026-10-25

新增与修复：全功能 E2E 深度排查、老用户历史数据零白屏加固与反链防重转录

- **老用户升级零白屏防护**：消除偏好配置缺省与集合未初始化引发的白屏 Bug，全面加入默认兜底与空安全保护。
- **反链一键转录防重加固**：点击转录即时平滑切换为 `✓ 已转互动` 并锁定禁用，防止误触重复创建。
- **纯粹 Chrome 与冲突重试**：E2E 彻底剔除 Edge，检测到端口/进程冲突自动安全等待 5 分钟后重试。

验证：`pnpm check` 0/0、单测 903 项全绿、三套 UI 回归各 486/486 完整通过、Release 门禁通过。


## [0.5.45] — 2026-10-24

新增：全提醒全渠道【不再提醒】全能处置、纪念日免打扰开关与名册复制微反馈

- **全提醒不再提醒**：首页行动清单对跟进任务与纪念日全面支持稍后处理（顺延）与不再提醒（完成/取消）。
- **纪念日免打扰开关**：纪念日支持快捷切换 `🔔 提醒中 / 🔕 不再提醒`，过滤无效打扰。
- **微信号复制微反馈**：名册卡片微信号点击复制即时显示 `已复制微信号 ✓`。

验证：`pnpm check` 0/0、单测 903 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.44] — 2026-10-24

新增：双模反链感知（显式双链 + 正文提及）、英雄卡反链徽章与纯净文本清洗

- **双模反链感知**：反链视窗升级支持同时感知显式双链（link）与正文纯文本提及（mention）。
- **英雄卡反链徽章**：详情页顶部显示全库反链与提及总数胶囊，点击直达反链视窗。
- **纯净文本清洗**：引入 cleanBlockRefText 纯函数，自动清洗块引代码括号。

验证：`pnpm check` 0/0、单测 902 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.43] — 2026-10-24

新增：闭环 Issue #87（笔记与日志反链直通人脉互动）、Backlinks 全景聚合与快捷转录

- **笔记与日志反链视窗**：在人物详情互动 Tab 自动聚合日记与随笔中的双链引用记录。
- **双向联动与一键转录**：支持从反链一键打开原日记文档，并支持点击「⚡ 转为互动」将日记事件转为正式互动。

验证：`pnpm check` 0/0、单测 900 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.42] — 2026-10-23

新增与优化：生态中枢统领指令全面落实、跟进打卡自动化与 SQL 安全守卫

- **跟进打卡自动化**：完成跟进任务自动联动小驴打卡，规范 externalRef 幂等格式。
- **SQL 块 ID 强校验**：提供 assertSafeBlockId 正则校验与 escapeSqlString 转义守卫，严格拦截只读 SELECT。
- **移动端键盘避让**：接入 visualViewport 动态抬升弹窗底边距，消除虚拟键盘遮挡。

验证：`pnpm check` 0/0、单测 896 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.41] — 2026-10-23

优化与修复：多行备注防裂行防御与 IAL 属性跨行解析加固

- **多行备注防裂行防御**：引入 `cleanMarkdownLine`，防止互动与账本多行输入打破 Markdown 列表语法。
- **IAL 跨行解析加固**：升级属性清洗正则，杜绝跨行 IAL 属性引发的比对失准与假脏态多余重写。

验证：`pnpm check` 0/0、单测 896 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.40] — 2026-10-23

新增：五维全景档案正文同步引擎与全生命周期落盘闭环

- **五维全景档案正文同步**：人脉文档正文完整沉淀基本档案、往来记录、待办跟进、人情往来账目与重要纪念日。
- **全生命周期增量联动**：跟进、账目、纪念日变动自动联动正文受控区块，实现真正的“文档即档案”。

验证：`pnpm check` 0/0、单测 895 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.39] — 2026-10-23

新增与优化：全生态中枢联邦对齐、暖干邑橙宝珠美学与集市自适应排雷

- **生态联邦协同**：纠偏跨插件事件名并接入 SDK，支持互动联动打卡与雷切小组件注册。
- **视觉与美学升级**：升级顶栏单色矢量图标，注入暖干邑橙与天青宝珠品牌变量，弹窗标题统一橙底白标徽章。
- **集市与移动端排雷**：补齐“小驴”系列关键词，开启独立设置窗口，接入 visualViewport 虚拟键盘避让。

验证：`pnpm check` 0/0、单测 889 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.38] — 2026-10-23

优化：全方位 UI 广度与深度升级（胶囊体系化 / 现代微触觉反馈 / 交互类型规范化）

- **互动分类胶囊体系化**：详情页互动分类标签接入规范 `.b3-chip` 体系，消除硬编码行内样式。
- **组织成员卡片微触觉反馈**：组织架构看板成员卡片新增微浮动交互微动效，全插件交互手感达成统一。

验证：`pnpm check` 0/0、单测 889 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.37] — 2026-10-23

优化：全方位 UI 体验质感跃升（Bento 指标卡 / 紧凑资料卡 / 垂直纵深拓展）

- **弹窗垂直纵深拓展**：宽版弹窗最大高度拓宽至 880px，彻底解除大屏下垂直过度紧缩。
- **Bento 悬浮指标卡**：关系摘要升级为独立 Bento 指标卡，支持微光环与悬停浮动动效。
- **联系资料紧凑空态与双列栅格**：将 220px 笨重插图重塑为精致内联引导条，资料项重构为双列规整网格。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.36] — 2026-10-23

优化：全工程 Select 居中对齐彻底巩固与组织架构看版直达人脉详情闭环

- **Select 居中彻底巩固**：应用左右对称内边距与多内核 text-align-last 居中声明，彻底消除下拉框文本偏顶偏左。
- **组织看版成员直通人脉详情**：组织 Master-Detail 看板点击任意成员直接打开人物详情弹窗，实现跨模块极速浏览。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.35] — 2026-10-23

新增：关系图谱四维布局引擎（六度人脉/族谱树）与飞书/钉钉式现代组织架构强化

- **关系图谱四维布局引擎**：在画布操作区新增布局切换器，支持力导向聚类、六度辐射圈（Concentric）、层级族谱树（Breadthfirst）与全景环形（Circle）。
- **飞书/钉钉式现代组织架构强化**：组织看板支持交互式部门胶囊穿透导航，自动识别并高亮管理层/负责人（Leader），组织层级一目了然。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.34] — 2026-10-23

新增：Excel/CSV 标准通讯录模版导入向导与人脉档案正文全量同步闭环

- **Excel/CSV 模版导入向导**：提供《小驴人脉通讯录导入模板.csv》一键下载，支持纯函数解析中英文 CSV 列名，无缝复用批量查重与安全导入队列。
- **人脉基本档案正文全量同步**：在人物独立笔记中沉淀 `## 人脉基本档案` 区块（电话、微信、邮箱、生日、单位职位、标签等），详情页支持一键同步与编辑自动同步。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.33] — 2026-10-22

新增与优化：组织 Master-Detail 双层看板、全插件 Select 居中对齐、详情页排版大重塑与互动正文同步引擎

- **全插件 Select 居中对齐**：锁定 `.b3-select` 高度与行高，强制水平与垂直居中，彻底消除「全部分组」「按姓名」对齐失准。
- **组织页面 Master-Detail 看板**：消除组织页面大白框，点击组织卡片下半区联动展开组织架构全景、部门分布与成员明细。
- **人物详情弹窗排版大重塑**：弹窗宽度拓宽至 920px，清除生硬技术 ID 与调试文本，重构高质感卡片布局。
- **互动正文同步引擎**：互动真实落盘至思源笔记文档正文（`## 往来记录`），思源全局可搜、导出可带。
- **正文提及识别与捕获升级**：从笔记捕获人脉时自动嗅探正文提及（虚拟引用），一键全员沉淀互动并双向同步至人物正文。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.32] — 2026-10-22

新增：卡片直击速记互动、外部深度链接唤起与全局流畅度闭环

- **名册卡片直击速记互动**：名册卡片新增「记互动」图标，一键直达详情互动 Tab 并自动聚焦输入框。
- **外部深度链接复制**：支持复制 `siyuan://blocks/<docId>`，在微信、飞书等外部应用中点击直接唤起思源打开联系人文档。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.31] — 2026-10-22

优化：全工程 UI、功能、显示与交互全景深度防御与加固

- **布局拉伸彻底防御**：组织管理搜索栏建立弹性伸缩规范（`min-width: 140px; height: 32px;`），彻底杜绝拉伸变形。
- **资源清理与状态隔离**：出差助手与人物详情补充完整的定时器句柄清理机制，防范组件销毁后异步回调。
- **全链路跳转筛选守门**：城市、姓名图谱定位、组织全分类穿透等全链路自愈容错守门，杜绝误报 0 人假空态。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.30] — 2026-10-22

优化：对照思源官方最新源码（v3.8.8）对齐 Petal 生命周期契约、加固存储读写真实性与生态深度结合

- **规避 loadData 内存缓存黑洞**：严格读取前显式清除键缓存，强制穿透磁盘，消除回读验证假阳性。
- **对齐 onDataChanged 生命周期协调契约**：接收官方 reason 标记（sync/overwrite），协同官方生命周期队列。
- **规范标准双链格式**：一键复制双链引用规范为官方标准的 `((docId "姓名"))` 紧凑语法，粘贴即刻精准解析。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.29] — 2026-10-22

优化：全方位功能走查与极致顺畅打磨——原生搜清联动、快捷键极速切人与微信号一键复制

- **原生搜清交互联动**：搜索输入框升级为原生搜索语义，支持鼠标一键点击清空按钮与 Esc 清空双向协同。
- **人物详情快捷键极速切人**：新增 `Alt + ←`（上一位）与 `Alt + →`（下一位）快捷键，支持键盘密集流转。
- **卡片微信号一键复制**：名册卡片微信号支持一键点击复制到剪贴板，通讯方式直达全闭环。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.28] — 2026-10-22

优化：全流程深入排查与体验加固——周度日程一键直达、全量重置闭环与组织隔离防泄漏

- **周度日程一键直达**：本周日程滑轨聚焦安排时，生日与待办升级为交互按钮，点击直通好友详情。
- **名册全量重置闭环**：清除所有筛选时完整复位 A-Z 拼音首字母过滤与星标常用过滤状态。
- **组织管理选择隔离**：切换不同组织时自动清空勾选成员状态，防跨组织 ID 泄漏。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.27] — 2026-10-22

优化：全工程跳转筛选自愈容错升级、图谱与各弹窗工具条自适应收口与 b3-chip 全局美化

- **跳转筛选全链路自愈**：城市（`城市 · <city>`）、姓名定位（`最常联系`、`图谱定位`）及组织成员跳转增加智能降级自愈，杜绝任何 0 人空态。
- **全局 b3-chip 覆写美化**：统一仪表盘温度、城市标签、图谱关系深度及出差助手胶囊样式，消除粗黑边框。
- **工具条流式自适应收口**：图谱与组织管理工具条建立自适应弹性缩放规范，升级名册焦点指示条。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.26] — 2026-10-22

修复：紧急修复联系人顶栏跑出屏幕与拉伸变形、修复组织成员筛选 0 人缺陷、重构分组与首字母胶囊

- **名册顶栏修复**：消除嵌套子容器与宽度锁死样式，恢复全端自适应流式排版，所有操作按钮平滑自适应，绝不越出屏幕右侧；固定单行输入框高度（38px），彻底消除巨型拉伸变形。
- **组织跳转筛选修复**：全归属检索覆盖 `work` 与 `unspecified` 分类，增加 `memberDocIds` 与组织名称直接精准检索自愈容错，彻底解决组织成员点击跳转筛选为 0 人的缺陷。
- **分组与字母条视觉重构**：废除原生 `.b3-chip` 粗黑框违和感，重构为现代高质感轻圆角胶囊与优雅状态色彩；A-Z 索引条首项规范为 `A-Z`。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.25] — 2026-10-21

新增：深度汲取优秀设计美学——Bento Grid、周度时序滑轨、气泡时间线与轻奢英雄卡全面落地

- **Bento Grid 指标卡体系**：首页 4 大指标卡引入浅蓝/丁香紫/暖金/珊瑚微渐变与右上角时态胶囊。
- **正向关怀里程碑横幅**：庆祝人脉连接成果，赋予持续记录的正向情感反馈。
- **周度 7 天时序日程滑轨**：横向胶囊清晰呈现未来 7 天生日（🎂）与待办（📌），支持一键下钻聚焦。
- **气泡式互动时间线**：重塑为带连接线、发光节点与独立圆角气泡对话卡片质感的时间线。
- **轻奢质感英雄卡与勋章胶囊**：星标好友呈现专属微金光晕英雄卡面与图标化勋章（⭐核心星标、🔥温热常联系）。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.24] — 2026-10-21

优化：全页面 UI 深度走查打磨、暗色模式金属微切光适配与移动窄屏丝滑响应

- **暗色模式全景适配**：将全部新增卡片与容器纳入金属微发丝光与漫反射体系，消除暗色模式下突兀反光。
- **窄屏与移动响应式**：A-Z 索引条与常用分组栏增加单行横向平滑滚动，组织管理成员卡片自适应收缩。
- **微交互与质感**：优化星标按钮缩放反馈动效与搜索框聚焦过渡。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.23] — 2026-10-21

新增：星标常用联系人（Starred Contacts）一键置顶与全流程收藏体系（ROADMAP §2 落地）

- **星标常用联系人**：名册卡片/列表支持一键点亮金色星标（⭐），状态自动持久化并支持并发安全合并。
- **常用星标快速切换胶囊**：分组栏最前端智能呈现「⭐ 常用」胶囊，一键过滤全部星标好友。
- **人物详情页英雄卡集成**：详情头部姓名旁并列展示星标收藏按钮，双向即时同步名册状态。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.22] — 2026-10-21

新增：组织管理弹窗（OrgManagerDialog）全面重塑——小卡片网格形态与批量多选管理体系

- **成员小卡片网格重构**：告别一长串单调纵向堆叠，转为自适应双列/三列微型卡片网格，整合首字母渐变头像、姓名、状态药丸、部门职位与期间。
- **卡片/列表模式自由切换**：工具栏支持一键在网格卡片与精练列表间切换。
- **成员多选与批量管理体系**：每个成员项自带复选框，头部支持全选本页；动态浮出批量控制台，支持批量设在职、批量设离开、批量移除与复制所选 TSV。
- **安全与锁保护**：批量操作期间防重复提交，写后自动原地核验并刷新双链。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.21] — 2026-10-21

新增：全页面 UI 深度统一与排版重塑

- **首页仪表盘**：重构人脉温度、城市出差与互动走势微图表，采用对齐上方统计卡的等高三栏卡片布局，消除多余空白与比例失调。
- **联系人主页工具栏**：消除散乱破碎排版，整合为双行清晰两段式工具台（第 1 行搜索+主操作，第 2 行筛选+视图切换），彻底杜绝按钮悬空折行。
- **联系人卡片去噪与防截断**：彻底移除写死的 180px 宽度限制，组织长名称自适应完整展示并带悬停提示；称谓独立药丸化呈现。
- **组织工作台**：新增组织全貌洞察指标条（展示活跃组织、在职在读人脉、历史经历数），重塑卡片栅格布局，终结下半区大面积空白。

验证：`pnpm check` 0/0、单测 850+ 项全绿、三套 UI 回归各 483/483 完整通过、Release 门禁通过。


## [0.5.20] — 2026-10-21

新增：深度双向联动图表、出差规划与人物详情/名册体验重构

- **联动图表**：首页仪表盘新增人脉温度分级比例条（🔥温热/🌿常温/🍂微凉/❄️渐冻/⚪未互动/⏸️暂停）及近半年互动活跃走势柱状图，支持点击直达名册筛选。
- **城市与出差规划**：新增城市分布探索与出差助手对话框（RegionExplorerDialog），支持一键生成出差拜访清单及同省周边人脉推荐。
- **图谱闭环与即时过滤**：图谱图例支持点击切换分组与组织显隐（ROADMAP §10 落地）；常驻一度/二度关系层级切换；名册与图谱实现双向一键直达与多选比对。
- **Issue #35 攻坚闭环**：vCard 导入实现二阶段渐进式兜底挽救，智能处理无名/缺FN卡片，彻底避免小米等特定通讯录整包解析失败。
- **人物详情重构**：信息架构合理归位，新增英雄卡、复制思源块引用双链 `((docId "姓名"))`、打开笔记文档、会前简报 Markdown 一键复制与同城人脉徽标。
- **名册检索与整理升级**：新增 A-Z 拼音首字母跳跃索引条、常用分组快捷标签栏、卡片去噪、舒适/紧凑（Compact）双视图，支持 `/` 快捷搜与无结果一键以此名建档。

验证：`pnpm check` 0/0、单测 850+ 项全绿、架构守门通过、生产构建与 Release 门禁全部通过。


## [0.5.16] — 2026-10-16

新增：图谱成员生命周期

- 当前单位投影只使用未归档组织的 `active` 成员，`former` 成员不再错误显示为当前单位。
- 同一组织/人物的多段成员记录合并为一条边，并保留 `active`、`former` 或 `mixed` 状态。
- 文本视图、Markdown 导出、画布线型和图例统一展示成员生命周期。

修复：图谱查询边界

- `related` 查询继续只使用显式人物关系，不被组织成员边污染。
- `orderGraph` 按 member 生命周期状态区分边，并补充回归测试。

验证：`pnpm check`、597/597 单测、桌面/移动/宿主样式 UI 381/381。
Issue #35 仍缺脱敏的小米 VCF，vCard 候选修复的原始根因尚未确认。

## [0.5.15] — 2026-10-16

修复：往来账本陈旧回读竞态

- 新建或更新往来得到确认后，即使宿主立即回读仍是旧列表，界面也保留确认记录和最新状态。
- 连续写入期间保留此前已确认但尚未出现在回读列表中的记录。
- 增加创建、连续写入和状态变更的 UI 回归覆盖。

验证：`pnpm check`、596/596 单测、桌面/移动/宿主样式 UI 381/381。

## [0.5.14] — 2026-10-16

修复：vCard 无名卡片不再阻断后续导入

- 导入时逐卡跳过 `FN`/`N` 都为空的合法 vCard，继续处理后续有姓名卡片。
- 整个文件都没有有效姓名时仍明确报错，避免生成空联系人。
- 增加首卡无名、后续有效卡的回归覆盖。
- Issue #35 的真实小米 VCF 尚未提供，候选修复仍待样本确认。

验证：`pnpm check`、596/596 单测、桌面/移动 UI 各 378/378 通过。

## [0.5.13] — 2026-10-15

修复：组织历史关联、组织管理切换与列表排版

- 图谱保留 active/former 组织成员边，同时把组织展示边与 related 关系查询隔离。
- 组织管理切换时保留添加成员编辑器节点，加载期间隐藏空框并清空旧组织备注草稿。
- 桌面联系人卡片和表格统一标题基线、行高和单元格垂直对齐。
- vCard 导入兼容 UTF-8 BOM、空白 `FN` 回退 `N` 及 QP 编码姓名。
- #36、#37、#38、#39、#40 的代码路径已覆盖；#35 仍等待脱敏 VCF 样本确认小米导出根因。

验证：`pnpm check`、596 项单测、桌面/移动 UI 各 378/378、`pnpm build` 和 `pnpm check:release` 通过。

## [0.5.12] — 2026-10-15

修复：vCard 空白 FN 姓名回退

- 空白或仅含空格的 `FN` 不再遮住有效的 `N` 结构化姓名，严格导入路径增加回归覆盖。
- Issue #35 的原始小米 VCF 尚未提供，本修复覆盖已复现的解析器边界，但不代表已确认该 issue 的根因。

验证：GitHub Actions [run 38748666687](https://github.com/ai68298100/siyuan-contacts/actions/runs/38748666687) 全部通过；`pnpm check`、594/594 单测、桌面/移动 UI 均 378/378、构建与发布门禁通过；C03 移动用例使用真实工具抽屉路径。

## [0.5.11] — 2026-10-15

修复：空状态关系选择器被立即关闭

- 修复空状态“选择联系人”入口与选人器 outside-click 监听竞态，确保选人器保持打开。
- 增加空状态入口回归测试。

验证：`pnpm check`、594/594 单测、桌面 UI 378/378、生产构建和发布门禁通过；移动隔离 UI 回归有 1 项既有夹具时序失败，未计入通过项。

## [0.5.10] — 2026-10-15

本次发布修复首页久未联系排版问题，并全面梳理新建、编辑与组织管理等核心页面的文字与表单选项合理性。

修复：久未联系文字挤压与排版优化

- 彻底根治久未联系卡片因未填资料在 flex 布局下被极端挤压导致单字垂直竖排的问题；紧凑资料摘要增加强制单行防换行与平滑省略保护。
- 首页久未联系与近期生日列表重构为“主信息层 + 状态/行动层”现代双层卡片排版，增加 32px Squircle 柔光渐变微头像，按五大人脉分组呈现温润色彩。

优化：新建、编辑与组织管理页面表单与文案

- 将新建联系人与资料编辑弹窗底部的核心保存按钮由文字样式升级为具备微阴影与顶切高光的实色主按钮，突出主操作视觉层级。
- 优化表单底部提示文案，消除“绑定为数据库一行”等生硬内部技术术语，改为自然通俗的产品化表达。
- 统一组织归属分类下拉选项为更贴合高频输入直觉的顺序（工作单位、学校、家庭、其他组织），并优化扩展资料单独保存按钮文案。

验证：`pnpm check`（0 error / 0 warning）、594 项单测（100% 通过）、桌面/移动 UI 自动化回归各 378/378 全绿、`pnpm build` 和发布门禁全部通过。

## [0.5.9] — 2026-10-15

本次发布聚焦现代高级 UI 质感深度重塑，全面提升视觉深度、排版层次、触感动效与跨端一致性。

新增：现代设计系统与复合微质感

- 引入自然环境光遮蔽（Ambient Occlusion）软漫反射阴影与 1px 顶切微发丝内高光，彻底解决浅色卡片融化与暗色线框感问题。
- 联系人、人物详情、初始化向导与组织 Logo 全面升级为 Squircle（超椭圆）温润圆角，并为五大人脉分组配置 135° 双色柔光渐变。
- 首页统计方块引入右上角径向微光晕（Radial Ambient Glow）与 28px Tabular-nums 大数字排版。

新增：分段滑轨与磨砂浮层控件

- 视图切换重塑为 iOS / Linear 级内凹滑轨与浮动药丸滑块，带有即时物理回弹微动效。
- 全局弹窗升级为 10px 现代磨砂毛玻璃遮罩，人物详情采用 22px / 700 大画幅排版。
- 关系图谱视图工具升级为全胶囊超透磨砂悬浮岛，画布加入中心空间微光场。
- 组织卡片统一 40px Squircle 徽标盒，并为在职成员引入翡翠绿状态呼吸指示灯（Status Dot）。

优化：侧栏、表格、时间线与全局细节

- 侧栏导航项重塑为现代悬浮药丸选中态，品牌图标增加微立体高光。
- 联系人表格引入吸顶半透明模糊表头（`backdrop-filter: blur(8px)`）与选中行 Accent 指示线。
- 人物详情互动历史升级为贯穿式时间轴条目（Timeline Track），往来账本引入收付双色指示条。
- 设置页分区导航与开关控件升级，向导卡片重塑为 18px Squircle 迎宾面板，主按钮增加 1px 顶切高光。
- 全局空状态升级为双层微容器，通知反馈条升级微光晕，滚动条优化为 6px 极细磨砂胶囊滑块，移动端底部栏升级 20px 毛玻璃。

验证：`pnpm check`（0 error / 0 warning）、594 项单测（100% 通过）、桌面/移动 UI 自动化回归各 378/378 全绿、`pnpm build` 和发布门禁全部通过。

本次小版本集中修复联系人导入、联系人视图切换和组织管理问题，并补充联系人批量加入组织能力。

新增：联系人批量加入组织

- 联系人多选后可批量登记到指定组织，固定联系人范围，过滤归档组织，并提供无组织空态和新建入口。
- 部分失败显示明细，重试只处理失败联系人；读取和保存期间锁定重复操作。

修复：导入、视图切换与组织布局

- 属性视图绑定和文档映射按 50 条分批并回读核实，修复 400+ 联系人导入只绑定 50 条的问题。
- 卡片/表格切换保留本地视图意图，避免旧偏好响应和刷新骨架屏造成闪烁。
- 修复组织管理添加成员区域错位，扩大桌面组织管理与资料编辑弹窗，移动端保持全屏。

验证：`pnpm check`、594 项单测、桌面/移动 UI 各 378/378、`pnpm build`、`pnpm check:release` 全部通过。

## [0.5.7] — 2026-10-14

本次发布把前几轮真实条件、性能和 UI 迭代收敛为可复用的设计系统，并完成原型、文档、回归与发布产物同步。

新增：统一设计令牌与组件规范

- 建立 Primitive → Semantic → Component 三层令牌，覆盖色彩、间距、字号、行高、圆角、阴影、层级、动效和控件尺寸。
- 增加令牌审计脚本与基线/收敛后 JSON，可用 pnpm audit:tokens 复现统计。

优化：跨页面视觉一致性

- 按钮、输入框、复选框、单选框、加载态与焦点环统一尺寸、状态和无障碍反馈；浅色/暗色主题共享语义变量。
- 关系图谱、虚拟联系人列表、错误反馈、原型与组件目录继续与真实实现保持同步。

修复：历史样式漂移

- 收敛公共样式中的重复硬编码，修复控件禁用/加载/焦点状态以及不同页面状态色不一致的问题。

验证：令牌覆盖率 38.86%→41.19%，颜色字面值 202→196，长度字面值 2,057→1,936，非 4px 网格长度 1,159→1,071，字号种类 29→28；完整 check、单测、桌面/移动 UI 回归、构建和发布门禁均通过。


后续变更记录放在这里，已发布内容见下方版本条目。

### 2026-10-14 联系人长列表与资源加载性能

本次按固定 1280×900 Chrome 视口、200 条分页、混合长文本/标签数据进行三次中位数 A/B 实测。5,000 条列表在启用窗口化后，首批卡片呈现 1,431.4→982.4ms、全量加载 12,322.2→1,698.5ms、扩展渲染 2,747.9→251.3ms；扩展 DOM 节点 176,276→945（减少 99.5%）；表格/卡片切换 2,175.0/4,248.6→44.7/49.3ms。首次稳定加载 CLS 两组均为 0.0028。合成滚动的偏移单独记录，不混作 CLS。此处数字为动态行高与触底锚点修正后的最终代码重跑中位数。

新增：联系人长列表窗口化

- 超过 600 条时，卡片和表格只挂载视口附近内容；筛选、排序、批量选择、分页和详情回焦继续使用完整名册。
- 性能采样改用混合高度联系人，并校验中段与底部的滚动位置和数据索引。

优化：图谱依赖与媒体加载

- Cytoscape 使用官方压缩 ESM 入口；入口 JS 减少 5,545 B、gzip 减少 1,685 B，构建仍保持单入口。
- 头像与 Logo 图片声明宽高并异步解码；组织 Logo 延迟加载，避免加载时布局变化。

修复：长列表窗口定位与焦点归属

- 禁用虚拟列表容器的浏览器自动滚动锚定，避免滚动中部时被推到列表底部；窗口即将卸载当前焦点项时，将焦点交给稳定列表容器。
- 移除未经验证的卡片 240px intrinsic 占位；移动空资料卡回到 140px 以内。
- 动态测量卡片行高并按稳定行锚点修正累计偏移；用户触底时保持底部位置，避免长资料加载后跳离末尾。

验证：390×844 手机视口下启用极端长姓名、邮箱和多标签数据，1,000/5,000 条卡片与表格的顶部、中部、底部窗口均通过定位断言。

限制与待办：路由级懒加载仍受单入口宿主约束，架构测试禁止运行期分块；上传头像/外链 Logo 未做格式转码，仓库也没有适合子集化的字体源文件；全部联系人仍需读取到内存。尚未有量化收益证据的重复样式/死导出清理本轮不做。

### 2026-10-14 统一错误反馈与关系恢复回归

本次把跨页面、跨数据源的失败提示统一为可理解、可重试的反馈，并验证关系部分成功后的显式恢复不会覆盖其他关系。

新增：关系部分成功恢复回归

- 双向解除一侧成功、另一侧失败时，人物详情显示“重新读取并继续关系操作”；再次操作只写未完成的一侧，并保留其他关系边。

新增：图谱数据源权限错误回归

- 组织数据源返回 403 时显示统一权限说明，不把内核路由或原始响应泄露到页面。

优化：错误提示跨页面收敛

- 首页、联系人、人物编辑、捕获、初始化、组织、图谱、迁移恢复和别名等入口统一使用请求错误文案；业务校验和并发冲突仍保留具体原因。
- 跨 iframe 的锁超时等 Error 仍保留“此次操作尚未执行”等恢复指引，避免降级为无上下文的笼统提示。

修复：图谱来源错误与联系人操作反馈

- 图谱按源聚合的权限、协议和传输错误先转换为友好文案再进入部分结果诊断；联系人批量操作不再把业务错误覆盖为“读取未完成”。

验证：关系定向 UI **8/8**、图谱权限定向 UI **2/2**、桌面 UI **373/373**、移动 UI **373/373**、单测 **586/586**、`pnpm check` 0 错误 / 0 警告；生产构建与 `pnpm check:release` 全部通过。

### 2026-10-14 真实数据链路、请求竞态与异常反馈

本次把隔离回归中发现的真实条件边界收口到服务层，确保失效读取、写后未知和重复提交都能被核实并给出可操作反馈。

新增：统一请求传输层

- 只读请求支持同键并发去重、传输失败限次重试、超时与调用方取消；写请求不自动重试。
- 名册和属性视图调用支持绕过过期共享请求，确保新请求结果不会被旧响应占用或覆盖。

新增：统一权限与异常文案

- 区分登录状态失效、无权限、超时、传输失败、协议异常和内核业务错误，并提供对应的中文重试指引。
- 组织列表读取失败保留“组织状态未核实”上下文和可定位细节，不再渲染成空组织。

优化：写操作一致性

- 联系人移除、批量移除和存量文档收编增加写后核验及组织级并发锁，未知结果不自动重放。
- 往来账本状态变更增加 `updatedAt` 快照校验；跟进创建必须使用稳定 `requestId`，同步失败可沿用原请求恢复。

修复：回归与交付

- 修复失效名册请求阻塞后续读取、组织错误态丢失未知状态、迁移夹具使用旧跟进参数等问题。
- 正式单测纳入权限错误展示器测试；桌面/移动 UI 回归均为 372/372，生产构建和发布门禁通过。

### 2026-10-14 并发资料保护与关系部分成功反馈

本次继续收紧多窗口编辑和关系双向写入的真实条件表现，避免旧草稿覆盖新资料，也避免部分关系写入时只显示笼统失败。

新增：组织资料并发快照

- 编辑组织资料时保存打开瞬间的基线；若其他窗口先修改，保存会拒绝覆盖并提示重新读取。

优化：关系写入反馈

- 关系写后核验区分全部成功、全部未核实和部分成功；部分双向关系会明确显示已更新与待核实数量，不自动重放。

修复：回归覆盖

- 增加组织资料并发覆盖单测，验证最新资料保留且旧草稿不会写入；类型检查和相关服务测试通过。

### 2026-10-14 全量交互验收与状态闭环

本次完成工作台导航、关系图谱、表单与数据操作的全量交互复核，补齐历史恢复、并发防重和字段级反馈。

新增：工作台视图历史恢复；图谱刷新与偏好保存的并发回归。

优化：邮箱、生日和设置数字项的字段级错误定位、聚焦和无障碍关联；加载、失败、空结果状态的可读反馈与重试入口。

修复：图谱按钮事件类型错误、刷新期间重复触发，以及隔离 UI 回归之间残留工作台历史状态导致的串页。

验证：桌面/移动 UI 各 372/372，单元与服务测试 568/568，类型检查、生产构建、原型契约和差异检查通过。

### 2026-10-13 关系图谱空态与隔离回归稳定性

本次让空名册时的关系图和文档引用图给出正确引导，并修复 UI 回归与本地预览共享依赖缓存造成的启动失败。

新增：关系图与文档引用图空名册回归

- 覆盖空态说明、可用的新建联系人入口，以及前往联系人入口的点击反馈。

优化：隔离 UI 回归缓存

- 每轮回归使用独立 Vite 临时缓存，避免测试页因旧优化依赖返回 504 而停在“运行中”。

修复：文档引用图空集合与空态说明

- 没有任何登记文档时返回已核实的空图，不再请求空白名单 SQL。
- 引用图空名册提示登记文档与双链条件；原型的引用模式空结果标题和说明同步更新。

验证：桌面 UI 361/361、移动 UI 362/362、宿主样式桌面 361/361、宿主样式移动 362/362；完整单测 568/568，类型检查 0 错误 / 0 警告，生产构建通过，原型契约 12 页面 / 61 锚点通过。隔离浏览器回归不代表真实思源内核或真机验收。

### 2026-10-12 关系图谱主视区与思源双链联动

本次更新让图谱成为首屏主体，补齐节点来源与对应组织入口，并改用不会修改思源原生图设置的只读引用投影。

优化：大画布与渐进展开

- 桌面与移动端均默认画布阅读；默认高度分别为 `clamp(520px, 68dvh, 880px)`、`clamp(400px, 58dvh, 640px)`，支持展开大图、适配、缩放和重新布局。1280×900 桌面截图中画布实测高 612px。
- 范围/分组/图例默认折叠，统计压缩为可读摘要；关系查询和来源诊断移至图后，画布、文本与导出共享展示快照。
- 引用边采用点线与来源说明，当前绘图为无向文档对投影，不绘制方向箭头或暗示已保留有向引用。

新增：来源文档与准确组织定位

- 文本节点及人物/组织信息卡可请求打开对应来源文档，并显示请求中、已派发或失败重试反馈；移动端只确认宿主收到打开请求，不声称目标页面已完成切换。来源说明引导用户从思源文档菜单进入原生图或反链。
- 组织节点按选中的 `orgDocId` 打开对应组织管理弹窗；不再只返回组织列表。
- 原型同步大画布、折叠探索、搜索空态、可操作画布工具、同源文本/导出及宿主来源说明，示例不会访问真实思源工作区。

修复：原生图配置副作用与读取边界

- 不再调用会保存调用方 `conf` 的 `/api/graph/getGraph`、`getLocalGraph`；通过已实证 SQL 只读 `refs` / `blocks`，不写入或恢复宿主原生图配置。
- 在分页前限制登记范围，按复合游标读取真实文档引用/回链；补齐读取预算、未登记或失联中心、权限拒绝及异常返回的明确失败反馈。

验证：图谱 UI 桌面模拟、移动模拟、宿主桌面、宿主移动四套基础定向回归各 20/20；本次“已请求打开”反馈调整后的图谱布局/来源入口子集四环境各 9/9。图谱/引用/导出单测 42/42，完整单测 568/568；引用隔离读取 7/7、API 专项 8/8；原型契约 53 个锚点通过；`pnpm check` 0 错误/0 警告，生产构建通过。宽泛过滤 UI 命令一次超时未计为通过。详见[图谱接入研究](GRAPH-RESEARCH-2026-10-12.md)；这些隔离证据不代替真实宿主原生图面板或真机验收。直接打开原生图面板、真实手机手势及历史成员 `former` 保留图谱连线仍未完成。

### 2026-10-12 原型落地与交互细节复核

本次更新继续按 UI 原型和 R54 视觉基线收口生产界面，并完成桌面、移动端、宿主主题和可访问性状态复核。

优化：原型与工作台视觉基线

- 工作台、首页今日行动、联系人、组织、设置和人物详情继续沿用白色内容面、冷蓝灰画布、青色操作和正常居中窗口。
- 今日行动在 320/390/768/1280px 下保持姓名、组织资料、提醒原因和处置按钮的稳定换行与对齐。
- 原型状态检查改为按 `data-screen` 页面锚点校验，避免原型页面增删后状态说明漂移。
- 原型状态检查补充状态样例、主题/视口、弹窗语义和别名删除确认锚点；状态条改为“原型覆盖”，明确演示数据不等于宿主验收。

新增：别名删除确认

- 人物详情的别名删除先展示目标和不可撤销影响，支持取消；确认期间锁定重复操作，失败保留原项便于重试。
- 隔离 UI 回归新增取消零写入、确认仅删除目标项、提交锁和成功反馈断言。

修复：单入口构建约束

- 工作台和关系图改为静态装配，移除运行时动态 `import()`；Vite 8 使用 `codeSplitting: false`，正式清理构建只生成 `dist/index.js`。

修复：交互反馈和可访问性

- 移动端 R54 视觉基线测试不再把底部导航误判为桌面侧栏宽度，保留移动导航、内容区和白色行动面板断言。
- 设置页未保存提示改为准确说明：切换分区保留草稿，返回工作台才触发关闭确认。
- 视图、筛选、列设置、移动工具和新建联系人补充资料收起时移除悬空 `aria-controls`，展开后再关联实际面板。
- 组织远程 Logo 加载失败时回退到默认组织图标，不显示破图占位。

验证：`pnpm check`、`pnpm test`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:ui:host`、行动区多断点截图、`node scripts/proto-status.mjs --check`、生产构建和 `git diff --check`。

### 2026-10-11 联系人、组织与人物详情窗口整理

本次更新统一人物详情为正常窗口，整理联系人资料和组织卡片，让长内容完整显示、操作位置清楚。

优化：人物详情统一使用正常窗口

- 联系人、首页、图谱和组织成员入口共用桌面居中宽窗口，手机端使用完整屏幕；移除原侧边抽屉模式。
- 窗口采用白色标题区、轻分隔线和统一字体；头部操作按实际可用宽度排列，长姓名和自定义分组允许换行。
- 保留上一位/下一位、返回入口、未保存保护、嵌套编辑和焦点循环。

优化：联系人与组织的信息层级

- 联系人资料摘要占完整卡片宽度，隐藏已核实的空字段；组织未知、称谓未知、历史经历和待核对组织继续明确显示。
- 电话、微信和邮箱按统一图标列对齐，长内容完整换行；合并名册加载进度与范围选择，减少重复留白。
- 组织 Logo 固定 40px，名称完整换行，简称与归档标识另行排列；归档卡片保持正常文字对比度。
- 原型同步人物窗口、联系人卡片/表格和组织卡片，演示数量与选择范围一致。

修复：内容溢出与弹窗层级

- 桌面联系人网格按内容撑开行高，防止长资料越过卡片并重叠下一行。
- 修复宿主 SVG 填充样式把 Lucide 描边图标显示为实心的问题。
- 调整详情内新建组织的窗口层级，防止资料窗口被详情遮罩盖住；子选择器处理 Esc 后不再连带关闭详情。
- 新建组织窗口使用自身的草稿与保存守卫，避免被父编辑器等待创建的状态阻断关闭；候选刷新后将焦点还给当前入口。
- 相关人选择器聚焦搜索框时保留滚动位置，避免自动滚动触发浮层关闭。
- 保存资料导致名册重建时，关闭详情按联系人 ID 恢复当前入口；等待读取期间用户转向其他控件时，保留新的焦点与滚动位置。
- 修复只有其他组织、毕业/离职历史或待核对组织时被误显示为空资料的问题。

新增：长内容与窗口交互验收

- 增加真实宿主样式下 320/390/768/1280px 明暗截图，检查长姓名、联系方式、大尺寸 Logo、简称、归档标识与居中窗口边界。
- 增加卡片资料语义、图标、窗口焦点循环、嵌套窗口、相关人浮层定位及关闭返回的 UI 回归。

验证：`pnpm check`（0 错误 / 0 警告）、`pnpm test`（558/558）、桌面 UI 342/342、移动模拟 UI 343/343、宿主样式 UI 342/342，以及 28 张最终截图均通过。原型脚本语法与 52 个静态 ID 检查、`pnpm build`、产物完整性与 SHA-256 校验、`git diff --check` 通过；手机验证使用隔离浏览器视口模拟。

### 2026-10-11 今日行动布局与长内容优化

本次更新重新整理首页行动清单，让提醒原因完整可读，联系人信息、分组和操作在不同宽度下保持清楚的层次。

优化：今日行动的对齐与视觉层级

- 标题说明与辅助操作分区排列，卡片内边距统一；行动按单列分组显示，以细分隔线区分逾期、今天、久未联系和从未互动。
- 姓名与资料概览、提醒原因、处理及更多操作各有稳定位置，操作按钮统一宽度，生日和逾期原因恢复语义色。
- 依据行动卡实际宽度调整布局；窄屏文字占满整行，操作收在下方，长姓名、多条提醒和组织资料完整换行。
- 原型同步分组、折叠、长内容与逾期顺延确认演示。
- 缩短逾期顺延按钮文案并保留完整无障碍说明；首页次级卡片按实际空间自动切换列数，避免平板侧栏挤压列表。

修复：首页列表的样式串扰

- 将行动行布局限定在今日行动卡内，恢复近期生日、久未联系和待办列表的独立布局。
- 修正共用卡片边距与通用控件样式覆盖行动区域样式的问题，避免额外留白和状态颜色丢失。
- 清除真实思源次按钮的默认主色内阴影，使常态、悬停和聚焦时的边界都遵循插件的统一控件配方。

新增：行动区长内容视觉验收

- 增加 320、390、768、1280px 明暗主题截图，验证姓名、资料、提醒原因与按钮无重叠、无截断且按钮对齐。
- 真实宿主样式切换时保留测试承载框高度，并检查行动区域确实滚动到截图可见位置。

验证：`pnpm check`（0 错误 / 0 警告）、桌面 UI 331/331、移动模拟 UI 332/332、宿主样式 UI 331/331、20 张最终截图、`pnpm build` 与 `git diff --check` 均通过。此次截图使用隔离工作台夹具；原型脚本语法与差异检查通过。

### 2026-10-11 青色品牌体系收口

本次更新将小驴人脉的主视觉从紫色统一调整为青色系，并以冷蓝灰画布和白色内容面保持页面轻盈、清晰。

新增：青色系品牌令牌

- 品牌渐变、主按钮、导航选中态、焦点环和组织节点使用青色语义令牌。
- 新增珊瑚色提醒配方，用于生日、提醒等需要注意但不属于主操作的状态。

优化：浅色与深色主题材质

- 浅色画布使用冷蓝灰，卡片、面板、弹窗和输入区统一保持白色。
- 深色选中底、图谱边界和浮层阴影改为青灰配方，降低紫色偏色并保持对比度。

修复：当前视觉文档与实现不一致

- 同步原型、视觉升级记录、路线图和功能计划中的当前色彩表述，避免继续把青色实现描述为紫色。
- 组织节点固定色与图例统一到青色组织色。

### 2026-10-11 功能链路与 UI 状态收口

本次更新围绕异步生命周期、设置联动和移动端操作反馈做全量复核，让页面在切换、读取失败和快速操作时保持可理解、可恢复。

新增：设置未保存状态与禁用原因提示

- 设置页在偏好发生修改后显示“有未保存修改”，无修改时保留保存入口但给出无需保存的悬停说明，避免快速操作时误吞保存。
- 资料体检或组织双链核对期间，设置分区导航显示进行中状态；联系人批量操作、范围选择和补录按钮补充明确的禁用原因。

新增：异步卸载回归覆盖

- 增加组织页旧版全量读取在卸载后丢弃迟到结果的 UI 回归，覆盖切页和重新挂载场景。

优化：整体交互与移动端收纳

- 联系人移动端筛选、保存视图、列设置与输入法视口变化保持草稿和浮层状态；从工具抽屉打开整理、导入或补录时先收起抽屉。
- 设置导航、状态提示、批量操作栏和组织卡片继续沿用统一的层级、焦点和触控尺寸规则。

修复：迟到响应与临时图谱范围

- 修复仪表盘刷新、组织列表读取和组织 Logo 文件读取在页面卸载后回填旧数据的问题。
- 修复关系图谱临时“组织中心”在其他窗口保存无关偏好后被错误切回持久化范围的问题。

验证：`pnpm check`、`pnpm test`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm test:ui:host`、`pnpm build`、`git diff --check`。

### 2026-10-11 工作台品牌头像

本次更新让工作台左上角品牌标识可按个人偏好调整，并与新原型保持一致，同时不影响联系人头像和组织 Logo。

新增：工作台品牌头像设置

- 通用设置中可选择“驴 / 我 / 人”、输入最多 4 个字符，或上传 PNG、JPG、WebP、GIF 图片。
- 图片仅保存为本地偏好，图片优先显示；移除图片后自动回退到文字头像，默认使用简洁“驴”字。

优化：头像显示与移动适配

- 工作台侧栏、设置预览和原型顶部使用固定尺寸、裁切和圆角，避免大图挤压文字或溢出。
- 明确工作台品牌头像与联系人头像、组织 Logo 的用途边界。

修复：头像数据校验与旧偏好兼容

- 拒绝远程地址、SVG 和超限图片，仅接受受控位图 data URL；旧版偏好缺少字段时自动回退默认头像。

验证：`pnpm check`、`pnpm test`、UI 桌面/移动/宿主回归、`pnpm build`、`git diff --check`。

### 2026-10-11 页面质感专项优化

本次更新围绕“材质层次、表面关系和页面呼吸感”做一轮统一收口，让原型与实际工作台在明暗主题、桌面和移动端保持一致的视觉深度。

新增：统一材质层令牌

- 增加画布环境光、表面高光、内层表面、发丝边框、面板阴影和浮起阴影令牌，并补齐暗色主题配方。
- 原型补充安静画布、三段表面层级和质感验收规则。

优化：全页面表面与层级

- 工作台背景、侧栏、页头、品牌标识、首页、联系人、组织、设置、编辑器和弹窗统一高光方向、边界和阴影强度。
- 搜索框、选择器、设置导航、关系信息块和进度控件增加克制的内层触感；移动端自动降低环境光和阴影，保留安全区与触控节奏。

修复：主题与交互状态的视觉一致性

- 修复第三方主题变量缺失时的颜色回退，避免卡片、浮层或控件与画布融为一体。
- 保持悬停、聚焦、按下、禁用和 reduced-motion 状态可识别，且不改变布局尺寸。

验证：`pnpm check`、`pnpm test`（555/555）、`pnpm test:ui`（330/330）、`pnpm test:ui:mobile`（331/331）、`pnpm build`、全页面明暗主题截图、`git diff --check`。

### 2026-10-11 高级感与精细度 UI 第二轮

本次更新在上一轮现代化改造基础上继续收束视觉层级，让原型和实际工作台在滚动、聚焦、悬停、按下和禁用状态下都保持一致、克制且有质感。

新增：细粒度视觉反馈

- 原型补充顶部半透明层、面板短强调线、指标卡强调线、列表行反馈和语义状态层。
- UI 规范新增精细化视觉验收，明确层级、焦点、密度和装饰克制标准。

优化：实际工作台的层次与控件质感

- 侧栏当前项增加位置锚点，输入框和下拉在悬停/聚焦时给出柔和边界，表格表头和弹窗标题层级更清楚。
- 卡片、控制面板、联系人行和仪表盘行补充 focus-within、悬停和禁用反馈；所有反馈不改变布局尺寸。

修复：原型与运行时状态表现不一致

- 同步按钮、输入框、Tab、分段控件、指标卡和导航项的 hover、active、focus-visible、disabled 状态。
- 保持 390px 移动端的单列/两列节奏、触控尺寸和安全区规则。

验证：`pnpm check`、`pnpm test`、`pnpm test:ui`、`pnpm test:ui:mobile`、`pnpm build`、`git diff --check`。

### 2026-10-11 参考图二次提炼与 UI 体系优化

本次更新结合用户提供的工作台参考图，进一步收束视觉层级、操作密度和移动端布局，让页面更安静、易扫描，也更容易找到下一步动作。

新增：现代化 UI 原型视觉配方

- 在原型规范页增加“聚焦页头、可下钻指标带、事项列表、上下文侧栏、资料覆盖进度”演示，并标明指标口径、事实来源和移动端折叠规则。
- 在 UI 系统规范中补充参考图提炼原则、视觉层级预算、密度切换和实现验收映射。

优化：运行时页面层级与操作节奏

- 内容画布改为中性表面，主色集中用于导航、主操作、状态和焦点，减少大面积着色带来的视觉干扰。
- 页头增加轻量分隔与层次；联系人、组织、图谱工具栏在窄屏下按“搜索 → 主要操作 → 次要操作”收纳，长标题和组织简介安全换行/截断。
- 首页指标卡、联系人卡片、设置导航、组织卡片和弹窗统一面板圆角、阴影和悬停反馈；禁用指标不再响应悬停提升。

修复：移动端与主题兼容细节

- 修复移动端页头搜索、联系人视图切换和图谱模式组在 390px 宽度下被挤压的问题，触控目标保持可操作尺寸。
- 补充主题变量 fallback、次级表面和卡片/面板/弹窗圆角令牌，避免第三方主题下视觉规则失效。

验证：`pnpm check`、`pnpm build`、`git diff --check`；完整 UI 回归将在本轮样式合并后继续执行。

### 2026-10-11 移动端输入与弹层交互修复

本次更新收口手机端软键盘、筛选浮层和底部工具抽屉之间的交互问题，确保输入、选择和打开对话框时状态连续。

优化：移动端浮层随视口变化保持可用

- “更多筛选”、保存视图和列设置在移动端遇到软键盘触发的 `resize/scroll` 时重新定位，保留输入焦点、筛选草稿和当前候选。

修复：移动端工具抽屉遮挡对话框

- 从“筛选与整理”打开整理、导入已有文档、vCard 或逐个补录前先关闭底部抽屉，避免抽屉遮挡新对话框或导致按钮无法操作。
- 修复手机端输入法弹出后筛选浮层被误关闭的问题；桌面端继续保留原有外部滚动/窗口变化关闭语义。

验证：`pnpm check`；`pnpm test` 555/555；桌面 UI 330/330；移动 UI 331/331；`git diff --check`。

### 2026-10-11 移动端本人换绑修复

本次更新修复移动端设置页选择本人换绑对象时，输入法弹出后选人浮层立即消失的问题。

优化：移动端选人交互

- 软键盘引起的视口 `resize/scroll` 会重新定位可搜索选人浮层，保留搜索焦点和候选列表。

修复：本人身份换绑无法选择

- 修复设置页“把本人身份改绑到其他已有联系人”在手机 WebView 中无法继续选择的问题；其他浮层仍按原有关闭规则工作。

验证：`pnpm check`；`pnpm test:ui:mobile` 331/331。

### 2026-10-11 OCR 接入调研登记

本次更新记录思源 3.8.7 alpha OCR 能力及正式版后的接入边界，暂不改变插件运行时行为。

新增：OCR 调研与后续方案

- 记录 Tesseract、PaddleOCR、AI OCR、配置/权限、加密资源、OCR 文本存储和稳定版接口差异，详见 [OCR 接入调研记录](OCR-RESEARCH-2026-10-11.md)。

优化：用户引导和降级规划

- 后续接入将采用能力探测、用户主动识别、字段逐项确认和未配置时的明确引导；AI OCR 单独提示图片外发与可能费用。

修复：无运行时代码修复

- alpha 阶段不新增 OCR 按钮、不依赖 alpha 设置端点，也不修改版本号或发布包。

## [0.5.6] — 2026-10-11

本版本完成全量 UI、独立内核和真实 browser-desktop 联合验收，修复 E2E 认证清理竞态，并收口联系人、本人档案和组织成员工作流。

新增：真实前端独立内核验收

- 增加真实 browser-desktop 双页面、组织成员编辑与归档恢复、生日、账本、别名、跟进和跨窗口联动验收记录。
- 独立内核写入、重启回读、迁移恢复和发布产物均使用隔离工作区。

优化：独立内核 E2E 认证与清理

- 首页面和第二页面导航前注入独立内核 `api.token`，避免匿名请求触发认证失败限流。
- 认证失败不再掩盖业务结果，临时笔记本可在测试结束后可靠清理。

修复：认证头与页面导航竞态

- 修复新版思源内核使用 `conf.api.token` 时真实浏览器请求缺失 `Authorization` 的问题。
- 修复第二隔离页面先导航后设置认证头造成的首屏请求竞态。

验证：`pnpm check`；`pnpm test` 555/555；桌面 UI 330/330；移动 UI 331/331；宿主样式 UI 330/330；独立内核加载、联系人 13/13、实际服务 9/9、真实 browser-desktop；构建和发布门禁均通过。

## [0.5.5] — 2026-10-10

这是一次联系人资料与关系操作修复版本，重点收口本人档案、异步加载和空关系数据的边界。

新增：联系人创建前置设置

- 新建联系人填写关系称谓时，可直接创建或指定本人档案；前置条件失败不会留下半成品，草稿和补充资料会保留。

优化：本人资料编辑与异步状态

- “我自己”编辑页支持工作单位和学校组织选择，隐藏自身关系称谓，并在读取期间保持稳定加载态。
- 导入、批量操作和资料编辑的忙碌按钮统一禁用，减少重复提交和误关闭。

修复：相关人读取与本人入口

- 兼容空关系单元格省略 `relation` 或 `blockIDs` 的返回形态；非空非法关系仍阻断写入并要求核实。
- 统一首页、搜索和详情入口的本人标记，修复部分入口无法编辑本人组织归属的问题。

验证：`pnpm check`、`pnpm test` 550/550、桌面 UI 326/326、移动 UI 327/327、宿主样式 UI 326/326、构建和发布门禁通过。

## [0.5.4] — 2026-10-09（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.5.4）

这是 v0.5.3 之后的小版本，收口全量审计发现的数据边界、异常反馈和发布可靠性问题。

新增：发布包校验

- 发布门禁实际计算并比对 `package.zip.sha256`，缺失、格式错误或不匹配时阻断发布。

优化：读取失败与跨页面状态

- 迁移包、交往回顾报表和导出统计严格读取，失败时显示错误，不再产生假空结果。
- 仪表盘使用统一时间快照，避免跨午夜时生日、久未联系和提醒日期不一致。
- 尚未开放的“建议”入口补充原因提示；统一当前状态文档与迁移包 12 类模块说明。

修复：提醒顺延与数据写入

- 久未联系“顺延 3 天/1 周/1 个月”改为一次性暂缓，不再永久改写联系节奏；撤销恢复原暂缓状态。
- 互动、跟进、联系节奏、收编索引、提醒和块 API 严格校验 ID、日期、枚举与字段类型，损坏或未知版本数据拒绝覆盖。
- UI 回归夹具改用合法稳定文档 ID，保留并发写入、备份合并和删除标记验证。

验证：`pnpm check` 0 errors / 0 warnings；单测 549/549；桌面 UI 322/322；移动 UI 323/323；宿主样式 UI 322/322；构建和发布门禁通过。真实思源宿主、Android 真机、真实多窗口仍需单独验收；CardDAV 在线同步尚未实现。

## [0.5.3] — 2026-10-09（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.5.3）

这是 v0.5.2 之后的小版本，收口组织资料、联系人扩展字段、生日历法选择、提醒处置和全页面交互审计。

### 新增

- **组织资料与新建组织**：组织资料支持简称、企查查链接、Logo、介绍、部门层级和自定义内容；联系人入口可直接选择或跳转新建组织。
- **联系人扩展资料**：新建和编辑联系人支持工作单位、学校、部门、与我的关系和组织任职日期，扩展内容可折叠填写。
- **生日历法选择**：生日字段可直接选择公历或农历模式，所有主要展示位置明确标注历法。
- **提醒处置与恢复**：生日提醒提供今天、未来 7 天、本年和长期不再提醒，设置页提供恢复入口和撤销操作。

### 优化

- 统一各页面的搜索、筛选、空态、失败态、忙态、重试和关闭守卫；补充移动布局与异步请求生命周期保护。
- vCard 导入导出、迁移包、组织候选、关系图设置和首页统计深链补充联动说明与状态反馈。
- 设置页明确 CardDAV 仍属于后续能力，当前通讯录交换方式为 vCard 文件。

### 修复

- 修复农历生日排序、非法日期键、组织候选读取失败、Logo 迟到回写、批量操作重复完成和提醒恢复后的状态一致性问题。

### 验证边界

- `pnpm check` 0 errors / 0 warnings；单测 549/549；桌面 322/322；移动 323/323；宿主 322/322；构建和发布门禁通过。
- 真实思源宿主、Android 真机、真实多窗口、原生图入口、任务管理器互读和 CardDAV 在线同步仍需单独验收。

## [0.5.2] — 2026-10-08（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.5.2）

这是 v0.5.1 之后的小版本，修复农历生日排序和联系人资料编辑入口。

### 新增

- **编辑页补充资料**：可直接填写“与我的关系”，并选择工作单位和学校；保存后写入关系称谓与组织归属，并刷新人物概览。
- **生日历法标注**：联系人卡片、列表、详情和首页生日均显示公历/农历，编辑农历生日时明确月日语义。

### 修复

- **农历生日排序**：`isLunar=true` 时直接按存储值的农历月日计算下一次发生日，不再先把输入日期错误地按公历转换。
- **编辑器关闭保护**：资料字段纳入未保存守卫，避免关系或组织选择在关闭时丢失。

### 验证边界

- `pnpm check`、`pnpm test` 539/539、桌面和移动隔离 UI 322/322、`pnpm build`、`pnpm check:release` 均通过。
- 真实思源宿主、Android 真机、真实多窗口、原生图入口和任务管理器互读仍需单独验收。

## [0.5.1] — 2026-10-08（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.5.1）

这是 v0.5.0 之后的补丁版本，包含自定义联系人分组和已验证的开发依赖更新。

### 新增

- **自定义联系人分组**：新建、编辑、资料补录、文档收编和批量编辑均可输入具体分组名称；已有自定义分组可回显并参与筛选。名称会去除首尾空格，空值和界面内部选项不会写入数据库。

### 文档与依赖

- README 恢复小驴插件系列介绍，并保留交流群信息；中英文安装链接统一指向 v0.5.1。
- 更新 `@lucide/svelte`、`@types/node`、`livereload`、`sass` 与 `vite` 的小版本/补丁版本；SiYuan 类型包仍保持在已验证的 1.2.7。
- 数据契约补充自定义分组语义与当前迁移包边界。

### 验证边界

- 已通过 `pnpm check`、`pnpm test`、桌面/移动 UI 回归、`pnpm build` 和 `pnpm check:release`；GitHub Actions build run `37761460576` 全部通过。
- 真实思源宿主、Android 真机、真实多窗口、原生图入口、任务管理器互读和集市可见性仍沿用 v0.5.0 的未验收边界。

## [0.5.0] — 2026-10-08（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.5.0）

这是两台开发机合并后的统一功能版本，基于 v0.4.1，包含组织与人物资料能力的补齐、移动端与无障碍体验收口，以及读写并发和失败恢复加固。

### 新增

- **人物独立备注**：详情页可为每个人填写自由文本，保存、编辑或清空都会回写对应人物文档；备注不计入互动统计，也不作为当前迁移 JSON 的独立条目导出。多窗口冲突、重复标记块和回读失败会保留现场并要求重新读取或重试。
- **组织关系深化**：组织成员分页与搜索选人、人物与组织双向文档区块、组织共同背景、只读体检与逐项修复，支持多组织、多段任职和归档恢复。
- **人物资料扩展**：人物别名、关系标签、资料档案与交换记录入口；联系人和组织候选支持稳定 ID、分页和规模保护。

### 改进

- 跟进草稿、联系节奏、偏好设置和跨窗口刷新增加并发保护、关闭守卫、失败重试与明确状态。
- 图谱、组织视图、人物详情和移动底部导航继续收口窄屏布局、焦点环、错误态、加载态与触控反馈。
- 完善无障碍语义、焦点迁移、移动筛选弹层和批量选择边界；联系人查询与重复候选扫描减少不必要的大规模计算。

### 修复与验证

- 修复关系区块同步、组织投影、任务对账、设置恢复和人员服务桥在迟到响应、未知写入结果及部分失败时的覆盖风险。
- 本版本通过 `pnpm check`（0 错误、0 警告）、`pnpm test`（537/537）、桌面 UI 回归（319/319）和移动视口 UI 回归（320/320）。

### 已知边界

- 真实思源宿主、Android 真机、真实多窗口并发、原生图入口、任务管理器互读和集市可见性仍需单独验收；隔离浏览器结果不替代这些验证。

## [0.4.1] — 2026-09-30（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.4.1）

v0.4.0 的紧急修复版：修复插件在真实宿主中无法加载（顶栏无入口按钮）的问题。

### 修复

- **插件加载失败**（v0.4.0 回归）：`data/interactions.ts` 与 `services/ai-extract.ts` 中的
  两处运行期动态 `import()` 在 CJS 产物中被 Rollup 拆成独立 chunk，`index.js` 顶层出现
  `require("./interactions-xxx.cjs")`——宿主插件 loader 的 require 只认 `siyuan`，
  加载即抛错（v0.3.0 发布产物中动态 import 均被内联，故未暴露）。两处已改为静态导入
  （均无循环依赖：其一与同文件既有静态导入同模块，其二目标模块不反向依赖本模块）。
- **防线**：`check:release` 新增产物形态门禁（dist 禁止独立 js chunk、index.js 的 require
  仅限 siyuan）；架构守门测试新增「全 src 禁运行期动态 import」。

## [0.4.0] — 2026-09-30（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.4.0）

v0.3.0 之后的第一个功能版本：P0 数据可信十四项收口 + 本人档案 / 组织模块 / 双图谱
三大能力（B11/B13/B14）与基础资料投影（B12）。实现与验收证据见 [PROGRESS](PROGRESS.md)
第 46~78 轮与 [PAGE-STATUS](PAGE-STATUS.md)；组织契约见 [DATA-CONTRACT](DATA-CONTRACT.md) §8。

### 新增

- **本人档案**（B11）：初始化后自动建档「我自己」并写身份标记（幂等续建）；名册与统计
  自动排除本人；联系人卡片「本人」徽标；设置页指定/改绑（显式操作，拒绝静默改绑）。
- **组织模块**（B13）：
  - 组织 = 文档 + `custom-lvct-org` 标记区块（不混入联系人数据库）；成员关系存
    `org-membership.json`（多组织/多段历史/在职离职，跨库 relation 经隔离内核实证否决）；
  - 工作台组织视图：组织卡片网格（活跃在前/归档垫底）、概要统计、侧栏正式导航、
    默认打开页可选组织；
  - 组织管理弹窗：新建、成员增删、成员字段行内编辑（部门/职位/加入/离开/状态，
    身份字段不可变、日期写前拒绝）、组织改名（renameDoc 实证接入）、归档/恢复
    （标记区块值 archived 语义，文档与成员记录保留）；
  - 人物详情：组织归属区块展示、直接添加/移除归属（候选排除已加入）；
  - **共同背景**：同组织联系人投影（重叠期间、同期/同组织区分——加入时间未知不推断
    同期；排除本人；零写入、不产生称谓）；点击同伴原地切换详情。
- **双图谱**（B14）：
  - 图谱页「关系图 / 文档引用」双模式：文档引用图以内核原生图数据为源
    （`getLocalGraph` 双向一度 / `getGraph` 全图，参数与元素字段经隔离内核实证），
    范围三态（以本人为中心 / 以联系人为中心 / 全部登记文档），登记集合过滤
    （无关笔记不进图），模式/范围/中心偏好持久化；
  - 图谱组织增强层：组织节点（方形组织色）与成员边（虚线）与关系边分源展示，
    成员边不参与关系查询（人物→组织→成员不算二度）；「显示组织」开关；
    组织节点点击跳组织视图 + hover 卡；
  - 按组织收窄（两模式共享，范围说明如实标注）；规模裁剪与空/失败/未建档三分降级。
- **基础资料投影**（B12）：联系人卡片「单位行」（组织名 · 部门，活跃口径）、表格
  「单位」可选列、会前简报组织行、选人提示组织关键词、Peek「组织归属」区块。

### 加固

- **P0 数据可信十四项收口**（第 47~60 轮）：读故障显式化（空结果与读失败可区分）、
  备份恢复可靠性、B07 任务对账、锁宽限重试、API 边界（超时拒绝不自动重试）、
  数据变化刷新、AI 候选安全写（受限补丁）、多步写入断点续做、识别目标裁决、
  关系写前回读防并发丢边、锚点扫描消歧、设置映射预校验、关闭守卫 busy 阻断、
  同步分项回报。
- **新内核端点经隔离 spike 实证后接入**：`/api/graph/getGraph`、`/api/graph/getLocalGraph`
  （conf 对象必带、边字段 from/to）、`/api/filetree/renameDoc`（path 为物理 .sy 路径）。

### 已知限制

- 打开思源原生图面板属前端域，插件侧通道待真机核对；真实宿主图中 `siyuan://blocks`
  链接是否成边待核对（B14.2）。
- `public/i18n/zh-CN.json`/`en.json` 文件名可能不被宿主加载（英文界面实际走中文回退），
  待真机确认后改名。
- 初始化向导续建只认「联系人总表」标题，宿主文档被改名会新建而非复用。
- 真实宿主/真机/多窗口验收按 [RELEASE](RELEASE.md) 分项进行。

## [0.3.0] — 2026-09-29（已发布：https://github.com/ai68298100/siyuan-contacts/releases/tag/v0.3.0）

真实使用反馈批次 2–5 全部落地的版本：移动端、首页行动区、快速录入、数据安全与
跟进原生待办同步。详细实现与验收证据见 [PROGRESS](PROGRESS.md) 与
[PAGE-STATUS](PAGE-STATUS.md)（十页状态矩阵）。

### 新增

- **可搜索选人器**（B03）：详情相关人、图谱关系中心/对比人物统一替换全量下拉；
  输入即筛、键盘上下+回车、分组标签提示、排除本人与已选。
- **资料完整度筛选与串行补录**（C03）：「更多筛选 → 资料完整度」四类缺口；
  「逐个补录」一人一屏只列缺失字段，保存进下一位，不清空已有资料。
- **粘贴并识别**（FAST-01.1/01.2）：新建/编辑联系人「📋 粘贴并识别」——本地解析名片文字、
  聊天记录、键值清单、frontmatter、表格行；电话/生日规范化并保留原文；冲突默认不覆盖；
  可复制空白模板。
- **识别资料**（FAST-01.3）：编辑器右键「人脉：识别资料」——选中文本（带字数）或整篇文档
  本地识别；人物文档→补充此联系人、普通笔记→新建预填；不误读其他窗口。
- **AI 结构化抽取**（FAST-01.4）：捕获 AI 分析升级为版本化 JSON 四类候选（资料补充/互动事实/
  跟进候选/关系候选），分组勾选确认后写入；非法日期/超限丢弃并计数；关系候选仅展示不写库；
  无契约字段不静默入库。
- **今日行动分组折叠**（B01）：逾期/今天/本周/久未联系/从未互动五组，组头计数可折叠；
  「从未互动」单独归组默认折叠，按最近收编倒序（C02）。
- **行内快捷处置与提醒暂缓**（B08）：生日「跳过本年」、久未联系「顺延 3 天/1 周/1 月/不再提醒」、
  从未互动「今天先跳过」；新存储 `reminder-dismissals.json` 只屏蔽提醒呈现、不改统计口径；
  设置页「已暂缓的提醒」一键恢复；操作后通知带「撤销」（C06 会话内撤销，六类处置覆盖）。
- **收编宽限期**（C02）：新收编联系人默认 14 天（可调，0=关闭）不计入「从未互动」提醒；
  「从未互动」组「全部顺延 30 天」批量安顿，可一次性撤销；新存储 `person-registry.json`
  收编时间索引。
- **资料体检**（C04/FUNC-01.4）：设置页十类只读巡检（缺电话/缺生日/缺联系方式/无分组无标签/
  可疑生日/悬空关系/跟进不可达/孤儿互动/疑似重复/长期无互动），「查看这 N 人」跳转联系人页聚焦。
- **完整迁移包**（C08/FUNC-01.6）：互动+跟进+节奏+提醒暂缓+收编索引+模板六模块合并导出与恢复
  （模块预览→确认合并，现状优先不重复）；明示非思源原生数据字节级备份、不含锚点。
- **跟进 → 原生待办双向同步**（B07）：跟进以原生任务块写入人物文档（`custom-lvct-followup`
  关联键可反查），文档勾选/取消/改期/删除与插件库双向收敛；文档为准、不产生重复任务
  （契约 §3.1，隔离内核实证 12/12；真机核对待作者）。
- **锚点找回**（B09-8/FUNC-01.8）：设置页重绑弹窗「扫描全库候选（只读）」——遍历笔记本找
  「联系人总表」与数据库块，按字段对回数排序候选；零写入、不自动建第二套数据。
- **一键建跟进**（C07）：行动区「⋯ → 建跟进（联系一下）」默认今天+7 天。
- **首页各列表「查看全部」**（FUNC-01.1）：生日/久未联系/待办跟进服务层不再静默截断，
  超出首屏给「查看全部（共 N 条）」。
- **跨窗口刷新**（FUNC-01.7）：其他窗口的数据变更防抖通知本窗口原地刷新（筛选/Peek 上下文
  保留）；草稿编辑中给可见提示不静默覆盖。

### 改进

- **移动端**（B09）：联系人工具栏收纳为「搜索 + 视图切换 + 新建 + 筛选与整理」底部弹层（B09-1）；
  人物卡片内容自适应不再大片留白（B09-2）；全局头部按视图显隐、触控目标 ≥40px、底部导航
  短标签（B09-3/5/9）；待办跟进按钮组换行修复（B09-6）；工作空间/联动低频区块移动默认收起（B09-7）。
- **视觉**：四级表面层级与卡片静态阴影（UX-01.1）；公共控件层统一按钮/输入框/焦点环观感，
  宿主黑色描边替换为柔和描边（UX-01.2）；导航文字逐字竖排修复（UX-01.3）；联系人头像按
  分组着色、图谱与图例色板一致（UX-01.4）；详情头部 56px 分组色头像与 meta 行（UX-01.6）；
  图谱紧凑工具栏与柔和径向背景（UX-01.7）；设置导航柔和化（UX-01.8）；向导 64px 渐变 logo、
  居中布局与运行时进度条（UX-01.9）；emoji 换语义图标、相对时间文案统一（UX-01.11）。
- **视觉现代化第一批**（UX-02）：动效系统（按钮回压/卡片悬停提升/浮层 pop-in 入场，
  支持减弱动效偏好）；统计卡重设计（渐变大数字 + 语义图标章 + 悬停提升）；状态标记与
  通用标签胶囊化（描边改色调软填充）；关系图谱质感（节点光晕、画布点阵网格、加粗曲边）。
- **视觉现代化第二批**（UX-02）：联系人视图切换改 iOS 分段控件；工具栏拥挤时整钮换行，
  修复按钮汉字竖排；列设置/组合筛选面板与图谱悬停卡玻璃质感（模糊背景，自动回落）；
  行动区快捷按钮色调化；空状态错误态与加载骨架精修。
- **视觉现代化第三批**（UX-02）：对话框入场动效（桌面缩放淡入、移动端底部滑入，
  支持减弱动效偏好）；设置面板卡片阴影统一与行距优化。
- **视觉现代化第四批**（UX-02）：人物详情键值标签不再竖排折行（「下次生日」等四字标签）；
  初始化向导预检清单左对齐、「开始初始化」升级为品牌渐变主按钮；关系图谱的适应/缩放/
  重新布局/刷新收进画布右下角浮动按钮簇，画布撑满工作台（移动端工具栏高度减半）；
  移动端人物详情「跟进计划」录入行的日期选择器恢复可见、「添加计划」按钮不再竖排。
- **关闭守卫**（B06）：所有弹窗/分区切换统一三选一弹窗（保存并离开/放弃/取消）+ 字段级改动明细，
  替代宿主原生 confirm。
- **宿主样式基线**（C01）：隔离回归注入真实思源 base.css 与主题变量，宿主下浮层裁剪类缺陷
  可在发布前复现。

### 已知限制

- 类型化关系（B05/C05）待作者批准立项，本期维持无向「相关人」。
- AI 真实端点、任务块收敛、迁移演练的真机核对 Host pending（按作者要求跳过隔离外验证）。
- 迁移包为插件自管数据聚合，不含思源原生数据与锚点，非字节级备份。

## [0.2.1] — 2026-09-28

修复首次引导（初始化向导）在真实宿主上的两个阻塞缺陷；v0.2.0 首发用户可能停在
「已存在同名笔记本「人脉」」而无法继续（首次启动实故报告）。证据与复现见
[PROGRESS](PROGRESS.md) 与 `scripts/spike/init-resume-spike.mjs`（隔离内核 21/21）。

### 修复

- **首次初始化必失败**：写入端点 `insertBlock` 的返回体是事务结果数组
  （`[{doOperations:[…]}]`），api 层此前按对象读取，建库第一步抛「未返回新块 ID」。
  现按数组消费（两种形状都容忍），`insertBlock` 的 DOM 与 markdown 两种写入同时修复。
- **数据库物化参数错误**：`renderAttributeView` 的 `createIfNotExist` 传了 `false`，
  全新数据库块上内核返回 `attribute view not found`；改为 `true`（物化后调用幂等）。
- **重试永远撞名**：初始化链改为**幂等可续建**——按名复用已有笔记本、按标题找回
  「联系人总表」、按 `type='av'` 找回数据库块并从 `blocks.markdown` 还原 `avId`、
  按列名+类型对账只补缺失列、回链列已在则跳过双向配置；不重复建、不删除任何已有内容。

### 新增

- **向导预检与续建入口**：运行前显示「将新建 / 将复用哪些内容」并支持「重新检测」；
  失败后按钮变为「继续初始化」，提示已建成的部分会被保留、可从断点续建。
- 双语键表扩至 452 对（新增初始化预检与进度步骤 30 个键，zh-CN 与 English parity 守门）。

### 验证

- 单测 140/140（新增 `tests/init-plan.test.ts`：列对账与 avID 还原 9 项）；桌面隔离
  回归 60/60、移动视口回归 61/61（各新增全新初始化、续建、向导失败可继续 3 项）；
  真内核联系人流程 E2E 10/10；生产构建与发布门禁通过。
- 实际宿主、真机与实际多窗口验收未执行（按作者要求跳过），本补丁验收证据来自隔离内核
  （v3.8.5）与隔离浏览器。

## [0.2.0] 候选（candidate）— 2026-09-28

自 v0.1.0 以来的 16 项增量功能，按主题分组。详细实现与验收证据见 [PROGRESS](PROGRESS.md)。

### 查人与整理

- **新增 统一导出中心**：设置「数据」集中导出全量名册 vCard 与互动事件 JSON，显示数量并明示备份边界。（F01）
- **新增 联系人显示偏好**：卡片/表格默认形态、表格列显隐与顺序持久化；「姓名」列固定显示。（F02）
- **新增 组合筛选**：标签全部/任一、最近互动日期范围、从未联系；生效条件可视、可逐项清除。（F03）
- **新增 保存常用视图**：命名保存筛选与排序，应用时按当次名册重新求值；支持改名/覆盖/删除。（F04）
- **新增 疑似重复人物检查**：按规范化电话/邮箱与同名给候选与理由，并排资料、只提示不合并。（F13）

### 主动联系闭环

- **新增 跟进事项**：日期型联系计划，支持语义化推迟（明天/三天后/下周一/一个月后/指定日期）、完成、取消与重开；完成不自动写互动。（F05）
- **新增 按人物联系节奏**：为个人覆盖久未联系阈值或暂停提醒，仅影响首页提醒、不写数据库字段。（F06）
- **新增 今日行动清单**：生日、联系节奏与跟进事项三源按人聚合，一人一卡多原因徽标，逾期可批量顺延到今天。（F07）
- **新增 打开工作台关注摘要**：当日摘要横幅（数量与行动清单同源），可当日不再展示；不发送宿主通知。（F08）

### 记录与回顾

- **新增 互动记录模板**：内置见面/电话/聚会模板，支持 `{{姓名}}` 等本地变量；应用不覆盖草稿、不自动提交。（F09）
- **新增 互动日期回顾**：日期范围、最近 30/90 天快捷项、按月分组与「历史上的今天」。（F10）
- **新增 会面简报 Markdown 导出**：资料、最近互动、未完成跟进、重要日期、相关人物与共同出席，预览与下载一致。（F11）
- **新增 交往回顾报表**：按月/自选区间的互动次数、同场活动数、联系人数、来源分布、Top 排行与上期对比，口径可解释。（F12）

### 导入与迁移

- **vCard 导入诊断**：逐项三段报告单（成功/跳过/失败/待核对），重试前先核对名册，不重复建人。（F14）
- **互动备份差异明细**：合并前按事件预览将新增/将跳过与删除标记影响，人物不可达显式标注。（F15）
- **关系查询结果导出**：路径链式呈现并可导出 Markdown 说明，含图规模、筛选条件与范围免责。（F16）
- **重复检查**（见 F13）与**图谱结果导出**（见 F16）同属 D 批整理与迁移主题。

### 其他

- 首页/图谱/报表/详情/档案条/捕获向导/初始化向导等接入双语键表（zh-CN 与 English，423 对，parity 守门）。
- 设置页「关于」版本号动态化；移动端与桌面隔离回归持续扩展。

### 范围与边界

- 实际宿主、真机与实际多窗口验证按作者要求跳过，未计为通过；详见 [RELEASE](RELEASE.md) 手工验收表。
- 服务层失败原因与原生确认弹窗文案以中文为主（已知限制）。

## [0.1.0] — 2026-09-27

首版发布：联系人管理（含存量笔记收编）、关系图谱、相关人物双链区块、农历生日提醒、从笔记捕获（含 AI 抽取）、人物文档档案条、`window.LvContacts` 人员服务桥。

### English summary (0.2.0 candidate)

16 incremental features on top of v0.1.0: export center, display preferences and saved views, combined filters, duplicate checking, follow-ups, per-person cadences, today action list, opening summary, note templates, interaction date review ("on this day" included), briefing Markdown export, interaction review report, vCard import diagnosis with roster-checked retry, backup diff details, and graph result export — all local-first, explainable, and covered by isolated browser/unit tests. See [PROGRESS](PROGRESS.md) for details.

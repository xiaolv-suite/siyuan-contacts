# 当前开发状态（唯一短摘要）

更新：2026-12-16（v2026.12.19.1 发布候选准备）。本文件是当前状态入口；旧 STATUS/HANDOFF 与路线文档保留历史，不作为当前测试或发布结论。

- 源码版本：`2026.12.19.1`；单仓小版本（不升其它插件版本），基于 `origin/main` `07a6d15`（承接 `v2026.12.19` 地图 P0 `184663d` 与可选高德在线底图 `07a6d15`）。本版仅准备发布候选；未 tag、未 Release、未同步 6806/6807，公开 Release 与已安装版本须分别实查。
- 本版内容：
  - 离线地图 P0 内容增强：四视角「1 人 = 1 主锚点，不重复计人」口径/说明/统计；工作/居住/求学/籍贯可叠加角色图层（默认关、每城每角色去重、不改主气泡人数）；单人全部角色地址与跨城弧线（短标签 + 完整 tooltip，同城多址只列清）；城市 ↔ 抽屉 ↔ 人 ↔ 详情/名册双向联动；地图隐私三级（默认城市级 / 区县级 / 精确点·仅本机，UI 本地状态不进导出/备份/同步，导出保持城市级，无街道/原文/坐标数字）；同城精确点仅精确模式 + 选中城市 + 已手动保存 GCJ-02 坐标，同址聚合双色 marker，无自动地理编码/网络。
  - 可选高德 JS API 2.0 在线底图（默认关闭）：仅主动开启并配置自备 Web 端 JS API Key（安全密钥可选/新 Key 通常必填）后动态加载官方 Loader，不打包 SDK/瓦片、不自动加载；Key/安全密钥仅明文存本机 localStorage，不进导出/备份/云同步；主城市/角色图层/精确点 marker 对齐离线隐私口径，Marker 偏移与 zIndex 防遮挡、角色/精确点仅装饰不拦截点击；浅/深色主题切换、在线缩放/复位、marker 点击联动抽屉；失败/超时/无网/Key 无效统一通用错误并自动回退离线示意底图，不自动循环重试；不向高德发送姓名/电话/备注/完整地址，不调用 geocode/路线/搜索等；保留高德底图 Logo/版权、不编造审图号；UI 明示个人配额与商业用途需高德授权。
- 验证口径（2026-12-16 本地执行）：`pnpm check`（0 error / 0 warning）；全量 `pnpm test:unit` **1707/1707** 通过；`pnpm build` 通过（`dist/index.js` raw 2,211,955 B、`dist/chunks/offline-map.js` 369,411 B、`dist/index.css` 674,856 B）；`pnpm check:bundle` 通过（gzip 677,383 B ≤ ratchet 700,486 B；baseline 686,751 B + 2%，余量 +23,103 B / +3.3%；hard 760,000 B，warn 700,000 B）；`pnpm check:release` 全部 PASS；`node scripts/audit-design-tokens.mjs` exit 0（48 files / 19817 declarations / 568 token declarations / 5731 token usages / coverage 28.92%）。本地构建 `package.zip` 2,440,844 B（SHA-256 `6a978225942eeb55f6d65acf903f0fe743b302e95df1b7c1271d8147d94f5d5d`，本地 sidecar 仅供本地门禁，发行哈希以 tag CI 为准）。
- 产物扫描：`dist/chunks/offline-map.js` 含官方 Loader/安全配置实现（高德相关字符串均在离线地图分包）；`dist/index.js` 对 `webapi.amap.com`、`_AMapSecurityConfig`、`securityJsCode`、`AMapLoader` 命中均为 0；`dist/plugin.json` 版本 `2026.12.19.1`，`dist/README*.md` 已同步 `v2026.12.19.1`。
- 已知边界：高德在线底图真实 Key 在线效果未用真实 Key 验证；真实宿主/真机走查、正式 tag/ Release 产物与 sidecar、6806/6807 同步待 lead 复核与发版执行；在线底图默认关闭且需自备高德 Key，个人配额有限、商业用途需自行取得高德授权；本版未声明已发版。
- 下一步：等待 lead 真机/Release 复核与发版授权；由 tag CI 生成正式产物与 sidecar 后再同步 6806。

# 当前开发状态（唯一短摘要）

更新：2026-12-15（v2026.12.18 发布候选准备）。本文件是当前状态入口；旧 STATUS/HANDOFF 与路线文档保留历史，不作为当前测试或发布结论。

- 源码版本：`2026.12.18`；候选分支 `release/2026.12.18` 基线 `origin/main` `1de3e16`。本版仅准备发布候选；未 tag、未 Release、未同步 6806/6807，公开 Release 与已安装版本须分别实查。
- 本版内容：RM1 8.7 MB 隔离大库复测脚本；RM2 写前严格准入（3.9 加密本拒绝、失败 fail-closed、3.8 兼容放行）；RM3 迁移快照/回滚补齐与业务键现状优先；RM4 组织成员共用写锁、社交偏好墓碑与通知完整 docId；RM5 测试/发布接线（72 项 `.cjs`、桌面/移动 UI 530/530 阻塞）；RM6 媒体资源化（新图写 `assets/…` 并回读、IAL 宽松兜底、迁移缺失资源 `missingAssets` 可见提示）；GH3 雷切退役表面能力协商；GH5 Noto CJK 字体证据与夹具稳定；lv-kit 同步。
- 验证口径：全量 `pnpm test`（unit 1666 + ecosystem 72）、`pnpm check`、`pnpm build`、`pnpm check:release`、`pnpm check:bundle` 通过；主包 gzip 673,874 B / 棘轮 700,486 B（余 26,612 B）。真实宿主、双端同步、CardDAV 等仍按 UNIFIED-BACKLOG-POOL 与走查报告待验。
- 已知边界：RM6 真机 `/api/asset/upload`、`GET /assets/…`、`flushTransaction`、IAL 转义未验；原生资源选择器前导斜杠 `/assets/…` 会被拒；性能基准是数据层非 Electron 首屏；sidecar 须由发版实际 zip 生成；RM4 五条记账后续未修；390px `.lvct-graph-mode` 6px 横向滚动留后续；LP5 仍 blocked，不在本版。
- 下一步：等待发版授权，由 tag CI 生成正式产物与 sidecar 后再同步 6806。

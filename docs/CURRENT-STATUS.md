# 当前开发状态（唯一短摘要）

更新：2026-12-17（v2026.12.22 发布候选准备）。本文件是当前状态入口；旧 STATUS/HANDOFF 与路线文档保留历史，不作为当前测试或发布结论。

- 源码版本：`2026.12.22`。本版仅准备发布候选；未 tag、未 Release、未同步 6806/6807，公开 Release 与已安装版本须分别实查。
- 本版内容：地图移动首屏图层抽屉（CT-B1）、地图新增文案全量英文 i18n（CT-B2）、Key 面板获取说明且不自动外链（CT-B3）、`.lvct-graph-mode` 390 图谱 6px 横溢修复与地图字号 ≥12px（CT-B5）；不改用户 Markdown。
- 验证口径：`pnpm check`、`pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录；本地测试不替代真实宿主/真机验收。
- 产物扫描：`dist/plugin.json` 版本以构建后实测为准，`dist/README*.md` 同步 `v2026.12.22`。
- 已知边界：高德在线底图真实 Key 在线效果未用真实 Key 验证；真实宿主/真机走查、正式 tag/ Release 产物与 sidecar、6806/6807 同步待 lead 复核与发版执行；本版未声明已发版。
- 下一步：等待 lead 真机/Release 复核与发版授权；由 tag CI 生成正式产物与 sidecar 后再同步 6806。

## 开放待办与历史归档（G0-3，2026-12-17）

- 当前开放待办只在本文件维护；历史 TODO/ROADMAP/backlog 池已移至 [docs/archive/README.md](archive/README.md)，原路径（除特殊说明外）保留短指针。
- 归档注记：已落地但仍可能挂旧状态的代表项：FEAT-01（多参与者活动→日记同场汇总）、FEAT-03（组织部门改名级联）已落地，不再重复排期；开放待办只在 docs/CURRENT-STATUS.md 维护。

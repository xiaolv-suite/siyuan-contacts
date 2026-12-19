# 当前开发状态（唯一短摘要）

更新：2026-12-19（v2026.12.28 已发布 GitHub Release；本地候选已升版 2026.12.29 进入发版准备：构建、门禁与快照进行中，未 push、未打 tag）。
- Release 实际构建（2026-12-19，v2026.12.29 tag CI Linux）：`package.zip` 2508333 B / SHA-256 `4e3eb7afc9f0145d74580f10f66d9880f750a1b9d94e83485a18e052510ae5c9`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照字节不同，内容等价）。

- 源码版本：`2026.12.29`（发版准备中）。v2026.12.28 已发布 GitHub Release（`package.zip` 2487673 B / SHA-256 `98c94207aa59ce3fe54af8ef652523bb752a04775e11a456c587445eb5ce3024`）；本机 live 同步由后续发布流程执行，公开 Release 与已安装版本须分别实查。
- 本版内容：不新增功能；同步共享 lv-kit K-01 通知套件零行为瘦身与 K-02 罗盘 `lv-kit-capture.js` 懒分包（备份/恢复族并入 `lv-kit-vault.js`），发布门禁白名单同步登记 `lv-kit-capture.js`；不改用户 Markdown，阶段 1 项按 cut line 顺延。
- 验证口径：`pnpm check`、`pnpm test`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录；本地测试不替代真实宿主/真机验收。
- 产物扫描：`dist/plugin.json` 版本以构建后实测为准，`dist/README*.md` 同步 `v2026.12.28`。
- 已知边界：高德在线底图真实 Key 在线效果未用真实 Key 验证；真实宿主/真机走查与 6806/6807 同步待 lead 另行安排；v2026.12.28 tag/Release 已发布并完成 sidecar 回写。
- 下一步：live 同步与发版后复核由 lead 另行安排。

## 开放待办与历史归档（G0-3，2026-12-17）

- 当前开放待办只在本文件维护；历史 TODO/ROADMAP/backlog 池已移至 [docs/archive/README.md](archive/README.md)，原路径（除特殊说明外）保留短指针。
- 归档注记：已落地但仍可能挂旧状态的代表项：FEAT-01（多参与者活动→日记同场汇总）、FEAT-03（组织部门改名级联）已落地，不再重复排期；开放待办只在 docs/CURRENT-STATUS.md 维护。

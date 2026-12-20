# 当前开发状态（唯一短摘要）

更新：2026-12-20（v2026.12.28、v2026.12.29、v2026.12.30、v2026.12.31、v2026.12.32 已发布 GitHub Release；v2026.12.32 由 CI 自动发布，run success；本机 live 同步由后续发布流程执行）。
- Release 实际构建（2026-12-20，v2026.12.32 tag CI Linux）：`package.zip` 2607585 B / SHA-256 `6003c28ad16ecc57202ec112a3179bfddd6246b957267fc2b304f7bdf7d7633a`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2607583 B，SHA 不同，内容等价）。
- Release 实际构建（2026-12-20，v2026.12.31 tag CI Linux）：`package.zip` 2564987 B / SHA-256 `24eafc1833538409b7a0cd5b794d604815bad00edcf9837744f79dab9a496f23`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2564987 B，SHA 不同，内容等价）。
- Release 实际构建（2026-12-20，v2026.12.30 tag CI Linux）：`package.zip` 2532152 B / SHA-256 `199f0cfc8f6344b51c94777af293722149036a756bf743e5daa95e9697250c6f`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2532153 B 字节不同，内容等价）。
- Release 实际构建（2026-12-19，v2026.12.29 tag CI Linux）：`package.zip` 2508333 B / SHA-256 `4e3eb7afc9f0145d74580f10f66d9880f750a1b9d94e83485a18e052510ae5c9`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照字节不同，内容等价）。
- 本地构建（2026-12-20，Windows，v2026.12.32 发版准备）：`package.zip` 2607583 B / SHA-256 `9bfe4242fb14d7d4f8f162f583212e71196c0c613bac3b5299bc54eecdb91683`（`package.zip.sha256` 已回填本地真值）；`dist/index.js` 2351842 B（gzip 721131 B）、`dist/index.css` 706528 B、`dist/plugin.json` 2180 B；`check:bundle` PASS（721131 ≤ 721162，ratchet 707022 +2% 余 31 B；700000 warn 线仅告警）。最终发行资产以 `v2026.12.32` tag CI Release 为准并另行回写。

- 源码版本：`2026.12.32`（已发布 GitHub Release；本次发行以 Release 实际资产为准）。v2026.12.31 已发布 GitHub Release（`package.zip` 2564987 B / SHA-256 `24eafc1833538409b7a0cd5b794d604815bad00edcf9837744f79dab9a496f23`）；本机 live 同步由后续发布流程执行，公开 Release 与已安装版本须分别实查。
- v2026.12.32 本版范围：八仓统一 CalVer；本仓同步共享层 KIT P1 批次（KIT-01 顶栏入口收敛与恢复、KIT-13 外部桥/打卡对账防护、KIT-06/07/08 AI 路由与密钥单写入口/默认拒绝、KIT-09 流式 reader 释放与精确回退、KIT-10/11 router/gate/ui-prefs/notice 生命周期、KIT-04/05 提示先投递后隐藏与外部弹窗默认关闭），修复人脉 UI 回归（D-0043 首页 4 处断言、窄容器联系人搜索框 291px 下限）并完成 CI/生态可靠性 74 项接线；不改用户原始 Markdown 与数据模型；预算基线按批准最小增量同步（hard 上限不变）。
- 历史版本内容（v2026.12.31）：P1 快修 CT-02/03/04/05 与共享层 KIT-02 快照/DR 无损化（非 UI 文案 i18n 与 error-code 映射、互动/跟进→打卡持久化对账、整篇识别改走 exportMdContent、地图外链统一高德通道）；不改用户 Markdown。
- 历史版本内容（v2026.12.30）：首页重排收口与统计区双语/断点无缝、全仓字号 ≥12px 与对比度 ≥4.5:1、补齐 125 个缺失 i18n key 与共享 lv-kit B「现代卡片」；不改用户 Markdown。
- 历史版本内容（v2026.12.29）：同步共享 lv-kit K-01/K-02 分包并完成 Q 波体验修复；不改用户 Markdown。
- 验证口径：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录；本地测试不替代真实宿主/真机验收。
- 产物扫描：`dist/plugin.json` 版本以构建后实测为准，`dist/README*.md` 随版本同步到 `v2026.12.32`。
- 已知边界：高德在线底图真实 Key 在线效果未用真实 Key 验证；真实宿主/真机走查与 6806/6807 同步待 lead 另行安排；v2026.12.28 tag/Release 已发布并完成 sidecar 回写。
- 下一步：live 同步与发版后复核由 lead 另行安排。

## 开放待办与历史归档（G0-3，2026-12-17）

- 当前开放待办只在本文件维护；历史 TODO/ROADMAP/backlog 池已移至 [docs/archive/README.md](archive/README.md)，原路径（除特殊说明外）保留短指针。
- 归档注记：已落地但仍可能挂旧状态的代表项：FEAT-01（多参与者活动→日记同场汇总）、FEAT-03（组织部门改名级联）已落地，不再重复排期；开放待办只在 docs/CURRENT-STATUS.md 维护。

# 当前开发状态（唯一短摘要）

更新：2026-12-21（v2026.12.28、v2026.12.29、v2026.12.30、v2026.12.31、v2026.12.32、v2026.12.33 已发布 GitHub Release；v2026.12.33 由 tag CI 自动发布（release id 490178450），run success；v2026.12.33.1 人脉单仓小版本已由 tag CI 自动发布（release id 490719860），run success；本机 live 同步由后续发布流程执行）。
- Release 实际构建（2026-12-21，v2026.12.33.1 tag CI Linux，release id 490719860）：`package.zip` 2646132 B / SHA-256 `4faa351c3b28794072d94c5edc83e33fcc94a0aaa81fc0a29f95419fa2585576`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2646132 B / SHA-256 `a4757524f06bf0a27929259d47983ba337525e2fd2de33af357545c05d2b8ea3`，同字节、Linux SHA 不同，内容等价）。
- Release 实际构建（2026-12-20，v2026.12.33 tag CI Linux，release id 490178450）：`package.zip` 2610548 B / SHA-256 `2fb7b6b147e1c5b6d1bf1392cab6c07253f6d0b53d9709ca5b9143a05834fe81`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2610550 B，SHA 不同，内容等价）。
- Release 实际构建（2026-12-20，v2026.12.32 tag CI Linux）：`package.zip` 2607585 B / SHA-256 `6003c28ad16ecc57202ec112a3179bfddd6246b957267fc2b304f7bdf7d7633a`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2607583 B，SHA 不同，内容等价）。
- Release 实际构建（2026-12-20，v2026.12.31 tag CI Linux）：`package.zip` 2564987 B / SHA-256 `24eafc1833538409b7a0cd5b794d604815bad00edcf9837744f79dab9a496f23`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2564987 B，SHA 不同，内容等价）。
- Release 实际构建（2026-12-20，v2026.12.30 tag CI Linux）：`package.zip` 2532152 B / SHA-256 `199f0cfc8f6344b51c94777af293722149036a756bf743e5daa95e9697250c6f`；`package.zip.sha256` 已按 Release 实际资产回写，发行校验以 GitHub Release 实际资产为准（本地 Windows 快照 2532153 B 字节不同，内容等价）。
- 本地构建（2026-12-21，Windows，v2026.12.33.1 发版准备）：`package.zip` 2646132 B / SHA-256 `a4757524f06bf0a27929259d47983ba337525e2fd2de33af357545c05d2b8ea3`（`package.zip.sha256` 已回填本地真值）；`dist/index.js` 2353680 B（gzip 721089 B）、`dist/index.css` 724226 B、`dist/plugin.json` 2213 B；`check:bundle` PASS（721089 ≤ 721162，ratchet 707022 +2% 余 73 B；700000 warn 线仅告警）。最终发行资产以 `v2026.12.33.1` tag CI Release 为准并另行回写。
- 本地构建（2026-12-20，Windows，v2026.12.33 发版准备）：`package.zip` 2610550 B / SHA-256 `42bc9fc95689f5c36837829e4b52910ec40df8a34fe334d64d0ca205463cab17`（`package.zip.sha256` 已回填本地真值）；`dist/index.js` 2351842 B（gzip 721134 B）、`dist/index.css` 724125 B、`dist/plugin.json` 2180 B；`check:bundle` PASS（721134 ≤ 721162，ratchet 707022 +2% 余 28 B；700000 warn 线仅告警）。最终发行资产以 `v2026.12.33` tag CI Release 为准并另行回写。

- 源码版本：`2026.12.33.1`（人脉单仓小版本已发布 GitHub Release；本次发行以 Release 实际资产为准，release id 490719860；其它 7 仓保持 `2026.12.33`）。v2026.12.33 已发布 GitHub Release（release id 490178450，`package.zip` 2610548 B / SHA-256 `2fb7b6b147e1c5b6d1bf1392cab6c07253f6d0b53d9709ca5b9143a05834fe81`）；本机 live 同步由后续发布流程执行，公开 Release 与已安装版本须分别实查。
- v2026.12.33.1 本版范围（单仓小版本）：住址城市严格解析（`locations.resident` 唯一权威，自由文本仅认明确行政区划结构；分隔符后继续校验，`北京小区/北京 小区/上海 花园3号楼/深圳 路88号/南京 大厦/杭州 湾小区/北京 市场/杭州湾新区` 均不猜城市；已选省/区缺城市时保留已选省/区、城市未知；不再从单位/机构名或普通标签猜城市；高德优先 `adcode/district`）+ 设置页「住址城市自查与修正」（只读扫描零写，确认后才写；整段 locations 基线严格比对，与 `savePersonLocations` 共用 `person-locations:<docId>` 锁，写后回读校验）+ 职业／技能专长（人物文档根属性 `custom-lv-occupations`，≤20 条、主/兼/会/熟练/精通、去重保序；外置词库 321 条懒加载联想；搜索/筛选 any-all/保存视图/统计/CSV 模板导出导入；详情 badge 与低频分包编辑器，打开前新鲜读回 IAL）+ 新建表单方案 A（「TA 是做什么的」常显组与职业/单位解耦；补充资料按称呼/关系/其他分组）；不改用户原始 Markdown、不新增 AV 列/自管 JSON、不改预算 JSON/共享 kit。已知边界：旧版弱推断误判数据需在设置页住址自查确认修正（不自动覆盖）；无 `rawText` 的标准选择器/高德直选记录不参与自查；关系称谓需先指定「我」的档案；职业词库为内置初始版不自动合并同义词。
- 历史版本内容（v2026.12.33）：八仓统一 CalVer；本仓落地移动端空间与密度规范 v1 第一批（首页/人物详情，仅 ≤640px 手机分支）——页头 101→59px、行动清单头部 96→约 50px、筛选胶囊 94→44px 单行横滚（右缘渐隐）、联系人行 130→86px、首屏完整可见联系人 1.6→4 条、人物详情 Hero 205→约 170px 且详情总高减少 130px 以上、12 类选择器 `::after` 真实 44px 热区（53/53 命中）、深色/320/字体 130% 回归、桌面 1440×900 零回归；差异项：移动端隐藏「记录日期」视觉文字标签（input 保留 `aria-label="互动日期"`，旁有今天/昨天/前天快捷按钮）。不改用户原始 Markdown、数据模型与预算 JSON（bundle gzip 仍在既有棘轮内）。
- 历史版本内容（v2026.12.32）：八仓统一 CalVer；同步共享层 KIT P1 批次（KIT-01 顶栏入口收敛与恢复、KIT-13 外部桥/打卡对账防护、KIT-06/07/08 AI 路由与密钥单写入口/默认拒绝、KIT-09 流式 reader 释放与精确回退、KIT-10/11 router/gate/ui-prefs/notice 生命周期、KIT-04/05 提示先投递后隐藏与外部弹窗默认关闭），修复人脉 UI 回归（D-0043 首页 4 处断言、窄容器联系人搜索框 291px 下限）并完成 CI/生态可靠性 74 项接线；预算基线按批准最小增量同步（hard 上限不变）。
- 历史版本内容（v2026.12.31）：P1 快修 CT-02/03/04/05 与共享层 KIT-02 快照/DR 无损化（非 UI 文案 i18n 与 error-code 映射、互动/跟进→打卡持久化对账、整篇识别改走 exportMdContent、地图外链统一高德通道）；不改用户 Markdown。
- 历史版本内容（v2026.12.30）：首页重排收口与统计区双语/断点无缝、全仓字号 ≥12px 与对比度 ≥4.5:1、补齐 125 个缺失 i18n key 与共享 lv-kit B「现代卡片」；不改用户 Markdown。
- 验证口径：`pnpm check`、`pnpm test:unit`、`pnpm test:ecosystem:reliability`、`pnpm build`、`pnpm check:bundle`、`pnpm check:release` 结果见发版记录；本地测试不替代真实宿主/真机验收。
- 产物扫描：`dist/plugin.json` 版本以构建后实测为准，`dist/README*.md` 随版本同步到 `v2026.12.33.1`。
- 已知边界：高德在线底图真实 Key 在线效果未用真实 Key 验证；真实宿主/真机走查与 6806/6807 同步待 lead 另行安排；v2026.12.28 tag/Release 已发布并完成 sidecar 回写。
- 下一步：live 同步与发版后复核由 lead 另行安排。

## 开放待办与历史归档（G0-3，2026-12-17）

- 当前开放待办只在本文件维护；历史 TODO/ROADMAP/backlog 池已移至 [docs/archive/README.md](archive/README.md)，原路径（除特殊说明外）保留短指针。
- 归档注记：已落地但仍可能挂旧状态的代表项：FEAT-01（多参与者活动→日记同场汇总）、FEAT-03（组织部门改名级联）已落地，不再重复排期；开放待办只在 docs/CURRENT-STATUS.md 维护。

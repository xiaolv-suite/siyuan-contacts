# 当前开发状态（唯一短摘要）

更新：2026-12-16（v2026.12.19 发布候选准备）。本文件是当前状态入口；旧 STATUS/HANDOFF 与路线文档保留历史，不作为当前测试或发布结论。

- 源码版本：`2026.12.19`；候选分支 `release/2026.12.19` 基线 `origin/main` `f26e4ee`。本版仅准备发布候选；未 tag、未 Release、未同步 6806/6807，公开 Release 与已安装版本须分别实查。
- 本版内容：D6 纪念日同步默认 opt-in、老用户迁移提示与「同步与提醒」一屏卡（打卡/管家/ICS 收拢，失败如实返回）；M-02 服务桥默认最小暴露（5 摘要字段）与扩展资料/写入双门控显式开启，移除未文档化 `executeCommand`；M-12/D4 人物事实单写加锁去重与快速记录入口；罗盘 D4（lv-kit）同步。
- 验证口径：`pnpm check`（0 error / 0 warning）、`pnpm build`、`pnpm check:bundle`（677,202 B gzip ≤ ratchet 700,486 B，raw 2,211,454 B）、`pnpm check:release`、全量 unit 1691/1691 + ecosystem 72/72 通过；本地构建 `package.zip` 2,422,946 B（SHA-256 `1b65856611d180f6b988bfcc2db4e39150c7c0aeeb37c3fd6b1ff7e718dc52d5`，本地 sidecar 仅供本地门禁，发行哈希以 tag CI 为准）。
- 已知边界：D6 新装默认不开启纪念日同步；M-02 升级后需用户手动开启门控才能恢复旧跨插件调用；真实宿主、双端同步、CardDAV 等仍按 UNIFIED-BACKLOG-POOL 与走查报告待验；LP5 仍 blocked，不在本版。
- 下一步：等待发版授权，由 tag CI 生成正式产物与 sidecar 后再同步 6806。

# 小驴人脉 · 受控写入 MCP（`lv_contacts_write`）安全契约

> 2026.12.54 最小 PoC。设计评审：topic#192 / doc#252@v1。与只读 `lv_contacts` 并存、互不替代；不改前端桥 `window.LvContacts`。

## 1. 范围

- **唯一写能力**：独立 capability `lv_contacts_write`，action `update_person`（+ 运行时自动暴露 `rollback_write`）。
- **只改 5 个白名单 AV 单元格**：`phone`、`email`、`wechat`、`group`、`tags`，且只针对**单条联系人**（`docId` 唯一绑定的一行）。
- **绝不触碰**：姓名、生日/农历生日、网站、备注、人物事实、关系、互动、跟进、承诺、纪念日、行程、机构成员、头像、自定义列；不新建/删除/合并/批量；不写人物文档 Markdown 或 IAL（写路径只调用 `/api/av/setAttributeViewBlockAttr`）。
- 不启动 CardDAV（评估结论：本轮不立项）。

## 2. 写开关与调用流程

- 开关：`contacts-settings.json#mcpWritesEnabled`（设置页「允许外部 AI（MCP）修改联系人资料」）。**默认 false**，运行时每次写/回滚热读，缺失/损坏/读失败一律按关；与 `externalBridgeWriteEnabled`、`externalBridgeProfileEnabled` 互不代替。
- 调用：
  1. `action:"update_person", docId, fields:{...}`（`dryRun` 缺省 `true`）→ 只预览脱敏 diff（电话/邮箱/微信掩码），返回一次性 `confirmToken`（TTL 120s，绑定 action + 业务参数 hash）与基线记录（同步持久化至 `mcp-write-state.json`，有界 50 条 + 10 分钟基线 TTL，支持跨重载恢复与一次性消费）；不写数据。
  2. `dryRun:false + confirmToken` + 相同参数 → 先复核写开关与令牌（内存未命中时自动回退查 `mcp-write-state.json` 持久化令牌与基线），再重读现场：预览后字段被改动/行变化 → `CONFLICT_STALE` 零写入（令牌已作废）。
  3. 备份 → 固定端点写 AV → 回读 → 返回结果与一次性 `rollbackToken`（同步绑定至 `mcp-write-backups.json` 对应 `status="active"` 备份记录，支持跨重载恢复且一次性消费）。
  4. `action:"rollback_write", rollbackToken` → 恢复旧值并回读（内存未命中时自动按 `mcp-write-backups.json` 中 `status="active"` 的绑定记录回滚并置为 `rolled_back`，杜绝重启后重复回滚）。

## 3. 失败 / 并发 / 幂等

- 内核侧串行队列覆盖「备份 → 写 → 回读」整段与回滚；并发两令牌同时确认 → 1 成功 + 1 `CONFLICT_STALE`。
- 当前值已等于目标值：预览 `noChange:true`，确认返回 `ALREADY_APPLIED`，不写入、不生成备份/回滚令牌。
- 写端点拒绝/超时/部分失败：以回读裁定；已落盘字段尝试补偿恢复原值；恢复成功报 `WRITE_FAILED`（零净改动），否则报 `WRITE_UNKNOWN`（提示备份 id，不自动重发）。
- 写入已接受但回读不一致：成功信封内 `readback.ok=false / error="WRITE_UNVERIFIED"` 且仍返回 `rollbackToken`，审计记 `WRITE_UNVERIFIED`，不广播“已更新”。
- 写开关关闭、人脉笔记本加密/已解锁/关闭/锁定/缺失、锚点变化、字段映射变化：预览/确认/回滚均 fail-closed 拒绝。

## 4. 审计、状态与备份文件（插件数据目录）

- `mcp-write-audit.json`：最近 200 条；字段 `phase`（dryRun/confirm/rollback/reject）、时间、action、`by:"mcp:lv_contacts_write"`、docId/itemId、脱敏前后值、结果/错误码、回读结果、backupId、耗时。**不记录 token、授权头、完整电话/邮箱/微信**。
- `mcp-write-state.json`：最近 50 条待确认令牌（按 TTL 裁剪、一次性消费）与预览基线（TTL 10 分钟），仅用于跨插件/内核重载恢复 `confirmToken` 与并发冲突核验；不通过任何 MCP 读 action 暴露。
- `mcp-write-backups.json`：最近 50 条；旧值明文与绑定的一次性 `rollbackToken` 仅用于回滚（含跨重载恢复），状态 `active | rolled_back | rollback_failed`；不通过任何 MCP 读 action 暴露。
- 令牌不写审计文件或内核日志；错误经共享 `redactSensitiveText`。

## 5. 测试

- 单测：`tests/lv-contacts-write-mcp.test.ts`（纯逻辑 + 运行时契约、负向/并发/回滚/设置开关共 20 项）。
- 隔离 E2E：`pnpm run mcp:write:e2e`（`scripts/mcp-contacts-write-e2e.mjs`，临时一次性隔离工作区 + 思源 3.9.1 `/mcp`，验证写/回读/回滚/基线冲突/并发/加密本/exposurePolicy/只读模式/人物 `.sy` 与 IAL 逐字节不变）。

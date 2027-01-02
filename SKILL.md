---
name: lv-contacts
description: 小驴人脉（siyuan-contacts）MCP Skill：只读查询 lv_contacts（人脉统计、搜索、详情、纪念日/行程、信任博主），以及受控写 lv_contacts_write（预览→确认令牌→回滚令牌）。
---

# 小驴人脉 · MCP Skill

## 何时使用
- 用户询问人脉统计、联系人/跟进/承诺/纪念日/行程，或按平台/账号/名称查询信任博主（自媒体信任清单）时使用 `lv_contacts`。
- 仅当用户明确要求修改联系人资料的 5 个白名单字段且服务桥/写开关已开启时，使用 `lv_contacts_write` 的受控写流程。

## MCP 能力（只读）
- 内核插件入口：`kernel.js`（`src/kernel.ts`）
- Capability：`lv_contacts`
- 工具名：`plugin__siyuan_contacts__lv_contacts__<hash>`
- 统一信封：成功 `{"ok":true,"action":"...","data":{...}}`；失败 `{"ok":false,"action":"...","error":{"code":"...","message":"..."}}`

### Actions（全部 `[read]`）
| action | 用途 | 主要参数 |
|---|---|---|
| `stats` | 人脉工作空间统计（实时校验笔记本/文档归属与回收站过滤） | 无 |
| `search_people` | 按关键字/分组/标签检索联系人，仅非敏感基础字段 | `keyword`/`query`、`group`、`tag`、`limit`、`offset`/`cursor` |
| `get_person` | 联系人详情、最近互动、未完成跟进、待履行承诺与受控摘录（≤2000 字） | `docId`/`id`、`includeProfile` |
| `upcoming_occasions` | 近期纪念日/行程/生日提示 | `days`（1–90，默认 30） |
| `lookup_creator_trust` | 按平台/账号或主页链接/名称只读查询信任博主（独立信息源，不返回现实人脉） | `platform`、`accountId`、`name` |

`includeProfile:true` 仅在设置开启 `externalBridgeProfileEnabled` 时返回电话/邮箱/微信/生日/地址等受限资料；默认隐藏。

## MCP 能力（受控写）
- Capability：`lv_contacts_write`
- Action：`update_person`（写 5 个白名单 AV 字段：`phone`、`email`、`wechat`、`group`、`tags`）
- 必须遵守两段式流程：
  1. `{"action":"update_person","docId":"<docId>","fields":{...},"dryRun":true}` → 零写入，返回脱敏 diff 与一次性 `confirmToken`；
  2. `{"action":"update_person","docId":"<docId>","fields":{...},"dryRun":false,"confirmToken":"<token>"}` → 写前备份、执行、回读，返回 `rollbackToken`；
  3. 如需撤销：调用 `rollback_write` 并传 `rollbackToken`。
- 用户未在设置中显式开启 `mcpWritesEnabled` / 写门控时一律返回 `MCP_WRITES_DISABLED`，不得绕过或重试。

### 示例
```json
{"action":"search_people","keyword":"张三","limit":20}
{"action":"lookup_creator_trust","platform":"bilibili","accountId":"https://space.bilibili.com/..."}
{"action":"update_person","docId":"20260102030405-abcdefg","fields":{"group":"核心圈"},"dryRun":true}
```

## 安全与数据边界
- 只读能力默认隐藏电话、邮箱、微信、生日、地址等联系资料；不读取个人备注库、地图密钥或浏览器本地存储。
- 写能力只允许修改 5 个白名单 AV 字段，绝不写人物文档 Markdown/IAL 正文；每次写入必须 dryRun 预览 + 一次性确认令牌 + 备份 + 读回核验 + 可回滚。
- 信任博主与现实现实人脉硬隔离：不混入降温雷达/生日提醒；查询不返回现实人脉。

## 参考
- 只读内核定义：`src/kernel.ts`
- 受控写定义：`src/kernel-contacts-write.ts`、`src/domain/mcp-write.ts`
- 对外桥接契约：`docs/BRIDGE.md`
- 共享 MCP 封装：`src/libs/lv-kernel-mcp.ts`

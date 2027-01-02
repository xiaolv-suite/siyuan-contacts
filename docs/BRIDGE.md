# 人员服务桥最小安全协议

AG-P0-010 · protocol 2 · 仅提供既有的选人、建人和共同互动能力。数据契约见 DATA-CONTRACT §12；§7 是 vCard 契约，本次不改。

M-02（2026-12-16）起服务桥默认最小暴露：读取默认只返回 5 个摘要字段；电话/邮箱/生日等扩展资料读取与全部写方法均需用户在小驴人脉「设置 → 服务桥」显式开启对应开关，默认关闭。

## 版本与能力

启用插件后挂载 `window.LvContacts`，并同步挂载生态多别名 `window.lvContacts`、`window.xiaolvContacts`、`window.siyuanContacts`。初始化前调用会拒绝 `not_initialized`。卸载使旧对象也失效；调用方应重新取得当前对象。

```js
const bridge = window.LvContacts || window.lvContacts || window.xiaolvContacts || window.siyuanContacts;
if (!bridge || bridge.protocol !== 2
    || !["searchPeople", "getPerson", "ensurePerson", "recordInteraction"]
        .every((capability) => bridge.capabilities.includes(capability))) {
    return; // 显示集成暂不可用，保留本插件手动流程
}
if (bridge.whenReady) await bridge.whenReady();
const overview = bridge.getOverview?.();
if (!overview.writable) { /* 用户尚未开启写权限，改用本地手动流程 */ }
```

`protocol`、`capabilities` 和 `safety` 声明不可修改。`safety` 为 `{stableDocIds:true,persistentRequests:true,itemResults:true,unknownWrites:"verify_first"}`。

能力账本以 `src/domain/external-bridge.ts` 导出的 `getBridgeCapabilities()`（常量 `BRIDGE_CAPABILITIES`）为唯一事实源：`api.capabilities`、`getOverview().capabilities`、`hasCapability()` 与本文档同源，不允许再维护手写的别名单。完整账本如下：

| 能力名 | 语义别名 | 运行时门控 | 说明 |
|---|---|---|---|
| `searchPeople` | — | 默认开放（仅 5 摘要字段）；`externalBridgeProfileEnabled` 开启后兼容返回扩展字段 | 搜索联系人 |
| `getPerson` | — | 同上 | 按稳定 docId 获取唯一可达联系人 |
| `getPersonProfile` | `profile.read` | 需 `externalBridgeProfileEnabled`，否则 `bridge_disabled` | 按字段白名单返回扩展资料投影 |
| `ensurePerson` | — | 需 `externalBridgeWriteEnabled`，否则 `bridge_disabled` | 明确 docId 选人或按稳定 ref 建人 |
| `recordInteraction` | — | 需 `externalBridgeWriteEnabled`，否则 `bridge_disabled` | 批量记录互动 |
| `getUpcomingAnniversaries` | `anniversaries.read` | 默认只读 | 只读纪念日摘要，不含电话/地址 |
| `getFacts` | `facts.read` | 需 `externalBridgeProfileEnabled`，否则 `bridge_disabled` | 校验联系人身份与可达性后读取事实项 |
| `appendFact` | `facts.append` | 需 `externalBridgeWriteEnabled`，否则 `bridge_disabled` | 文档锁内幂等追加事实项（同 `id`/`sourceRef` 去重） |
| `recordExchange` | `exchanges.write` | 需 `externalBridgeWriteEnabled`，否则 `bridge_disabled` | 按 externalRef 记录往来账 |
| `openContactPicker` | `picker.open` | 默认只读 | 手动选人器；返回值仅 5 摘要字段 |
| `lookupCreatorTrust` | `creators.read` | 默认只读（不受写/资料门控限制） | 按平台、账号/主页链接或名称只读查询信任博主（独立信息源，不返回现实人脉） |
| `whenReady` | — | 始终可用 | 就绪探针；卸载后 `disposed` |
| `getOverview` | — | 始终可用 | 协议、能力、真实权限与安全元数据 |
| `hasCapability` | — | 始终可用 | 查询能力账本是否声明某能力（不代表门控已开） |

`hasCapability(name)` 只回答协议是否声明该能力；是否被用户授权要看 `getOverview().writable`（写权限）与 `getOverview().profileReadable`（扩展资料读取权限）。

| 项目 | v1 | v2 / Epoch-6 兼容决策 |
|---|---|---|
| 版本检测 | 示例曾使用 `>=1` | 精确匹配支持的主版本及能力，支持 `whenReady()` 探针 |
| 挂载别名 | 单一 `LvContacts` | 规范化四别名：`LvContacts`、`lvContacts`、`xiaolvContacts`、`siyuanContacts` |
| 挂载机制 | 简单覆盖 | First-Instance-Wins 抢占挂载与身份核验安全卸载，防止误删活跃桥 |
| 概览透传 | 无 | `getOverview()` 暴露协议、版本、只读/可写状态、扩展资料可读状态与脱敏安全元数据 |
| 生态广播 | 无 | 广播 `lv-contacts:data-changed`、`lv-contacts:interaction-logged`、`lv-contacts:person-created` |
| ensurePerson(name) | 可能复用唯一同名或新建 | 姓名只返回候选；新建须给 ref，选人须给 docId |
| recordInteraction | 只返回 recorded | 保留 recorded，增加逐项结果与未知状态 |
| 错误 | 普通 Error/原始服务错误 | 固定错误码、写状态和无私人内容的诊断 |
| 幂等 | 互动事件键 | 事件键加持久请求身份与输入冲突检查 |
| 最小暴露 | 搜索/详情返回全部敏感字段、写方法无门控 | 默认仅 5 摘要字段；扩展资料与写方法默认拒绝 `bridge_disabled`，由用户在设置页显式开启 |

这些安全语义不能冒充 v1，因此升到 v2。旧调用方需更新；不提供继续按姓名自动取人的兼容开关。

## 显式门控与兼容/迁移说明

两项授权保存在 `contacts-settings.json`，均为可选布尔字段，缺失或 `false` 一律视为关闭：

- `externalBridgeProfileEnabled`：允许其他插件读取电话、邮箱、生日、农历/闰月、组织与角色，并允许 `getFacts`。开启后 `getPersonProfile(docId, fields)` 按白名单返回字段；同时 `searchPeople`/`getPerson` 为兼容既有小驴管家生日聚合、小驴打卡生日联邦等旧调用方，也会返回这些扩展字段（但 `ensurePerson`、`openContactPicker` 响应仍只给 5 摘要字段）。
- `externalBridgeWriteEnabled`：允许 `ensurePerson`、`recordInteraction`、`appendFact`、`recordExchange` 写入人脉、互动、事实与往来账。写方法成功响应中的联系人对象仍只含 5 摘要字段；写方法在读/写门控关闭时在持久化与业务写入前直接拒绝 `bridge_disabled`。

**默认关闭**：旧版本升级后两项字段不存在即关闭；搜索、查人、选人、纪念日只读仍可用，但不再泄露敏感字段，写方法全部拒绝。需要恢复既有跨插件功能时，由用户打开「小驴人脉 → 设置 → 服务桥」，分别开启「允许读取扩展资料」与「允许写入人脉数据」；设置页带确认提示与当前状态。关闭立即生效：已开始的桥调用在业务写入前重新检查权限变化，报 `configuration_changed`，不会继续使用旧授权。设置修复流程（`parseRepairSettings`）会保留这两项授权字段，不会在修复锚点后静默丢权或擅自开启。

## 读取、扩展资料与明确选人

`searchPeople(keyword=""): Promise<BridgePerson[]>` 沿用姓名/标签过滤。默认只返回 5 个摘要字段 `{docId,itemId,name,group,tags}`；仅当 `externalBridgeProfileEnabled === true` 时才附带扩展字段以兼容旧消费者。`getPerson(docId): Promise<BridgePerson|null>` 按稳定文档 ID 获取已登记且可达的唯一联系人；未登记或文档已删除返回 null，无法核实来源则拒绝，不能把读失败当不存在。

```ts
interface BridgePerson {
    docId: string;
    itemId: string;
    name: string;
    group: string;
    tags: string[];
    // 仅 externalBridgeProfileEnabled === true 时返回以下白名单扩展字段
    birthday?: string;
    isLunar?: boolean;
    lunarLeap?: boolean;
    phone?: string;
    email?: string;
    organization?: string;
    role?: string;
}
```

`getPersonProfile(docId, fields?): Promise<BridgePersonProfile|null>` 是扩展资料的推荐最小接口：必须开启 `externalBridgeProfileEnabled`，否则 `bridge_disabled`；`fields` 只接受 `BRIDGE_PROFILE_FIELDS = ["birthday","isLunar","lunarLeap","phone","email","organization","role"]` 数组，省略时返回全部白名单字段，重复项去重，未知字段或非数组报 `invalid_input`。返回 `{docId, ...请求字段}`，不包含 itemId/name/group/tags 等摘要字段，也不返回电话号码原文以外的任何隐藏资料。

```ts
interface BridgePersonProfile {
    docId: string;
    birthday?: string;
    isLunar?: boolean;
    lunarLeap?: boolean;
    phone?: string;
    email?: string;
    organization?: string;
    role?: string;
}
```

docId 是人物文档身份，itemId 是数据库行身份，二者不互换。ID 格式为 `^\d{14}-[0-9a-z]{7}$`；格式合法还必须通过名册唯一性和实际文档可达性核实。读结果为副本，调用方修改 tags 不会修改名册。`openContactPicker` 在用户主动操作下返回所选联系人，但返回值永远只含 5 摘要字段。

`ensurePerson(name,{docId}): Promise<BridgePerson & {created:boolean}>` 使用明确的文档 ID，返回 created=false；name 只保留调用形式，不用旧显示名改绑到另一个人物。需 `externalBridgeWriteEnabled`。

## 安全建人

`ensurePerson(name,{ref}): Promise<BridgePerson & {created:boolean}>` 在无同名候选时创建。需 `externalBridgeWriteEnabled`，否则在任何名册读取、请求持久化或建档前返回 `bridge_disabled`。name 使用既有标题规则，不能含斜杠或控制字符。ref 是调用方为这次建档保存的稳定请求键，建议 `my-plugin:person:<稳定来源记录 ID>`；非空，最多 512 字符。docId 与 ref 不能同时传入。未文档化的 `executeCommand`（`rm`/`rm+` 与 `quickcmd:${Date.now()}` 一次性 ref）已移除；调用方应直接调用 `ensurePerson(name,{ref})` 与 `recordInteraction(ids,{ref})` 并提供稳定 ref。

- 任何已登记同名候选（包括只有一个）均拒绝 `BridgePersonAmbiguityError`，`code=person_ambiguous`，candidates 提供 docId/itemId/name/group/tags 摘要。调用方让用户选择后改用 getPerson(docId) 或 ensurePerson(name,{docId})。
- 未绑定同名文档也停止；unboundCandidates 仅提供 docId/name，不提供路径。需在小驴人脉既有手动流程确认收编，再以登记后的 docId 使用桥。
- 同 ref 并发/重挂载复用原创建请求和原子 `custom-lvct-contact-draft` 标记，成功重放不建新文档/行。created=true 表示该 ref 对应的是创建请求，并不表示这次重放又新建了人物。
- 同 ref 改姓名或数据库锚点报 idempotency_conflict；人物后来改名仍按原 docId 核实，解绑、删除或行变化不创建替代。
- 未知结果保留原 ref，只核实原请求；另一个 ref 不得绕过同名未完成请求。持久 pending 崩溃后保守视为创建及绑定未知，找不到原标记/原映射不重发。
- 明确拒绝可重试原请求；存储断点未核实前不发业务写。新建复用 contacts 的请求、创建锁、文档查询、绑定映射及回读；不另造建档接口。

```js
const selected = await bridge.ensurePerson("表单显示名", { docId: selectedDocId });
const created = await bridge.ensurePerson("新人物", { ref: "my-plugin:person:record-42" });
```

## 共同互动与逐项结果

`recordInteraction(personDocIds,meta?): Promise<BridgeInteractionResult>` 最多接收 200 个输入，按输入序号返回每项结果。需 `externalBridgeWriteEnabled`，否则在请求持久化和写入前返回 `bridge_disabled`。重复 ID 是 skipped；非法 ID 或未登记/已删除文档是 failed，均不写孤儿互动。唯一身份未核实或来源读取失败是 unknown；一个人的失败不丢弃其他人的已保存结果。

```ts
interface BridgeInteractionMeta {
    ref?: string;
    date?: string;
    place?: string;
    note?: string;
}
interface BridgeInteractionResult {
    recorded: number;
    applied: number;
    skipped: number;
    failed: number;
    unknown: number;
    complete: boolean;
    results: Array<{
        index: number;
        docId?: string;
        itemId?: string;
        status: "applied" | "skipped" | "failed" | "unknown";
        code?: string;
        writeState: "not_sent" | "rejected" | "unknown" | "verified";
    }>;
}
```

date 是存在的 YYYY-MM-DD 公历日期，按当地日零点记录；省略时冻结首次接收的本地日。ref 默认沿用 `bridge:<本地日期>:<排序去重的合法人员>`，人员顺序不改变身份；同一天同批人员需要多个场合时必须提供不同的稳定事件键。默认键随本地日变化，跨日恢复必须显式保存原 ref/date。显式 ref 省略日期重放时沿用请求首次日期。

显式 ref 最多 512 字符，建议 `my-plugin:event:<稳定场合 ID>`；place 最多 512，note 最多 4096。place 仍按 `@地点` 拼入备注。非字符串、空 ref、不存在日期或未知参数名写前拒绝；ID 的逐项非法情况仍返回逐项结果。

事件身份沿用 personDocId+source=api+externalRef。相同 ref 冻结去重人员集合、本地日期和拼接后备注；改变输入拒绝 idempotency_conflict，不更新旧事件。请求库与事件存储分别加锁，锁内重新读名册/请求和事件证据。发现同身份有多个活跃事件不挑第一条，停止并保持未知。

`recorded` 只统计本次新增且写后回读核实的条数；已存在事件、重复输入和只读核实计 0。complete 仅在全部项 applied/skipped 时为 true，读取未知/明确失败都不能报告整批成功。未知事件只读取原事件证据，不因暂未找到而重发；用户删除已核实事件也不自动复活。

```js
const result = await bridge.recordInteraction([selected.docId, otherSelectedDocId], {
    ref: "my-plugin:event:meeting-42", date: "2026-10-04",
    place: "会议室", note: "项目讨论",
});
// 显示 result.results；保留原 ref/date/人员与备注以便核实。
// 不能根据 recorded === 0 推断全部成功，也不能对 unknown 换键重发。
```

## 事实项与往来账（扩展写入口）

- `appendFact(personDocId, {text, category?, sourceRef?})` 需 `externalBridgeWriteEnabled`；在桥 `locked()` 与人物文档 `withDocLock` 内读→按 `id`/非空 `sourceRef` 去重→写入→回读核验。调用方提供稳定 `sourceRef` 时重试/并发重放幂等，返回已有事实项且不重复写入；仍需核实联系人唯一且可达。未提供 `sourceRef` 的追加只按服务生成的唯一 id 落盘，无法跨调用去重，调用方需自行避免自动重试。
- `getFacts(personDocId)` 需 `externalBridgeProfileEnabled`（属于扩展资料读取）；未开启返回 `bridge_disabled`；docId 非法返回 `invalid_input`，未登记或文档不可达返回 `person_not_found`。
- `recordExchange(input)` 需 `externalBridgeWriteEnabled`；`externalRef` 必填，同 ref 重复调用由既有往来账存储去重返回 `{recorded:false, record}`。
- 所有事实写入口（`appendFact` 与小驴人脉 UI/合并迁移）统一走 `updatePersonFacts/appendPersonFact` 单写服务，不在锁外读取旧数组整段覆盖；历史 `savePersonFacts` 仅保留兼容。

以上方法若能力依赖未接入返回 `unavailable`，输入非法返回 `invalid_input`，不会绕过写门控。

## 错误与诊断

公开拒绝对象是 BridgeError，message 为固定中文提示，提供 code、writeState、retry 和 diagnostic；不附原始 cause。

| code | 含义与调用方动作 |
|---|---|
| invalid_input | 修正输入；业务未发 |
| not_initialized | 先完成本地初始化 |
| disposed | 旧桥失效，重新获取当前对象 |
| configuration_changed | 锚点或服务桥授权开关变化，原请求不迁移到新目标 |
| bridge_disabled | 用户尚未开启对应服务桥权限（扩展资料读取或写入）；提示用户到「设置 → 服务桥」显式开启，不要绕过重试 |
| unavailable | 来源暂不可读，保留请求并核实 |
| person_ambiguous | 展示 candidates/unboundCandidates，以稳定 docId 明确选人 |
| person_not_found | 未登记或文档不可达，不写入、不换同名人 |
| identity_unknown | 人物/绑定身份不唯一或发生变化，先核实 |
| idempotency_conflict | 同键不同输入，停止；不能换键盲重放未知写 |
| storage_unknown | 请求库或写后回读未核实，保留同请求 |
| write_failed | 业务明确拒绝，可重试同请求 |
| write_unknown | 业务可能已应用，先只读核实 |

逐项 code 另有 duplicate_input、already_recorded。retry 为 same_request/read_only/select_doc_id/none；writeState 优先表达是否已发/核实，不能只凭 error.message 或是否 reject 推断写入没发生。

diagnostic 只包含 operation/code/writeState。逐项报告只含序号、稳定 ID、状态与固定码；不输出姓名、联系方式、备注、路径、ref 或原始错误。正常人员/候选响应是明确请求的数据，与诊断分开。桥不记录私人参数日志，也不读取或监听其他插件存储、不接收凭证、不发送网络请求。

## 持久化、生命周期与验证边界

bridge-requests.json 是工作区内安全请求账本，schema 1，内容按 DATA-CONTRACT §12；不加入业务迁移包、不用于另一工作区重放，不自动删除请求身份。存储读取失败/损坏/版本未知整体停止，不能归一为空库。桥故障独立于本地手动联系人功能。

卸载/重挂载使原对象失效，等待桥锁或桥读取期间的迟到调用在交付业务写之前重新检查实例、授权与锚点；已交给 createContact 的建档服务链不能中途取消，已经发送的请求无法宣称撤销，其结果仍要核实。Web Locks 不可用时仅提供同窗口排他。原生编辑、手动服务与多个内核端点之间没有 CAS，不承诺跨端点原子性；真实宿主多窗口及宿主写后回读时序仍待验。桥是本地协作接口，门控用于避免未获用户授权的同窗口脚本静默读取扩展资料或写入，不是对不可信插件的密码学沙箱或身份认证。

定向纯测试：`node --test tests/external-bridge.test.ts tests/external-bridge-gates.test.ts tests/interactions.test.ts tests/architecture.test.ts`。类型：`pnpm exec tsc --noEmit -p tsconfig.json`。独立隔离 E2E 为 `scripts/e2e/external-bridge-regression.js` 导出的 `runExternalBridgeRegression({test,assert,kernel,settings})`；由主代理在既有隔离 kernel mock/Vite 环境接入，仅跑该函数，不连接日常思源、不跑全量 UI。该文件无自主启动或网络请求。

## AG-BRIDGE-001 候选草案与兼容建议

建议后续跨插件契约采纳本次最小版本检测、稳定 docId、命名空间 ref、逐项状态及诊断边界；本次落地 AG-P0-010 的既有业务安全收口与 M-02 的默认最小字段/显式门控。调用方身份认证、跨插件密码学权限、多版本协商、撤销令牌、批量建档、回调/通知与新业务能力延期，需要独立协议决策和隔离 spike。此候选仍只产出草案，不修改 backlog/DECISIONS 或主流程代码。

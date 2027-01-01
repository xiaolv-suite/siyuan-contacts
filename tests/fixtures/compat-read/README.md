# 兼容读门禁真实快照 fixtures（四原语第二批 · kit #99）

这些文件是 contacts 持久化/迁移/导入导出边界的真实快照，供 `tests/compat-read-gate.test.ts` 使用。

## 历史版本核对（`git log --all`）

| 边界 | 历史 schemaVersion | 说明 |
|---|---|---|
| `migration-manifest.json` | 仅 v2 | 首个公开提交 `6a96008d` 起即为 v2（state/pendingCursor/completedDocIds）；`pendingCursor.totalPeople` 等早期真实落盘字段已保留兼容读 |
| `legacy-one-doc.migrated.bak` | 仅 v2 | 包络与 payload 自引入起即 v2，早期 `buildMigrationBackupEnvelope` 字段与当前一致 |
| `lvct-migration-bundle` | 仅 v1 | 模块集合从 6 个扩展到 26 个；旧包缺少新增模块是合法 v1 兼容读，不需要版本迁移 |
| `interaction-events.json` 备份 | 仅 v1 | 存在两种真实形态：裸事件库 `{schemaVersion, events, tombstones}` 与带 `rawStore` 的现行审计包络 |
| `xiaolv-dr-bundle-v2.json` | 仅 v2 | `DR_BUNDLE_SCHEMA_VERSION = 2`，kit `lv-migration-dr` 自引入起即 v2 |

由于每个边界在仓内都只存在过一个 schemaVersion，`compat-read-gate.ts` 的 `compatVersions` 均为空数组：
未知版本、未来版本、结构不匹配一律 fail-closed（读侧回退空态/抛错、写侧拒绝覆盖、支持 quarantine 回调）。
串行迁移链能力由 `buildSerialMigrator` 提供，并在单测中通过 `compatVersions=[1,2] → v3` 覆盖验证。

## 生成方式

- `migration-manifest-v2-committed.json`：由当前 `normalizeMigrationManifestForWrite` 规整完整 v2 清单后序列化。
- `migration-manifest-v2-legacy-continue.json`：`tests/v42-wave1a-contacts.test.ts` P1-11 崩溃续做用例中的真实历史清单形态（`pendingCursor.totalPeople`）。
- `legacy-one-doc.migrated.bak`：由当前 `buildMigrationBackupEnvelope(payload, 1735689600000)` 实际产出。
- `migration-bundle-v1-current.json`：由当前 `exportMigrationBundle` 实际导出（26 模块）。
- `migration-bundle-v1-legacy-6-modules.json`：早期六模块导出形态（互动/跟进/节奏/暂缓/收编索引/模板），模块内容取自实际导出结果。
- `interaction-backup-v1-bare.json`：规范化互动库裸存储形态。
- `interaction-backup-v1-envelope.json`：由当前 `exportInteractionJson` 实际导出。
- `dr-bundle-v2.json`：由当前 `exportDrBundleV2` 实际导出（`nowIso=2027-01-01T00:00:00.000Z`，`saveToStorage:false`）。

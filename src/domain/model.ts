/**
 * 插件自管数据的模型与读时归一（normalize）。
 * 约定（docs/DATA-CONTRACT.md）：每个存储键的 JSON 都带 schemaVersion；
 * 读入时统一 normalize，旧版本数据在下一次持久化时自动升级，不写迁移脚本。
 */
import type { FieldKey } from "./fields";

export const PLUGIN_VERSION = "2026.12.71";
export const SETTINGS_STORE_VERSION = 1;
export const SETTINGS_STORAGE_KEY = "contacts-settings.json";

export const INTERACTION_WRITE_TARGETS = ["diary", "profile", "off"] as const;
export type InteractionWriteTarget = (typeof INTERACTION_WRITE_TARGETS)[number];

export function normalizeInteractionWriteTarget(value: unknown): InteractionWriteTarget {
    return value === "profile" || value === "off" ? value : "diary";
}

/** 人脉工作空间初始化完成后固化的思源侧锚点 */
export interface ContactsSettings {
    readonly schemaVersion: number;
    /** 人脉笔记本 */
    readonly notebookId: string;
    readonly notebookName: string;
    /** 数据库宿主文档（内嵌数据库块的文档） */
    readonly hostDocId: string;
    /** 数据库块 ID（位于宿主文档内） */
    readonly dbBlockId: string;
    /** 数据库（属性视图）ID */
    readonly avId: string;
    /** 字段稳定键 → 数据库字段 ID */
    readonly fieldMap: Readonly<Record<FieldKey, string>>;
    readonly initializedAt: string;
    readonly checkinItemId?: string;
    /** 统一小驴空间下的人脉根路径（如 "/03-小驴人脉"） */
    readonly rootPath?: string;
    /** 新互动记录写到哪里：日记（默认）/ 联系人档案静态区 / 仅插件 store。旧记录不迁移。 */
    readonly interactionWriteTarget?: InteractionWriteTarget;
    /** 是否允许外部服务桥读取电话/邮箱/生日等扩展资料；缺省视为关闭。 */
    readonly externalBridgeProfileEnabled?: boolean;
    /** 是否允许外部服务桥写入人脉（建人/互动/事实/往来账）；缺省视为关闭。 */
    readonly externalBridgeWriteEnabled?: boolean;
    /** 是否允许受控写入 MCP（lv_contacts_write）修改 5 个白名单资料字段；缺省视为关闭。 */
    readonly mcpWritesEnabled?: boolean;
}

export interface ExternalBridgeGatePatch {
    readonly profileEnabled?: boolean;
    readonly writeEnabled?: boolean;
}

export function isExternalBridgeProfileEnabled(settings: Pick<ContactsSettings, "externalBridgeProfileEnabled"> | null | undefined): boolean {
    return settings?.externalBridgeProfileEnabled === true;
}

export function isExternalBridgeWriteEnabled(settings: Pick<ContactsSettings, "externalBridgeWriteEnabled"> | null | undefined): boolean {
    return settings?.externalBridgeWriteEnabled === true;
}

/** 受控写入 MCP 开关（默认关闭；与 externalBridgeWriteEnabled 互不代替）。 */
export function isMcpWritesEnabled(settings: Pick<ContactsSettings, "mcpWritesEnabled"> | null | undefined): boolean {
    return settings?.mcpWritesEnabled === true;
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.length > 0;
}

/**
 * 读时归一：合法则补齐字段并返回，不兼容则返回 null（引导用户重新初始化）。
 * 永不抛错——存储里的脏数据不能阻断插件启动。
 */
export function normalizeSettings(raw: unknown): ContactsSettings | null {
    if (raw === null || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== 1) return null;
    const required: readonly (keyof ContactsSettings)[] = [
        "notebookId", "notebookName", "hostDocId", "dbBlockId", "avId", "initializedAt",
    ];
    for (const key of required) {
        if (!isNonEmptyString(record[key])) return null;
    }
    const fieldMapRaw = record.fieldMap;
    if (fieldMapRaw === null || typeof fieldMapRaw !== "object") return null;
    const fieldMap = {} as Record<FieldKey, string>;
    for (const [key, value] of Object.entries(fieldMapRaw as Record<string, unknown>)) {
        if (!isNonEmptyString(value)) return null;
        fieldMap[key as FieldKey] = value;
    }
    const checkinItemId = typeof record.checkinItemId === "string" && record.checkinItemId.length > 0 ? record.checkinItemId : undefined;
    const rootPath = typeof record.rootPath === "string" && record.rootPath.trim().length > 0 ? record.rootPath.trim() : undefined;
    return {
        schemaVersion: 1,
        notebookId: record.notebookId as string,
        notebookName: record.notebookName as string,
        hostDocId: record.hostDocId as string,
        dbBlockId: record.dbBlockId as string,
        avId: record.avId as string,
        fieldMap,
        initializedAt: record.initializedAt as string,
        ...(checkinItemId ? { checkinItemId } : {}),
        ...(rootPath ? { rootPath } : {}),
        ...(typeof record.interactionWriteTarget === "string" && (INTERACTION_WRITE_TARGETS as readonly string[]).includes(record.interactionWriteTarget)
            ? { interactionWriteTarget: record.interactionWriteTarget as InteractionWriteTarget }
            : {}),
        ...(record.externalBridgeProfileEnabled === true ? { externalBridgeProfileEnabled: true } : {}),
        ...(record.externalBridgeWriteEnabled === true ? { externalBridgeWriteEnabled: true } : {}),
        ...(record.mcpWritesEnabled === true ? { mcpWritesEnabled: true } : {}),
    };
}

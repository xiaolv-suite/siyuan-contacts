// 小驴人脉 · 内核只读 MCP capability lv_contacts（复用共享 lv-kernel-mcp 运行时）
// 数据来源：插件自管 JSON（contacts-settings.json 等，经 api.storage.get）与实时内核只读查询
// （/api/query/sql、/api/notebook/lsNotebooks、/api/av/renderAttributeView、/api/av/getAttributeView）。
// 不注册任何写 action；不读取 amap 密钥、个人备注库或任何浏览器本地存储；不写用户 Markdown。
import type * as kernel from "siyuan/kernel";
import {
    McpToolError,
    redactSensitiveText,
    registerKernelMcpCapability,
    unregisterKernelMcpCapability,
    type KernelMcpSiyuanLike,
    type McpCapabilityDefinition,
    type McpSchema,
} from "./libs/lv-kernel-mcp.ts";
import {
    createKernelReadonlyTransport,
    type KernelReadonlyApiLike,
    type KernelReadonlyAvRow,
    type KernelReadonlyNotebook,
    type KernelReadonlyTransport,
} from "./api/kernel-readonly.ts";
import { nextBirthday } from "./domain/occasions.ts";
import { nextAnniversary, type AnniversaryItem } from "./domain/anniversaries.ts";
import { decodeLunarBirthdayAttr } from "./domain/birth-date-codec.ts";
import { lunarToSolar } from "./domain/lunar.ts";
import { creatorTrustBadge, lookupCreatorTrust, normalizeCreatorTrustStore } from "./domain/creator-trust.ts";
import { createKernelWriteTransport } from "./api/kernel-write.ts";
import {
    createLvContactsWriteDefinition,
    registerLvContactsWriteCapability,
    type WriteRpcLike,
    type WriteStorageLike,
} from "./kernel-contacts-write.ts";
import { MCP_WRITE_CAPABILITY } from "./domain/mcp-write.ts";

const CAPABILITY_NAME = "lv_contacts";
const SETTINGS_FILE = "contacts-settings.json";
const TRASH_FILE = "trash-bin.json";
const INTERACTIONS_FILE = "interaction-events.json";
const FOLLOWUPS_FILE = "follow-ups.json";
const PROMISES_FILE = "person-promises.json";
const MEMBERSHIPS_FILE = "org-membership.json";
const ANNIVERSARIES_FILE = "person-anniversaries.json";
const ITINERARIES_FILE = "person-itineraries.json";
const CREATOR_TRUST_FILE = "creator-trust.json";

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;
const MAX_OFFSET = 100000;
const MAX_QUERY_LEN = 100;
const MAX_FILTER_LEN = 120;
const MAX_ID_LEN = 80;
const MAX_CURSOR_LEN = 24;
const MAX_EXCERPT_CHARS = 2000;
const MAX_NOTE_CHARS = 300;
const MAX_TITLE_CHARS = 160;
const MAX_ORG_SUMMARY_CHARS = 240;
const RECENT_INTERACTION_LIMIT = 20;
const UPCOMING_DEFAULT_DAYS = 30;
const UPCOMING_DEFAULT_LIMIT = 20;
const BIRTHDAY_STATS_WINDOW_DAYS = 30;
const INTERACTION_STATS_WINDOW_DAYS = 30;
const ORG_SCAN_PAGE_SIZE = 200;
const ORG_SCAN_MAX_PAGES = 1000;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

interface ContactsSettingsLite {
    notebookId: string;
    avId: string;
    dbBlockId: string;
    fieldMap: Record<string, string>;
    externalBridgeProfileEnabled: boolean;
}

interface WorkspaceLite {
    initialized: boolean;
    settings: ContactsSettingsLite | null;
    access: Map<string, KernelReadonlyNotebook>;
    notebookAccessible: boolean;
}

interface LiveRow {
    id: string;
    box: string;
    hpath: string;
    content: string;
    ial: string;
}

interface TrashSets {
    docIds: Set<string>;
    itemIds: Set<string>;
    all: Set<string>;
}

interface RawPerson {
    docId: string;
    itemId: string;
    name: string;
    group: string;
    tags: string[];
    birthday: string;
    isLunar: boolean;
    phone: string;
    email: string;
    wechat: string;
    website: string;
}

interface ChannelLite {
    type: string;
    value: string;
    isPrimary: boolean;
}

interface LightOrgLite {
    company: string;
    department: string;
    title: string;
}

interface PersonRecord {
    docId: string;
    itemId: string;
    name: string;
    group: string;
    tags: string[];
    orgSummary: string;
    birthday: string;
    isLunar: boolean;
    lunarLeap: boolean;
    phone: string;
    email: string;
    wechat: string;
    website: string;
    address: string;
    lastInteractionDate: string;
    openFollowUpCount: number;
}

interface FollowUpRecord {
    id: string;
    personDocId: string;
    title: string;
    dueDate: string;
    status: string;
    createdAt: number;
    docBlockId: string;
}

interface PromiseRecord {
    id: string;
    personDocId: string;
    direction: string;
    title: string;
    detail: string;
    promisedOn: string;
    dueOn: string;
    status: string;
}

interface InteractionRecord {
    id: string;
    personDocId: string;
    occurredAt: number;
    localDate: string;
    source: string;
    type: string;
    direction: string;
    note: string;
}

interface MembershipRecord {
    orgDocId: string;
    personDocId: string;
    department: string;
    title: string;
    status: string;
}

interface AnniversaryRecord {
    id: string;
    personDocId: string;
    title: string;
    category: string;
    date: string;
    isLunar: boolean;
    lunarLeap: boolean;
    remindDisabled: boolean;
}

interface ItineraryRecord {
    id: string;
    personDocId: string;
    title: string;
    targetDate: string;
    targetTime: string;
    status: string;
}

interface CoreData {
    people: PersonRecord[];
    byDocId: Map<string, PersonRecord>;
    byItemId: Map<string, PersonRecord>;
    followUps: FollowUpRecord[];
    promises: PromiseRecord[];
    interactions: InteractionRecord[];
    anniversaries: AnniversaryRecord[];
    itineraries: ItineraryRecord[];
    orgCount: number;
    live: Map<string, LiveRow>;
    trash: TrashSets;
    access: Map<string, KernelReadonlyNotebook>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function safeId(value: unknown): string {
    const id = textOf(value);
    return id && SAFE_ID_RE.test(id) ? id : "";
}

function sqlQuote(value: string): string {
    return `'${String(value ?? "").replace(/\0/g, "").replace(/'/g, "''")}'`;
}

function truncateText(value: string, maxLen: number): string {
    const text = String(value ?? "");
    if (text.length <= maxLen) return text;
    let head = text.slice(0, Math.max(0, maxLen - 1));
    if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
    return `${head}…`;
}

function localDateKey(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDateKey(value: string): Date | null {
    const match = DATE_KEY_RE.exec(value);
    if (!match) return null;
    const [year, month, day] = value.split("-").map(Number);
    const checkYear = year === 0 ? 2000 : year;
    const date = new Date(checkYear, month - 1, day);
    if (date.getFullYear() !== checkYear || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
}

function isValidLunarDateKey(value: string, lunarLeap: boolean): boolean {
    if (!DATE_KEY_RE.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 30) return false;
    const checkYear = year > 0 ? year : 2000;
    const effectiveLeap = lunarLeap === true;
    const direct = lunarToSolar(checkYear, month, day, effectiveLeap);
    const fallback = day === 30 ? lunarToSolar(checkYear, month, 29, effectiveLeap) : undefined;
    return Boolean(direct || fallback);
}

function isValidDateKey(value: string): boolean {
    return parseDateKey(value) !== null;
}

function daysUntilDateKey(todayKey: string, targetKey: string): number {
    const today = parseDateKey(todayKey);
    const target = parseDateKey(targetKey);
    if (!today || !target) return Number.NaN;
    return Math.round((target.getTime() - today.getTime()) / DAY_MS);
}

function compareText(a: string, b: string): number {
    return a === b ? 0 : a < b ? -1 : 1;
}

function sameText(a: string, b: string): boolean {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function isBlockedNotebook(notebook: KernelReadonlyNotebook | undefined): boolean {
    if (!notebook) return true;
    if (notebook.closed === true || notebook.encrypted === true || notebook.unlocked === true) return true;
    const state = notebook.state.trim().toLowerCase();
    return state === "locked" || state === "unlocked" || state === "locking" || state === "unlocking";
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeText(value: unknown, maxLen: number, secrets: string[] = [], maskProfile = false): string {
    let text = typeof value === "string" ? value : "";
    if (!text) return "";
    text = redactSensitiveText(text, 12000);
    if (maskProfile) {
        for (const secret of secrets) {
            if (!secret || secret.length < 3) continue;
            text = text.replace(new RegExp(escapeRegExp(secret), "gi"), "[已脱敏]");
        }
        text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[已脱敏]");
        text = text.replace(/(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}\b/g, "[已脱敏]");
    }
    return truncateText(text, maxLen);
}

function parseSettings(raw: unknown): ContactsSettingsLite | null {
    if (!isRecord(raw) || raw.schemaVersion !== 1) return null;
    const notebookId = safeId(raw.notebookId);
    const avId = safeId(raw.avId);
    const dbBlockId = safeId(raw.dbBlockId);
    if (!notebookId || !avId || !dbBlockId) return null;
    const fieldMap: Record<string, string> = Object.create(null);
    if (isRecord(raw.fieldMap)) {
        for (const [key, value] of Object.entries(raw.fieldMap)) {
            const columnId = safeId(value);
            if (columnId) fieldMap[key] = columnId;
        }
    }
    return {
        notebookId,
        avId,
        dbBlockId,
        fieldMap,
        externalBridgeProfileEnabled: raw.externalBridgeProfileEnabled === true,
    };
}

async function loadWorkspace(transport: KernelReadonlyTransport): Promise<WorkspaceLite> {
    let settings: ContactsSettingsLite | null = null;
    try {
        settings = parseSettings(await transport.storageJson(SETTINGS_FILE));
    } catch {
        settings = null;
    }
    if (!settings) {
        return { initialized: false, settings: null, access: new Map(), notebookAccessible: false };
    }
    let access: Map<string, KernelReadonlyNotebook>;
    try {
        access = await transport.notebooks();
    } catch {
        throw new McpToolError("KERNEL_UNAVAILABLE", "无法核实思源笔记本访问状态，已拒绝读取人脉数据");
    }
    const notebookAccessible = !isBlockedNotebook(access.get(settings.notebookId));
    return { initialized: true, settings, access, notebookAccessible };
}

function requireAccessibleWorkspace(workspace: WorkspaceLite): ContactsSettingsLite {
    if (!workspace.initialized || !workspace.settings) {
        throw new McpToolError("WORKSPACE_NOT_INITIALIZED", "小驴人脉工作空间尚未初始化，设置文件不可读");
    }
    if (!workspace.notebookAccessible) {
        throw new McpToolError("NOTEBOOK_BLOCKED", "人脉笔记本当前不可访问（缺失/关闭/加密/锁定），已拒绝读取");
    }
    return workspace.settings;
}

async function readJsonStore(transport: KernelReadonlyTransport, file: string): Promise<unknown | null> {
    try {
        return await transport.storageJson(file);
    } catch {
        throw new McpToolError("DATA_UNAVAILABLE", `人脉数据文件 ${file} 无法读取，已停止返回结果`);
    }
}

function parseTrash(raw: unknown): TrashSets {
    const docIds = new Set<string>();
    const itemIds = new Set<string>();
    if (raw === null || raw === undefined) return { docIds, itemIds, all: new Set() };
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "trash-bin.json 格式异常，已拒绝查询");
    const entries = raw.entries;
    if (entries !== undefined && !Array.isArray(entries)) {
        throw new McpToolError("DATA_UNAVAILABLE", "trash-bin.json 格式异常，已拒绝查询");
    }
    for (const entry of Array.isArray(entries) ? entries : []) {
        if (!isRecord(entry)) continue;
        const docId = textOf(entry.docId);
        const itemId = textOf(entry.itemId);
        if (docId) docIds.add(docId);
        if (itemId) itemIds.add(itemId);
    }
    const all = new Set<string>();
    for (const id of docIds) all.add(id);
    for (const id of itemIds) all.add(id);
    return { docIds, itemIds, all };
}

function parseInteractions(raw: unknown): InteractionRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "interaction-events.json 格式异常，已拒绝查询");
    if (raw.events !== undefined && !Array.isArray(raw.events)) {
        throw new McpToolError("DATA_UNAVAILABLE", "interaction-events.json 格式异常，已拒绝查询");
    }
    const tombstones = new Set<string>();
    for (const value of Array.isArray(raw.tombstones) ? raw.tombstones : []) {
        if (typeof value !== "string") continue;
        const id = value.trim();
        if (id) tombstones.add(id);
    }
    const seenIds = new Set<string>();
    const seenIdentities = new Set<string>();
    const out: InteractionRecord[] = [];
    for (const item of Array.isArray(raw.events) ? raw.events : []) {
        if (!isRecord(item)) continue;
        const id = textOf(item.id);
        const personDocId = safeId(item.personDocId);
        const occurredAt = typeof item.occurredAt === "number" && Number.isFinite(item.occurredAt) ? item.occurredAt : Number.NaN;
        const localDate = textOf(item.localDate);
        if (!id || !personDocId || !Number.isFinite(occurredAt) || !isValidDateKey(localDate)) continue;
        if (tombstones.has(id) || seenIds.has(id)) continue;
        const source = typeof item.source === "string" ? item.source : "manual";
        const externalRef = typeof item.externalRef === "string" ? item.externalRef.trim() : "";
        const identity = externalRef
            ? JSON.stringify([personDocId, source, externalRef])
            : JSON.stringify([id]);
        if (seenIdentities.has(identity)) continue;
        seenIds.add(id);
        seenIdentities.add(identity);
        out.push({
            id,
            personDocId,
            occurredAt,
            localDate,
            source,
            type: textOf(item.type),
            direction: textOf(item.direction),
            note: typeof item.note === "string" ? item.note : "",
        });
    }
    return out;
}

function parseFollowUps(raw: unknown): FollowUpRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "follow-ups.json 格式异常，已拒绝查询");
    if (raw.items !== undefined && !Array.isArray(raw.items)) {
        throw new McpToolError("DATA_UNAVAILABLE", "follow-ups.json 格式异常，已拒绝查询");
    }
    const out: FollowUpRecord[] = [];
    for (const item of Array.isArray(raw.items) ? raw.items : []) {
        if (!isRecord(item)) continue;
        const id = textOf(item.id);
        const personDocId = safeId(item.personDocId);
        const dueDate = textOf(item.dueDate);
        const status = textOf(item.status);
        if (!id || !personDocId || !isValidDateKey(dueDate)) continue;
        if (status !== "open" && status !== "done" && status !== "cancelled") continue;
        const rawDocBlockId = item.docBlockId;
        let docBlockId = "";
        if (rawDocBlockId !== undefined && rawDocBlockId !== null) {
            if (typeof rawDocBlockId !== "string") continue;
            const trimmedBlockId = rawDocBlockId.trim();
            if (trimmedBlockId) {
                docBlockId = safeId(trimmedBlockId);
                if (!docBlockId) continue;
            }
        }
        out.push({
            id,
            personDocId,
            title: typeof item.title === "string" ? item.title : "",
            dueDate,
            status,
            createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : 0,
            docBlockId,
        });
    }
    return out;
}

function parsePromises(raw: unknown): PromiseRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "person-promises.json 格式异常，已拒绝查询");
    if (raw.promises !== undefined && !isRecord(raw.promises)) {
        throw new McpToolError("DATA_UNAVAILABLE", "person-promises.json 格式异常，已拒绝查询");
    }
    const out: PromiseRecord[] = [];
    for (const [mapDocId, list] of Object.entries(isRecord(raw.promises) ? raw.promises : {})) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
            if (!isRecord(item)) continue;
            const id = textOf(item.id);
            const personDocId = safeId(item.personDocId) || safeId(mapDocId);
            const status = textOf(item.status);
            const direction = textOf(item.direction);
            if (!id || !personDocId) continue;
            if (status !== "pending" && status !== "fulfilled" && status !== "broken") continue;
            if (direction !== "i_promised" && direction !== "they_promised") continue;
            const promisedOn = textOf(item.promisedOn);
            const dueOn = textOf(item.dueOn);
            out.push({
                id,
                personDocId,
                direction,
                title: typeof item.title === "string" ? item.title : "",
                detail: typeof item.detail === "string" ? item.detail : "",
                promisedOn: isValidDateKey(promisedOn) ? promisedOn : "",
                dueOn: isValidDateKey(dueOn) ? dueOn : "",
                status,
            });
        }
    }
    return out;
}

function parseMemberships(raw: unknown): MembershipRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "org-membership.json 格式异常，已拒绝查询");
    if (raw.memberships !== undefined && !Array.isArray(raw.memberships)) {
        throw new McpToolError("DATA_UNAVAILABLE", "org-membership.json 格式异常，已拒绝查询");
    }
    const tombstones = new Set<string>();
    for (const value of Array.isArray(raw.tombstones) ? raw.tombstones : []) {
        if (typeof value !== "string") continue;
        const id = value.trim();
        if (id) tombstones.add(id);
    }
    const seenIds = new Set<string>();
    const out: MembershipRecord[] = [];
    for (const item of Array.isArray(raw.memberships) ? raw.memberships : []) {
        if (!isRecord(item)) continue;
        const id = textOf(item.id);
        if (id && (tombstones.has(id) || seenIds.has(id))) continue;
        const orgDocId = safeId(item.orgDocId);
        const personDocId = safeId(item.personDocId);
        if (!orgDocId || !personDocId) continue;
        const status = textOf(item.status);
        if (id) seenIds.add(id);
        out.push({
            orgDocId,
            personDocId,
            department: typeof item.department === "string" ? item.department.trim() : "",
            title: typeof item.title === "string" ? item.title.trim() : "",
            status: status === "active" || status === "former" ? status : "former",
        });
    }
    return out;
}

function parseAnniversaries(raw: unknown): AnniversaryRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "person-anniversaries.json 格式异常，已拒绝查询");
    if (raw.anniversaries !== undefined && !isRecord(raw.anniversaries)) {
        throw new McpToolError("DATA_UNAVAILABLE", "person-anniversaries.json 格式异常，已拒绝查询");
    }
    const out: AnniversaryRecord[] = [];
    for (const [mapDocId, list] of Object.entries(isRecord(raw.anniversaries) ? raw.anniversaries : {})) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
            if (!isRecord(item)) continue;
            const id = textOf(item.id);
            const personDocId = safeId(item.personDocId) || safeId(mapDocId);
            const date = textOf(item.date);
            const title = typeof item.title === "string" ? item.title.trim() : "";
            const isLunar = item.isLunar === true;
            const lunarLeap = item.lunarLeap === true;
            if (!id || !personDocId || !title) continue;
            if (isLunar ? !isValidLunarDateKey(date, lunarLeap) : !isValidDateKey(date)) continue;
            const category = textOf(item.category);
            out.push({
                id,
                personDocId,
                title,
                category: category || "other",
                date,
                isLunar,
                lunarLeap,
                remindDisabled: item.remindDisabled === true,
            });
        }
    }
    return out;
}

function parseItineraries(raw: unknown): ItineraryRecord[] {
    if (raw === null || raw === undefined) return [];
    if (!isRecord(raw)) throw new McpToolError("DATA_UNAVAILABLE", "person-itineraries.json 格式异常，已拒绝查询");
    if (raw.itineraries !== undefined && !isRecord(raw.itineraries)) {
        throw new McpToolError("DATA_UNAVAILABLE", "person-itineraries.json 格式异常，已拒绝查询");
    }
    const out: ItineraryRecord[] = [];
    for (const [mapDocId, list] of Object.entries(isRecord(raw.itineraries) ? raw.itineraries : {})) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
            if (!isRecord(item)) continue;
            const id = textOf(item.id);
            const personDocId = safeId(item.personDocId) || safeId(mapDocId);
            const targetDate = textOf(item.targetDate);
            const status = textOf(item.status);
            if (!id || !personDocId || !isValidDateKey(targetDate)) continue;
            if (status !== "planned" && status !== "completed" && status !== "cancelled") continue;
            out.push({
                id,
                personDocId,
                title: typeof item.title === "string" ? item.title.trim() : "",
                targetDate,
                targetTime: textOf(item.targetTime),
                status,
            });
        }
    }
    return out;
}

function avValueText(value: Record<string, unknown>, key: string): string {
    const entry = value[key];
    if (!isRecord(entry)) return "";
    return typeof entry.content === "string" ? entry.content.trim() : "";
}

function parseRawPeople(render: { columns: unknown[]; rows: KernelReadonlyAvRow[] }, settings: ContactsSettingsLite): RawPerson[] {
    const fieldByKeyId = new Map<string, string>();
    for (const [field, keyId] of Object.entries(settings.fieldMap)) {
        if (keyId) fieldByKeyId.set(keyId, field);
    }
    const out: RawPerson[] = [];
    for (const row of render.rows) {
        let docId = "";
        let name = "";
        let group = "";
        let tags: string[] = [];
        let birthday = "";
        let isLunar = false;
        let phone = "";
        let email = "";
        let wechat = "";
        let website = "";
        for (const cell of row.cells) {
            const value = cell.value;
            const block = isRecord(value.block) ? value.block : null;
            if (value.type === "block" || block) {
                if (block) {
                    if (!docId && typeof block.id === "string") docId = safeId(block.id);
                    if (!name && typeof block.content === "string") name = block.content.trim();
                }
                continue;
            }
            const keyId = typeof value.keyID === "string" ? value.keyID : "";
            const field = keyId ? fieldByKeyId.get(keyId) : "";
            if (!field) continue;
            if (field === "birthday") {
                const date = value.date;
                if (
                    isRecord(date)
                    && date.isNotEmpty !== false
                    && typeof date.content === "number"
                    && Number.isFinite(date.content)
                    && date.content > 0
                ) {
                    const parsed = new Date(date.content);
                    if (!Number.isNaN(parsed.getTime())) birthday = localDateKey(parsed);
                }
            } else if (field === "lunarBirthday") {
                const checkbox = value.checkbox;
                if (isRecord(checkbox)) isLunar = checkbox.checked === true;
            } else if (field === "phone") {
                phone = avValueText(value, "phone") || avValueText(value, "text");
            } else if (field === "email") {
                email = avValueText(value, "email") || avValueText(value, "text");
            } else if (field === "wechat") {
                wechat = avValueText(value, "text") || avValueText(value, "phone");
            } else if (field === "website") {
                website = avValueText(value, "url") || avValueText(value, "text");
            } else if (field === "group") {
                if (Array.isArray(value.mSelect) && value.mSelect.length > 0 && isRecord(value.mSelect[0])) {
                    group = typeof value.mSelect[0].content === "string" ? value.mSelect[0].content.trim() : "";
                }
            } else if (field === "tags") {
                if (Array.isArray(value.mSelect)) {
                    tags = value.mSelect
                        .map((entry) => (isRecord(entry) && typeof entry.content === "string" ? entry.content.trim() : ""))
                        .filter(Boolean);
                }
            }
        }
        if (!docId) continue;
        out.push({ docId, itemId: safeId(row.id), name, group, tags, birthday, isLunar, phone, email, wechat, website });
    }
    return out;
}

function ialAttr(ial: string, name: string): string {
    if (!ial) return "";
    const match = new RegExp(`(?:^|[\\s{:])${name}="([^"]*)"`).exec(ial);
    if (!match) return "";
    return match[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

function parseJsonAttr(raw: string): unknown {
    const text = raw.trim();
    if (!text) return null;
    try {
        return JSON.parse(decodeURIComponent(text));
    } catch {
        try {
            return JSON.parse(text);
        } catch {
            return null;
        }
    }
}

function parseChannels(ial: string): ChannelLite[] {
    const parsed = parseJsonAttr(ialAttr(ial, "custom-lvct-channels"));
    if (!Array.isArray(parsed)) return [];
    const out: ChannelLite[] = [];
    for (const item of parsed) {
        if (!isRecord(item)) continue;
        const type = textOf(item.type);
        const value = textOf(item.value);
        if (!type || !value) continue;
        out.push({ type, value, isPrimary: item.isPrimary === true });
    }
    return out;
}

function parseLightweightOrgs(ial: string): LightOrgLite[] {
    const parsed = parseJsonAttr(ialAttr(ial, "custom-lvct-lightweight-orgs"));
    if (!Array.isArray(parsed)) return [];
    const out: LightOrgLite[] = [];
    for (const item of parsed) {
        if (!isRecord(item)) continue;
        const company = textOf(item.company);
        const department = textOf(item.department);
        const title = textOf(item.title);
        if (!company && !department && !title) continue;
        out.push({ company, department, title });
    }
    return out;
}

function parseLunarBirthday(ial: string): { birthday: string; lunarLeap: boolean } | null {
    return decodeLunarBirthdayAttr(ialAttr(ial, "custom-lvct-lunar-birthday"));
}

function channelValue(channels: ChannelLite[], types: string[]): string {
    for (const type of types) {
        const found = channels.find((channel) => channel.type === type);
        if (found && found.value) return found.value;
    }
    return "";
}

async function loadLiveRows(transport: KernelReadonlyTransport, ids: Iterable<string>): Promise<Map<string, LiveRow>> {
    const unique = Array.from(new Set(Array.from(ids).map(safeId).filter(Boolean)));
    const out = new Map<string, LiveRow>();
    for (let start = 0; start < unique.length; start += 200) {
        const chunk = unique.slice(start, start + 200);
        const statement = `SELECT id, box, hpath, content, ial FROM blocks WHERE id IN (${chunk.map(sqlQuote).join(",")}) LIMIT 1000`;
        let rows: Record<string, unknown>[];
        try {
            rows = await transport.sqlRows(statement);
        } catch {
            throw new McpToolError("VERIFICATION_FAILED", "无法核实文档实时块归属，已拒绝返回人脉数据");
        }
        for (const row of rows) {
            if (!isRecord(row)) continue;
            const id = safeId(row.id);
            const box = textOf(row.box);
            if (!id || !box) continue;
            out.set(id, {
                id,
                box,
                hpath: typeof row.hpath === "string" ? row.hpath : "",
                content: typeof row.content === "string" ? row.content.trim() : "",
                ial: typeof row.ial === "string" ? row.ial : "",
            });
        }
    }
    return out;
}

function isAllowedId(id: string, live: Map<string, LiveRow>, access: Map<string, KernelReadonlyNotebook>, trash: TrashSets): boolean {
    const safe = safeId(id);
    if (!safe || trash.all.has(safe)) return false;
    const row = live.get(safe);
    if (!row) return false;
    return !isBlockedNotebook(access.get(row.box));
}

async function scanOrganizationIds(transport: KernelReadonlyTransport): Promise<string[]> {
    const states = new Map<string, { active: boolean; removed: boolean }>();
    let cursor = "";
    for (let page = 0; page < ORG_SCAN_MAX_PAGES; page += 1) {
        const cursorSql = cursor ? ` AND root_id > ${sqlQuote(cursor)}` : "";
        const statement = `SELECT root_id, MIN(ial) AS ial, MAX(ial) AS maxIal, COUNT(*) AS markerCount FROM blocks WHERE ial LIKE '%custom-lvct-org="%'${cursorSql} GROUP BY root_id ORDER BY root_id LIMIT ${ORG_SCAN_PAGE_SIZE + 1}`;
        let rows: Record<string, unknown>[];
        try {
            rows = await transport.sqlRows(statement);
        } catch {
            throw new McpToolError("VERIFICATION_FAILED", "无法核实组织文档实时归属，已拒绝返回人脉数据");
        }
        const pageRows = rows.slice(0, ORG_SCAN_PAGE_SIZE);
        for (const row of pageRows) {
            if (!isRecord(row)) continue;
            const id = safeId(row.root_id);
            if (!id) continue;
            const texts: string[] = [];
            if (typeof row.ial === "string" && row.ial) texts.push(row.ial);
            if (typeof row.maxIal === "string" && row.maxIal && row.maxIal !== row.ial) texts.push(row.maxIal);
            let active = false;
            let removed = false;
            for (const ial of texts) {
                for (const match of ial.matchAll(/(?:^|[\s{:])custom-lvct-org="([^"]*)"/g)) {
                    if (match[1] === "1" || match[1] === "archived") active = true;
                }
                for (const match of ial.matchAll(/(?:^|[\s{:])custom-lvct-org-removed="([^"]*)"/g)) {
                    if (match[1] === "1") removed = true;
                }
            }
            const previous = states.get(id) ?? { active: false, removed: false };
            states.set(id, { active: previous.active || active, removed: previous.removed || removed });
        }
        if (rows.length <= ORG_SCAN_PAGE_SIZE) break;
        const nextCursor = safeId(pageRows.length > 0 ? pageRows[pageRows.length - 1].root_id : "");
        if (!nextCursor || nextCursor === cursor) {
            throw new McpToolError("VERIFICATION_FAILED", "组织文档分页游标未前进，已拒绝返回人脉数据");
        }
        cursor = nextCursor;
        if (page === ORG_SCAN_MAX_PAGES - 1) {
            throw new McpToolError("VERIFICATION_FAILED", "组织文档扫描超过安全页数，已拒绝返回人脉数据");
        }
    }
    const ids: string[] = [];
    for (const [id, state] of states) {
        if (state.active && !state.removed) ids.push(id);
    }
    return ids.sort(compareText);
}

function formatLightOrg(org: LightOrgLite): string {
    return [org.company, org.department, org.title].filter(Boolean).join(" · ");
}

function buildOrgSummary(personDocId: string, memberships: MembershipRecord[], lightOrgs: LightOrgLite[], live: Map<string, LiveRow>): string {
    const parts: string[] = [];
    for (const membership of memberships) {
        if (membership.personDocId !== personDocId || membership.status !== "active") continue;
        const orgName = live.get(membership.orgDocId)?.content || "";
        if (!orgName) continue;
        const label = [orgName, membership.department, membership.title].filter(Boolean).join(" · ");
        if (label && !parts.includes(label)) parts.push(label);
    }
    for (const org of lightOrgs) {
        const label = formatLightOrg(org);
        if (label && !parts.includes(label)) parts.push(label);
    }
    return truncateText(parts.join("；"), MAX_ORG_SUMMARY_CHARS);
}

async function loadCoreData(transport: KernelReadonlyTransport, workspace: WorkspaceLite): Promise<CoreData> {
    const settings = requireAccessibleWorkspace(workspace);
    let keys: unknown[];
    try {
        keys = await transport.attributeViewKeys(settings.avId);
    } catch {
        throw new McpToolError("WORKSPACE_UNAVAILABLE", "人脉数据库当前不可读，已拒绝返回结果");
    }
    if (!Array.isArray(keys) || keys.length === 0) {
        throw new McpToolError("WORKSPACE_UNAVAILABLE", "人脉数据库字段定义不可读，已拒绝返回结果");
    }
    let render: { columns: unknown[]; rows: KernelReadonlyAvRow[] };
    try {
        render = await transport.renderAttributeView(settings.avId, settings.dbBlockId);
    } catch {
        throw new McpToolError("WORKSPACE_UNAVAILABLE", "人脉数据库渲染失败，已拒绝返回结果");
    }
    const rawStores = await Promise.all([
        readJsonStore(transport, TRASH_FILE),
        readJsonStore(transport, INTERACTIONS_FILE),
        readJsonStore(transport, FOLLOWUPS_FILE),
        readJsonStore(transport, PROMISES_FILE),
        readJsonStore(transport, MEMBERSHIPS_FILE),
        readJsonStore(transport, ANNIVERSARIES_FILE),
        readJsonStore(transport, ITINERARIES_FILE),
    ]);
    const trash = parseTrash(rawStores[0]);
    const interactions = parseInteractions(rawStores[1]);
    const followUps = parseFollowUps(rawStores[2]);
    const promises = parsePromises(rawStores[3]);
    const memberships = parseMemberships(rawStores[4]);
    const anniversaries = parseAnniversaries(rawStores[5]);
    const itineraries = parseItineraries(rawStores[6]);
    const rawPeople = parseRawPeople(render, settings);
    // 回收站也可能只记 itemId：把对应人物文档也加入排除集合，避免其互动/跟进记录借尸还魂。
    for (const raw of rawPeople) {
        if (raw.docId && raw.itemId && trash.itemIds.has(raw.itemId)) trash.all.add(raw.docId);
    }
    const orgIds = await scanOrganizationIds(transport);

    const ids = new Set<string>([settings.dbBlockId]);
    for (const id of orgIds) ids.add(id);
    for (const person of rawPeople) {
        if (person.docId) ids.add(person.docId);
    }
    for (const item of followUps) {
        ids.add(item.personDocId);
        if (item.docBlockId) ids.add(item.docBlockId);
    }
    for (const item of promises) ids.add(item.personDocId);
    for (const item of interactions) ids.add(item.personDocId);
    for (const item of memberships) {
        ids.add(item.personDocId);
        ids.add(item.orgDocId);
    }
    for (const item of anniversaries) ids.add(item.personDocId);
    for (const item of itineraries) ids.add(item.personDocId);

    const live = await loadLiveRows(transport, ids);
    const allowed = (id: string): boolean => isAllowedId(id, live, workspace.access, trash);
    if (!allowed(settings.dbBlockId)) {
        throw new McpToolError("NOTEBOOK_BLOCKED", "人脉数据库块不可访问或位于受限笔记本，已拒绝读取");
    }

    const filteredMemberships = memberships.filter((item) => allowed(item.personDocId) && allowed(item.orgDocId));
    const seenDocs = new Set<string>();
    const rawPeopleById = new Map<string, RawPerson>();
    for (const raw of rawPeople) {
        if (!raw.docId || seenDocs.has(raw.docId)) continue;
        if (trash.docIds.has(raw.docId) || (raw.itemId && trash.itemIds.has(raw.itemId))) continue;
        if (!allowed(raw.docId)) continue;
        seenDocs.add(raw.docId);
        rawPeopleById.set(raw.docId, raw);
    }

    const people: PersonRecord[] = [];
    for (const raw of rawPeopleById.values()) {
        const row = live.get(raw.docId);
        if (!row) continue;
        const channels = parseChannels(row.ial);
        const lightOrgs = parseLightweightOrgs(row.ial);
        const decodedLunarBirthday = parseLunarBirthday(row.ial);
        let birthday = raw.birthday;
        let isLunar = raw.isLunar;
        let lunarLeap = false;
        if (decodedLunarBirthday && (isLunar || !birthday)) {
            birthday = decodedLunarBirthday.birthday;
            isLunar = true;
            lunarLeap = decodedLunarBirthday.lunarLeap;
        }
        const phone = raw.phone || channelValue(channels, ["phone", "landline"]);
        const email = raw.email || channelValue(channels, ["email"]);
        const wechat = raw.wechat || channelValue(channels, ["wechat"]);
        const website = raw.website || channelValue(channels, ["social"]);
        const address = channelValue(channels, ["address"]);
        const lastInteractionDate = interactions
            .filter((event) => event.personDocId === raw.docId)
            .reduce((latest, event) => (event.localDate > latest ? event.localDate : latest), "");
        const openFollowUpCount = followUps.filter((item) =>
            item.personDocId === raw.docId
            && item.status === "open"
            && (!item.docBlockId || allowed(item.docBlockId)),
        ).length;
        people.push({
            docId: raw.docId,
            itemId: raw.itemId,
            name: raw.name || row.content || raw.docId,
            group: raw.group,
            tags: raw.tags,
            orgSummary: buildOrgSummary(raw.docId, filteredMemberships, lightOrgs, live),
            birthday,
            isLunar,
            lunarLeap,
            phone,
            email,
            wechat,
            website,
            address,
            lastInteractionDate,
            openFollowUpCount,
        });
    }
    const byDocId = new Map<string, PersonRecord>();
    const byItemId = new Map<string, PersonRecord>();
    for (const person of people) {
        byDocId.set(person.docId, person);
        if (person.itemId) byItemId.set(person.itemId, person);
    }

    const filteredFollowUps = followUps.filter((item) => allowed(item.personDocId) && (!item.docBlockId || allowed(item.docBlockId)));
    const filteredPromises = promises.filter((item) => allowed(item.personDocId));
    const filteredInteractions = interactions.filter((item) => allowed(item.personDocId));
    const filteredAnniversaries = anniversaries.filter((item) => allowed(item.personDocId));
    const filteredItineraries = itineraries.filter((item) => allowed(item.personDocId));
    const orgCount = orgIds.filter((id) => allowed(id)).length;

    return {
        people,
        byDocId,
        byItemId,
        followUps: filteredFollowUps,
        promises: filteredPromises,
        interactions: filteredInteractions,
        anniversaries: filteredAnniversaries,
        itineraries: filteredItineraries,
        orgCount,
        live,
        trash,
        access: workspace.access,
    };
}

function readOptionalString(input: Record<string, unknown>, key: string, maxLen: number): string | null {
    const raw = input[key];
    if (raw === undefined || raw === null || raw === "") return null;
    if (typeof raw !== "string") throw new McpToolError("INVALID_ARGUMENT", `参数 ${key} 必须是字符串`);
    const value = raw.trim();
    if (!value) return null;
    if (value.length > maxLen) throw new McpToolError("INVALID_ARGUMENT", `参数 ${key} 超过长度上限 ${maxLen}`);
    return value;
}

function readInt(input: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
    const raw = input[key];
    if (raw === undefined || raw === null) return fallback;
    if (typeof raw !== "number" || !Number.isInteger(raw)) {
        throw new McpToolError("INVALID_ARGUMENT", `参数 ${key} 必须是整数`);
    }
    if (raw < min || raw > max) throw new McpToolError("INVALID_ARGUMENT", `参数 ${key} 超出范围 ${min}..${max}`);
    return raw;
}

function readPaging(input: Record<string, unknown>): { limit: number; offset: number } {
    const limit = readInt(input, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT);
    const cursor = readOptionalString(input, "cursor", MAX_CURSOR_LEN);
    let offset: number;
    if (cursor !== null) {
        if (!/^\d{1,12}$/.test(cursor)) throw new McpToolError("INVALID_ARGUMENT", "参数 cursor 必须是上一页返回的 nextCursor");
        const parsed = Number(cursor);
        if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_OFFSET) {
            throw new McpToolError("INVALID_ARGUMENT", `参数 cursor 超出范围 0..${MAX_OFFSET}`);
        }
        offset = parsed;
    } else {
        offset = readInt(input, "offset", 0, 0, MAX_OFFSET);
    }
    return { limit, offset };
}

function safeNextBirthday(birthday: string, isLunar: boolean, now: Date, lunarLeap: boolean): ReturnType<typeof nextBirthday> {
    try {
        return nextBirthday(birthday, isLunar, now, lunarLeap);
    } catch {
        return undefined;
    }
}

function personSecrets(person: PersonRecord): string[] {
    return [person.phone, person.email, person.wechat, person.birthday, person.address, person.website].filter((value) => Boolean(value));
}

function buildSafePerson(person: PersonRecord, mask: boolean, secrets: string[]): Record<string, unknown> {
    const safeTags = person.tags
        .map((tag) => sanitizeText(tag, MAX_FILTER_LEN, secrets, mask))
        .filter((tag) => Boolean(tag));
    const out: Record<string, unknown> = {
        docId: person.docId,
        name: sanitizeText(person.name, MAX_TITLE_CHARS, secrets, mask),
        group: sanitizeText(person.group, MAX_FILTER_LEN, secrets, mask),
        tags: safeTags,
        openFollowUpCount: person.openFollowUpCount,
    };
    const orgSummary = sanitizeText(person.orgSummary, MAX_ORG_SUMMARY_CHARS, secrets, mask);
    if (orgSummary) out.orgSummary = orgSummary;
    if (person.lastInteractionDate) out.lastInteractionDate = person.lastInteractionDate;
    return out;
}

function appendRestrictedProfile(out: Record<string, unknown>, person: PersonRecord): void {
    if (person.phone) out.phone = person.phone;
    if (person.email) out.email = person.email;
    if (person.wechat) out.wechat = person.wechat;
    if (person.birthday) {
        out.birthday = person.birthday;
        out.isLunar = person.isLunar;
        if (person.lunarLeap) out.lunarLeap = true;
    }
    if (person.address) out.address = person.address;
    if (person.website) out.website = person.website;
}

async function readExcerpt(
    transport: KernelReadonlyTransport,
    data: CoreData,
    docId: string,
    secrets: string[],
    maskProfile: boolean,
): Promise<string> {
    const docRow = data.live.get(docId);
    if (!docRow || isBlockedNotebook(data.access.get(docRow.box))) return "";
    const statement = `SELECT id, box, content FROM blocks WHERE root_id = ${sqlQuote(docId)} AND type IN ('p','h','l','b','c','t') AND content <> '' ORDER BY sort ASC LIMIT 40`;
    let rows: Record<string, unknown>[];
    try {
        rows = await transport.sqlRows(statement);
    } catch {
        throw new McpToolError("VERIFICATION_FAILED", "无法核实文档摘录实时块归属，已拒绝返回正文");
    }
    const parts: string[] = [];
    for (const row of rows) {
        if (!isRecord(row)) continue;
        const box = textOf(row.box);
        if (!box || box !== docRow.box || isBlockedNotebook(data.access.get(box))) continue;
        const id = safeId(row.id);
        if (id && data.trash.all.has(id)) continue;
        const content = typeof row.content === "string" ? row.content.replace(/\s+/g, " ").trim() : "";
        if (content) parts.push(content);
    }
    return sanitizeText(parts.join("\n"), MAX_EXCERPT_CHARS, secrets, maskProfile);
}

async function actionStats(transport: KernelReadonlyTransport, now: () => number): Promise<Record<string, unknown>> {
    const workspace = await loadWorkspace(transport);
    const zero = {
        initialized: workspace.initialized,
        notebookAccessible: false,
        personCount: 0,
        orgCount: 0,
        openFollowUpCount: 0,
        overdueFollowUpCount: 0,
        pendingPromiseCount: 0,
        upcomingBirthdayCount: 0,
        recentInteraction30d: 0,
    };
    if (!workspace.initialized || !workspace.settings) return { ...zero, initialized: false, notebookAccessible: false };
    if (!workspace.notebookAccessible) return zero;
    const data = await loadCoreData(transport, workspace);
    const nowMs = now();
    const nowDate = new Date(nowMs);
    const today = localDateKey(nowDate);
    const openFollowUps = data.followUps.filter((item) => item.status === "open");
    const pendingPromises = data.promises.filter((item) => item.status === "pending");
    const upcomingBirthdays = data.people.filter((person) => {
        if (!person.birthday) return false;
        const projection = safeNextBirthday(person.birthday, person.isLunar, nowDate, person.lunarLeap);
        return Boolean(projection && projection.daysUntil >= 0 && projection.daysUntil <= BIRTHDAY_STATS_WINDOW_DAYS);
    }).length;
    const cutoff = nowMs - INTERACTION_STATS_WINDOW_DAYS * DAY_MS;
    const recentInteractions = data.interactions.filter((event) => event.occurredAt >= cutoff && event.occurredAt <= nowMs).length;
    return {
        initialized: true,
        notebookAccessible: true,
        personCount: data.people.length,
        orgCount: data.orgCount,
        openFollowUpCount: openFollowUps.length,
        overdueFollowUpCount: openFollowUps.filter((item) => item.dueDate < today).length,
        pendingPromiseCount: pendingPromises.length,
        upcomingBirthdayCount: upcomingBirthdays,
        recentInteraction30d: recentInteractions,
    };
}

async function actionSearchPeople(transport: KernelReadonlyTransport, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { limit, offset } = readPaging(input);
    const keyword = readOptionalString(input, "keyword", MAX_QUERY_LEN) ?? readOptionalString(input, "query", MAX_QUERY_LEN) ?? "";
    const group = readOptionalString(input, "group", MAX_FILTER_LEN) ?? "";
    const tag = readOptionalString(input, "tag", MAX_FILTER_LEN) ?? "";
    const workspace = await loadWorkspace(transport);
    requireAccessibleWorkspace(workspace);
    const data = await loadCoreData(transport, workspace);
    const tokens = keyword.toLowerCase().split(/\s+/).filter(Boolean);
    const prepared = data.people.map((person) => {
        const safe = buildSafePerson(person, true, personSecrets(person));
        const safeName = String(safe.name ?? "");
        const safeGroup = String(safe.group ?? "");
        const safeTags = Array.isArray(safe.tags) ? safe.tags.map((item) => String(item)) : [];
        const safeOrgSummary = String(safe.orgSummary ?? "");
        return { docId: person.docId, safe, safeName, safeGroup, safeTags, safeOrgSummary };
    });
    const matched = prepared.filter((entry) => {
        if (group && !sameText(entry.safeGroup, group)) return false;
        if (tag && !entry.safeTags.some((item) => sameText(item, tag))) return false;
        if (tokens.length === 0) return true;
        const haystack = [entry.safeName, entry.safeGroup, entry.safeTags.join(" "), entry.safeOrgSummary].join(" ").toLowerCase();
        return tokens.every((token) => haystack.includes(token));
    }).sort((a, b) => compareText(a.safeName, b.safeName) || compareText(a.docId, b.docId));
    const items = matched.slice(offset, offset + limit).map((entry) => entry.safe);
    const next = offset + items.length;
    return {
        total: matched.length,
        limit,
        offset,
        nextCursor: next < matched.length ? String(next) : null,
        items,
    };
}

async function actionGetPerson(transport: KernelReadonlyTransport, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const docId = readOptionalString(input, "docId", MAX_ID_LEN);
    const id = readOptionalString(input, "id", MAX_ID_LEN);
    if (!docId && !id) throw new McpToolError("INVALID_ARGUMENT", "get_person 需要提供 docId 或 id");
    const includeProfile = input.includeProfile === true;
    const workspace = await loadWorkspace(transport);
    const settings = requireAccessibleWorkspace(workspace);
    const data = await loadCoreData(transport, workspace);
    let person: PersonRecord | undefined;
    if (docId) {
        person = data.byDocId.get(docId);
    } else if (id) {
        person = data.byDocId.get(id) ?? data.byItemId.get(id);
    }
    if (!person) throw new McpToolError("PERSON_NOT_FOUND", "未找到该联系人，或其文档当前不可访问");
    const profileAllowed = settings.externalBridgeProfileEnabled === true && includeProfile === true;
    const maskProfile = !profileAllowed;
    const secrets = personSecrets(person);
    const personOut = buildSafePerson(person, maskProfile, secrets);
    if (profileAllowed) appendRestrictedProfile(personOut, person);
    const recentInteractions = data.interactions
        .filter((event) => event.personDocId === person!.docId)
        .sort((a, b) => b.occurredAt - a.occurredAt || compareText(a.id, b.id))
        .slice(0, RECENT_INTERACTION_LIMIT)
        .map((event) => {
            const item: Record<string, unknown> = {
                id: event.id,
                occurredAt: event.occurredAt,
                localDate: event.localDate,
                source: event.source,
            };
            if (event.type) item.type = event.type;
            if (event.direction) item.direction = event.direction;
            if (event.note) {
                const note = sanitizeText(event.note, MAX_NOTE_CHARS, secrets, maskProfile);
                if (note) item.note = note;
            }
            return item;
        });
    const openFollowUps = data.followUps
        .filter((item) => item.personDocId === person!.docId && item.status === "open")
        .sort((a, b) => compareText(a.dueDate, b.dueDate) || a.createdAt - b.createdAt || compareText(a.id, b.id))
        .map((item) => {
            const out: Record<string, unknown> = {
                id: item.id,
                title: sanitizeText(item.title, MAX_TITLE_CHARS, secrets, maskProfile),
                dueDate: item.dueDate,
                createdAt: item.createdAt,
            };
            if (item.docBlockId) out.docBlockId = item.docBlockId;
            return out;
        });
    const pendingPromises = data.promises
        .filter((item) => item.personDocId === person!.docId && item.status === "pending")
        .sort((a, b) => compareText(a.dueOn || "9999-99-99", b.dueOn || "9999-99-99") || compareText(a.id, b.id))
        .map((item) => {
            const out: Record<string, unknown> = {
                id: item.id,
                direction: item.direction,
                title: sanitizeText(item.title, MAX_TITLE_CHARS, secrets, maskProfile),
                promisedOn: item.promisedOn,
                status: item.status,
            };
            if (item.detail) out.detail = sanitizeText(item.detail, MAX_NOTE_CHARS, secrets, maskProfile);
            if (item.dueOn) out.dueOn = item.dueOn;
            return out;
        });
    const excerpt = await readExcerpt(transport, data, person.docId, secrets, maskProfile);
    return { person: personOut, recentInteractions, openFollowUps, pendingPromises, excerpt };
}

type OccasionItem = Record<string, unknown> & { daysUntil: number };

async function actionUpcomingOccasions(transport: KernelReadonlyTransport, input: Record<string, unknown>, now: () => number): Promise<Record<string, unknown>> {
    const days = readInt(input, "days", UPCOMING_DEFAULT_DAYS, 1, 90);
    const limit = readInt(input, "limit", UPCOMING_DEFAULT_LIMIT, 1, MAX_LIMIT);
    const workspace = await loadWorkspace(transport);
    const settings = requireAccessibleWorkspace(workspace);
    const data = await loadCoreData(transport, workspace);
    const profileEnabled = settings.externalBridgeProfileEnabled === true;
    const maskProfile = !profileEnabled;
    const nowDate = new Date(now());
    const today = localDateKey(nowDate);
    const items: OccasionItem[] = [];
    const secretsFor = (docId: string): string[] => {
        const person = data.byDocId.get(docId);
        return person ? personSecrets(person) : [];
    };
    const personName = (docId: string): string => {
        const raw = data.byDocId.get(docId)?.name || data.live.get(docId)?.content || "";
        return sanitizeText(raw, MAX_TITLE_CHARS, secretsFor(docId), maskProfile);
    };
    for (const person of data.people) {
        if (!person.birthday) continue;
        const projection = safeNextBirthday(person.birthday, person.isLunar, nowDate, person.lunarLeap);
        if (!projection || projection.daysUntil < 0 || projection.daysUntil > days) continue;
        const item: OccasionItem = {
            kind: "birthday",
            personDocId: person.docId,
            personName: sanitizeText(person.name, MAX_TITLE_CHARS, personSecrets(person), maskProfile),
            date: localDateKey(projection.date),
            displayDate: projection.label,
            daysUntil: projection.daysUntil,
        };
        if (profileEnabled) {
            item.birthday = person.birthday;
            item.isLunar = person.isLunar;
            if (person.lunarLeap) item.lunarLeap = true;
        }
        items.push(item);
    }
    for (const anniversary of data.anniversaries) {
        if (anniversary.remindDisabled) continue;
        const item: AnniversaryItem = {
            id: anniversary.id,
            personDocId: anniversary.personDocId,
            title: anniversary.title,
            category: anniversary.category as AnniversaryItem["category"],
            date: anniversary.date,
            isLunar: anniversary.isLunar,
            lunarLeap: anniversary.lunarLeap,
            createdAt: 0,
            updatedAt: 0,
        };
        let projection: ReturnType<typeof nextAnniversary>;
        try {
            projection = nextAnniversary(item, nowDate);
        } catch {
            projection = undefined;
        }
        if (!projection || projection.daysUntil < 0 || projection.daysUntil > days) continue;
        const out: OccasionItem = {
            kind: "anniversary",
            id: anniversary.id,
            personDocId: anniversary.personDocId,
            personName: personName(anniversary.personDocId),
            title: sanitizeText(anniversary.title, MAX_TITLE_CHARS, secretsFor(anniversary.personDocId), maskProfile),
            category: anniversary.category,
            date: localDateKey(projection.nextDate),
            displayDate: projection.displayDate,
            daysUntil: projection.daysUntil,
            isLunar: anniversary.isLunar,
        };
        if (projection.yearsCount !== undefined && projection.yearsCount > 0) out.yearsCount = projection.yearsCount;
        items.push(out);
    }
    for (const itinerary of data.itineraries) {
        if (itinerary.status !== "planned") continue;
        const daysUntil = daysUntilDateKey(today, itinerary.targetDate);
        if (!Number.isFinite(daysUntil) || daysUntil < 0 || daysUntil > days) continue;
        const out: OccasionItem = {
            kind: "itinerary",
            id: itinerary.id,
            personDocId: itinerary.personDocId,
            personName: personName(itinerary.personDocId),
            title: sanitizeText(itinerary.title, MAX_TITLE_CHARS, secretsFor(itinerary.personDocId), maskProfile),
            date: itinerary.targetDate,
            daysUntil,
        };
        if (itinerary.targetTime) out.targetTime = itinerary.targetTime;
        items.push(out);
    }
    items.sort((a, b) =>
        a.daysUntil - b.daysUntil
        || compareText(String(a.kind), String(b.kind))
        || compareText(String(a.date), String(b.date))
        || compareText(String(a.personDocId), String(b.personDocId))
        || compareText(String(a.id || ""), String(b.id || "")));
    return {
        days,
        limit,
        total: items.length,
        items: items.slice(0, limit),
    };
}

async function actionLookupCreatorTrust(transport: KernelReadonlyTransport, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const platform = readOptionalString(input, "platform", 40) ?? "";
    const accountId = readOptionalString(input, "accountId", 500) ?? "";
    const name = readOptionalString(input, "name", MAX_FILTER_LEN) ?? "";
    if (!platform && !accountId && !name) {
        throw new McpToolError("INVALID_ARGUMENT", "lookup_creator_trust 需要提供 platform、accountId 或 name");
    }
    const workspace = await loadWorkspace(transport);
    requireAccessibleWorkspace(workspace);
    let raw: unknown;
    try {
        raw = await transport.storageJson(CREATOR_TRUST_FILE);
    } catch {
        throw new McpToolError("DATA_UNAVAILABLE", `信任博主数据文件 ${CREATOR_TRUST_FILE} 无法读取，已停止返回结果`);
    }
    if (raw !== null && raw !== undefined && (!isRecord(raw) || (raw.records !== undefined && !Array.isArray(raw.records)))) {
        throw new McpToolError("DATA_UNAVAILABLE", "creator-trust.json 格式异常，已拒绝查询");
    }
    const store = normalizeCreatorTrustStore(raw);
    const record = lookupCreatorTrust(store, {
        ...(platform ? { platform } : {}),
        ...(accountId ? { accountId } : {}),
        ...(name ? { name } : {}),
    });
    if (!record) return { found: false, record: null };
    const clean = (value: string, maxLen: number) => sanitizeText(value, maxLen);
    return {
        found: true,
        record: {
            id: record.id,
            entityKind: "creator",
            name: clean(record.name, MAX_TITLE_CHARS),
            accounts: record.accounts.map((account) => ({
                id: account.id,
                platform: account.platform,
                handle: clean(account.handle, 120),
                url: clean(account.url, 500),
            })),
            domains: record.domains.map((domain) => clean(domain, 60)),
            trustLevel: record.trustLevel,
            trustBadge: creatorTrustBadge(record),
            positioning: clean(record.positioning, 500),
            verificationTrail: record.verificationTrail.map((event) => ({
                id: event.id,
                date: event.date,
                summary: clean(event.summary, 600),
                ...(event.blockRef ? { blockRef: event.blockRef } : {}),
                ...(event.sourceUrl ? { sourceUrl: clean(event.sourceUrl, 500) } : {}),
            })),
            sponsorshipNotes: clean(record.sponsorshipNotes, 1000),
            representativeWorks: record.representativeWorks.map((work) => ({
                id: work.id,
                title: clean(work.title, 200),
                url: clean(work.url, 500),
            })),
            lastVerifiedDate: record.lastVerifiedDate,
            verificationReminderEnabled: record.verificationReminderEnabled,
            docId: record.docId,
            hpath: clean(record.hpath, 500),
            updatedAt: record.updatedAt,
        },
    };
}

const PROPERTIES: Record<string, McpSchema> = {
    keyword: { type: "string", maxLength: MAX_QUERY_LEN, description: "检索关键字（匹配姓名/分组/标签/机构摘要，不检索受限联系方式）" },
    query: { type: "string", maxLength: MAX_QUERY_LEN, description: "keyword 的别名" },
    group: { type: "string", maxLength: MAX_FILTER_LEN, description: "按分组精确筛选" },
    tag: { type: "string", maxLength: MAX_FILTER_LEN, description: "按标签精确筛选" },
    platform: { type: "string", maxLength: 40, description: "信任博主平台（wechat/bilibili/xiaohongshu/douyin/zhihu/x/youtube/blog/podcast/other）" },
    accountId: { type: "string", maxLength: 500, description: "信任博主账号 ID、handle 或主页链接（按规范化 URL 查重匹配）" },
    name: { type: "string", maxLength: MAX_FILTER_LEN, description: "信任博主名称（精确匹配）" },
    limit: { type: ["integer"], minimum: 1, maximum: MAX_LIMIT, description: "返回条数上限（1–50）" },
    offset: { type: ["integer"], minimum: 0, maximum: MAX_OFFSET, description: "偏移量（与 cursor 二选一）" },
    cursor: { type: "string", maxLength: MAX_CURSOR_LEN, description: "上一页返回的 nextCursor" },
    docId: { type: "string", maxLength: MAX_ID_LEN, description: "人物文档 ID" },
    id: { type: "string", maxLength: MAX_ID_LEN, description: "人物文档 ID 的别名（也接受数据库行 itemId）" },
    includeProfile: { type: "boolean", description: "仅在设置启用服务桥扩展资料读取且显式传 true 时返回电话/邮箱/微信/生日/地址等受限字段" },
    days: { type: ["integer"], minimum: 1, maximum: 90, description: "未来天数窗口（1–90，默认 30）" },
};

const DESCRIPTION = [
    "[read] 小驴人脉（Lv Contacts）只读查询工具：读取 contacts-settings.json 指向的人脉笔记本中经实时 blocks.box 核验的数据库人物行、跟进/承诺/纪念日/行程等本地数据。",
    "提供 stats、search_people、get_person、upcoming_occasions、lookup_creator_trust 五个只读 action；全部仅返回统一信封 {ok,action,data} 或 {ok:false,action,error}。",
    "lookup_creator_trust 只读查询 creator-trust.json 中的信任博主（独立信息源，不混入现实人脉、降温雷达或生日提醒）。",
    "默认隐藏电话/邮箱/微信/生日/地址等联系资料，仅在设置启用 externalBridgeProfileEnabled 且 get_person 显式 includeProfile=true 时返回；不读取个人备注库、地图密钥或浏览器本地存储，不写任何数据。",
].join(" ");

export interface LvContactsKernelOptions {
    now?: () => number;
}

/** 可注入传输构造 lv_contacts capability definition（单元测试直接复用；不接触全局 siyuan）。 */
export function createLvContactsMcpDefinition(
    transport: KernelReadonlyTransport,
    options: LvContactsKernelOptions = {},
): McpCapabilityDefinition {
    const now = typeof options.now === "function" ? options.now : () => Date.now();
    return {
        name: CAPABILITY_NAME,
        title: "小驴人脉 · 只读查询（lv_contacts）",
        description: DESCRIPTION,
        properties: PROPERTIES,
        settingsPath: SETTINGS_FILE,
        writeEnabledDefault: false,
        actions: {
            stats: {
                description: "[read] 汇总人脉工作空间统计（实时核验笔记本/文档归属与回收站过滤）",
                effects: { localRead: true },
                run: async () => actionStats(transport, now),
            },
            search_people: {
                description: "[read] 按关键字/分组/标签检索联系人（仅非敏感基础字段；默认不返回联系方式/生日/地址）",
                effects: { localRead: true },
                run: async (input) => actionSearchPeople(transport, input),
            },
            get_person: {
                description: "[read] 获取联系人详情、最近互动、未完成跟进、待履行承诺与受控摘录（<=2000 字）",
                effects: { localRead: true },
                run: async (input) => actionGetPerson(transport, input),
            },
            upcoming_occasions: {
                description: "[read] 查询近期纪念日/行程/生日提示（生日原始字段仅在启用扩展资料读取时返回）",
                effects: { localRead: true },
                run: async (input) => actionUpcomingOccasions(transport, input, now),
            },
            lookup_creator_trust: {
                description: "[read] 按平台/账号或主页链接/名称只读查询信任博主（独立信息源，不返回现实人脉，不写任何数据）",
                effects: { localRead: true },
                run: async (input) => actionLookupCreatorTrust(transport, input),
            },
        },
    };
}

if (typeof siyuan !== "undefined") {
    const api: kernel.ISiyuan = siyuan;
    const apiLike = api as unknown as KernelReadonlyApiLike;
    const transport = createKernelReadonlyTransport(apiLike);
    const writeTransport = createKernelWriteTransport(apiLike);
    const definition = createLvContactsMcpDefinition(transport);
    const writeDefinition = createLvContactsWriteDefinition(transport, writeTransport, {
        storage: (api as unknown as { storage?: WriteStorageLike }).storage,
        rpc: (api as unknown as { rpc?: WriteRpcLike }).rpc,
    });
    let registeredName = "";
    let writeRegisteredName = "";

    api.plugin.lifecycle.onload = async () => {
        await api.logger.info(`[${api.plugin.name}] kernel MCP loading (read-only ${CAPABILITY_NAME} + write ${MCP_WRITE_CAPABILITY})`);
        const reg = await registerKernelMcpCapability(api as unknown as KernelMcpSiyuanLike, definition);
        registeredName = reg.registered.name || CAPABILITY_NAME;
        const writeReg = await registerLvContactsWriteCapability(
            api as unknown as KernelMcpSiyuanLike,
            writeDefinition,
            transport,
            writeTransport,
            {
                storage: (api as unknown as { storage?: WriteStorageLike }).storage,
                rpc: (api as unknown as { rpc?: WriteRpcLike }).rpc,
            },
        );
        writeRegisteredName = writeReg.registered.name || MCP_WRITE_CAPABILITY;
        await api.logger.info(`[${api.plugin.name}] registered capability ${CAPABILITY_NAME} as ${registeredName} (read-only); ${MCP_WRITE_CAPABILITY} as ${writeRegisteredName} (controlled write)`);
    };

    api.plugin.lifecycle.onunload = async () => {
        for (const [name, registered] of [[CAPABILITY_NAME, registeredName], [MCP_WRITE_CAPABILITY, writeRegisteredName]] as const) {
            if (!registered) continue;
            try {
                await unregisterKernelMcpCapability(api as unknown as KernelMcpSiyuanLike, name);
                await api.logger.info(`[${api.plugin.name}] unregistered capability ${name}`);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                await api.logger.warn(`[${api.plugin.name}] unregisterCapability failed: ${redactSensitiveText(message, 200)}`);
            }
        }
        registeredName = "";
        writeRegisteredName = "";
    };
}

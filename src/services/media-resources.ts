/**
 * 人脉媒体引用（RM6）：新增图片存资源文件，存量 Base64 兼容读取。
 *
 * 写入顺序（头像、名片、组织 Logo 一致）：
 * 1. 先读回旧引用，作为回滚快照；
 * 2. 内嵌 Base64 → 上传为工作区资源文件并回读字节；已有资源路径 → 先回读核实；
 * 3. 只有资源回读成功后才由调用方切换引用；
 * 4. 引用写入失败或写入后回读不一致 → 回滚到旧引用。
 *
 * 存量内嵌 Base64 不做批量改写：只有用户更换这张图片时才按需迁移。
 */
import { flushBlockIndex, setBlockAttrs } from "../api/blocks.ts";
import { queryBlockIal, sqlCoalescer } from "../api/sql-coalescer.ts";
import { uploadImageAsset, verifyManagedAssetReadable } from "../api/assets.ts";
import { isEmbeddedImageDataUrl, isManagedAssetPath, readMediaAttributesFromIal } from "../domain/media-reference.ts";
import type { OrganizationProfileDraft } from "../domain/organization-profile.ts";

export const AVATAR_ATTR = "custom-lvct-avatar";
export const AVATAR_ICON_ATTR = "icon";
export const BUSINESS_CARD_ATTR = "custom-lvct-business-card";

/** 一次媒体切换的写入计划：attrs 为要写入的引用，previous 为回滚快照。 */
export interface MediaReferencePlan {
    /** 要写入块属性的键值（头像同时写 custom-lvct-avatar 与 icon）。 */
    attrs: Record<string, string>;
    /** 写入前的原值快照，用于失败回滚。 */
    previous: Record<string, string>;
    /** 规范化后的引用（空串表示清除）。 */
    reference: string;
    /** 本次新写入的资源文件路径；上传失败时的遗留资源只告警，不删除。 */
    uploadedAsset: string;
    /** 面向用户的媒体名称（头像 / 名片）。 */
    label: string;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function readAttr(attrs: Record<string, string>, key: string): string {
    return typeof attrs[key] === "string" ? attrs[key] : "";
}

/**
 * 用与 loadPersonAvatar/loadPersonBusinessCard 相同的读取路径（IAL）回读属性：
 * 先清 SQL 合并缓存并 flush 索引，避免 3 秒缓存或索引滞后把旧值当成新值核实。
 */
async function readMediaAttrs(blockId: string): Promise<Record<string, string>> {
    await flushBlockIndex();
    sqlCoalescer.clearCache(blockId);
    const ial = await queryBlockIal(blockId);
    /* 与读路径同一兜底：严格解析失败时按宽松正则取媒体属性，绝不让转义 IAL 阻断保存/清空。 */
    return readMediaAttributesFromIal(ial);
}

function isRemoteImageUrl(value: string): boolean {
    return /^https?:\/\//i.test(value);
}

/**
 * 把用户提供的新图片规范为可存储引用：
 * - "" → 清除；
 * - 内嵌 Base64 → 先写资源文件并回读；
 * - 工作区资源路径 → 先回读核实（原生资源选择器返回的路径）；
 * - http(s) → 仍按旧行为直接保存外链。
 */
async function resolveNewReference(input: string, label: string, namePrefix: string): Promise<{ reference: string; uploadedAsset: string }> {
    const raw = typeof input === "string" ? input.trim() : "";
    if (!raw) return { reference: "", uploadedAsset: "" };
    if (isEmbeddedImageDataUrl(raw)) {
        const path = await uploadImageAsset(raw, { namePrefix });
        return { reference: path, uploadedAsset: path };
    }
    if (isManagedAssetPath(raw)) {
        try {
            await verifyManagedAssetReadable(raw);
        } catch (error) {
            throw new Error(`${label}资源无法回读，已保留原${label}：${errorMessage(error)}`, { cause: error });
        }
        return { reference: raw, uploadedAsset: "" };
    }
    if (isRemoteImageUrl(raw)) return { reference: raw, uploadedAsset: "" };
    throw new Error(`${label}内容不是受支持的图片（data URL、工作区资源或 http(s) 链接），已保留原${label}`);
}

function avatarPrevious(attrs: Record<string, string>): Record<string, string> {
    return {
        [AVATAR_ATTR]: readAttr(attrs, AVATAR_ATTR),
        [AVATAR_ICON_ATTR]: readAttr(attrs, AVATAR_ICON_ATTR),
    };
}

/** 规划联系人头像切换：先读旧值，再上传/回读新图；任一步失败都不会触碰引用。 */
export async function planAvatarMediaReference(blockId: string, input: string): Promise<MediaReferencePlan> {
    const attrs = await readMediaAttrs(blockId);
    const previous = avatarPrevious(attrs);
    const next = await resolveNewReference(input, "头像", "lvct-avatar");
    return {
        attrs: { [AVATAR_ATTR]: next.reference, [AVATAR_ICON_ATTR]: next.reference },
        previous,
        reference: next.reference,
        uploadedAsset: next.uploadedAsset,
        label: "头像",
    };
}

/** 规划联系人实体名片切换；流程与头像一致。 */
export async function planBusinessCardMediaReference(blockId: string, input: string): Promise<MediaReferencePlan> {
    const attrs = await readMediaAttrs(blockId);
    const previous = { [BUSINESS_CARD_ATTR]: readAttr(attrs, BUSINESS_CARD_ATTR) };
    const next = await resolveNewReference(input, "名片", "lvct-business-card");
    return {
        attrs: { [BUSINESS_CARD_ATTR]: next.reference },
        previous,
        reference: next.reference,
        uploadedAsset: next.uploadedAsset,
        label: "名片",
    };
}

/** 引用写入后的回读核实：不一致时回滚旧引用并抛错；读回失败时不盲目回滚。 */
export async function verifyMediaReference(blockId: string, plan: MediaReferencePlan): Promise<void> {
    let current: Record<string, string>;
    try {
        current = await readMediaAttrs(blockId);
    } catch (error) {
        throw new Error(`${plan.label}写入结果未核实，请刷新后确认：${errorMessage(error)}`, { cause: error });
    }
    const mismatched = Object.keys(plan.attrs).filter((key) => (typeof current[key] === "string" ? current[key] : "") !== plan.attrs[key]);
    if (mismatched.length === 0) return;
    try {
        await rollbackMediaReference(blockId, plan);
    } catch (error) {
        throw new Error(`${plan.label}写入未核实，回滚失败，请刷新后手动核对：${errorMessage(error)}`, { cause: error });
    }
    throw new Error(`${plan.label}写入未核实，已回滚并保留原${plan.label}`);
}

/** 引用写入失败/未核实时的回滚：恢复写入前的属性快照。 */
export async function rollbackMediaReference(blockId: string, plan: MediaReferencePlan): Promise<void> {
    await setBlockAttrs(blockId, plan.previous);
}

/** 目标工作区里资源文件是否存在（供跨工作区恢复做存在性检查，不抛错）。 */
export async function isManagedAssetAvailable(path: string): Promise<boolean> {
    if (!isManagedAssetPath(path)) return false;
    try {
        await verifyManagedAssetReadable(path);
        return true;
    } catch {
        return false;
    }
}

/**
 * 组织 Logo（organization-profiles.json）：新增内嵌图片先写资源文件并回读；
 * 存量 Base64、已有资源路径与外链均原样保留，不做批量改写。
 * `verifyExisting` 用于"本次确实切换了引用"的场景：已有资源路径也先回读核实。
 */
export async function adoptOrganizationLogoReference(
    profile: OrganizationProfileDraft,
    options: { verifyExisting?: boolean } = {},
): Promise<OrganizationProfileDraft> {
    const logo = typeof profile.logoDataUrl === "string" ? profile.logoDataUrl.trim() : "";
    if (!logo) return profile;
    if (isEmbeddedImageDataUrl(logo)) {
        const path = await uploadImageAsset(logo, { namePrefix: "lvct-org-logo" });
        return { ...profile, logoDataUrl: path };
    }
    if (options.verifyExisting && isManagedAssetPath(logo)) {
        try {
            await verifyManagedAssetReadable(logo);
        } catch (error) {
            throw new Error(`组织 Logo 资源无法回读，已保留原资料：${errorMessage(error)}`, { cause: error });
        }
    }
    return profile;
}

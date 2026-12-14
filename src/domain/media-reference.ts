/**
 * 媒体引用形状判定（纯函数，无 IO）。
 *
 * RM6：新增图片保存为工作区资源文件（`assets/<文件名>`），存量内嵌 Base64 仍按原样读取。
 * 域层只判断字符串形状；真正的上传、回读与写入由 api/services 层完成。
 */
import { organizationIalAttributes } from "./organization-operations.ts";

/**
 * 工作区资源文件相对路径：只允许 `assets/` 前缀与单段安全文件名。
 * 允许中文/空格（思源历史资源可能如此），但禁止目录穿越、绝对路径、
 * 引号/尖括号与控制字符，以及会被 URL 当作查询/锚点的 `#` `?`。
 */
export const MANAGED_ASSET_PATH_RE = /^assets\/(?!\.{1,2}$)[^/\\"'<>#?\u0000-\u001F]+$/;

/** 受支持的内嵌图片 data URL（与历史头像/Logo 校验保持同一集合，另含组织 Logo 使用的 SVG）。 */
const IMAGE_DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/i;

export function isManagedAssetPath(value: unknown): value is string {
    return typeof value === "string" && MANAGED_ASSET_PATH_RE.test(value.trim());
}

export function isEmbeddedImageDataUrl(value: unknown): value is string {
    return typeof value === "string" && IMAGE_DATA_URL_RE.test(value.trim());
}

/** 解析内嵌图片 data URL 的 MIME 与 base64 载荷；形状不合法返回 null。 */
export function splitEmbeddedImageDataUrl(value: string): { mime: string; base64: string } | null {
    if (typeof value !== "string") return null;
    const match = IMAGE_DATA_URL_RE.exec(value.trim());
    return match ? { mime: match[1].toLowerCase(), base64: match[2] } : null;
}

/** 写入路径关心的媒体属性；读取时容忍思源对引号/换行的转义。 */
export const MEDIA_IAL_ATTRS = ["custom-lvct-avatar", "icon", "custom-lvct-business-card"] as const;

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 宽松读取单个 IAL 属性（读取兜底，不代替严格解析）：
 * - 支持值内含 `\"` 转义引号、字面换行与 `\n` 转义；
 * - 保留原始转义形态，回滚写回时不会二次转义；
 * - 只在属性名边界（行首/空白/`{`）后匹配，避免命中其他属性值里的同名文本。
 */
export function readIalAttributeLoose(ial: string, key: string): string {
    if (typeof ial !== "string" || !ial.trim() || !key) return "";
    const pattern = new RegExp(`(?:^|[\\s{])${escapeRegExp(key)}\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"`, "s");
    const match = pattern.exec(ial);
    return match ? match[1] : "";
}

/**
 * 读取媒体引用：先严格解析；遇到思源转义过的合法 IAL（严格解析会拒绝）时，
 * 按宽松正则取本插件关心的三个属性，缺失按空串。写路径与读路径共用，避免"读得出、写不了"。
 */
export function readMediaAttributesFromIal(ial: string): Record<string, string> {
    const out: Record<string, string> = {};
    let strict: Record<string, string> | null = null;
    if (typeof ial === "string" && ial.trim()) {
        try {
            strict = organizationIalAttributes(ial);
        } catch {
            strict = null;
        }
    }
    for (const key of MEDIA_IAL_ATTRS) {
        const value = strict ? strict[key] : readIalAttributeLoose(ial, key);
        out[key] = typeof value === "string" ? value : "";
    }
    return out;
}

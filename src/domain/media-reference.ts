/**
 * 媒体引用形状判定（纯函数，无 IO）。
 *
 * RM6：新增图片保存为工作区资源文件（`assets/<文件名>`），存量内嵌 Base64 仍按原样读取。
 * 域层只判断字符串形状；真正的上传、回读与写入由 api/services 层完成。
 */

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

/**
 * CSV / Excel 导出的联系人表格纯函数解析器与模板生成器。
 * 遵循 RFC 4180 规范并兼容带有 UTF-8 BOM 的中文 Excel 文件。
 * 纯函数，零外部依赖（严格遵守 domain/ 架构约束）。
 */
import type { VCardContact } from "./vcard.ts";
import { isValidDateKey } from "./date-key.ts";
import type { ContactSummary } from "./person.ts";
import { profileText } from "./people-profiles.ts";
import { extractNormalizedRegion } from "./region.ts";
import { formatOccupationsText } from "./occupations.ts";
import {
    assertImportTextSize,
    IMPORT_CSV_MAX_CHARS,
    IMPORT_CSV_MAX_COLUMNS,
    IMPORT_CSV_MAX_FIELD_CHARS,
    IMPORT_CSV_MAX_ROWS,
    IMPORT_LIMIT_MSG,
} from "./import-guards.ts";

/** 解析标准 CSV 格式文本（处理双引号转义、逗号分隔、换行） */
export function parseCsvRows(text: string): string[][] {
    assertImportTextSize(text, IMPORT_CSV_MAX_CHARS);
    // 移除 UTF-8 BOM（若存在）
    const cleanText = text.replace(/^\uFEFF/, "");
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = "";
    let inQuotes = false;

    const pushField = () => {
        currentRow.push(currentField.trim());
        currentField = "";
    };
    const pushRow = () => {
        pushField();
        if (currentRow.length > IMPORT_CSV_MAX_COLUMNS) throw new Error(IMPORT_LIMIT_MSG);
        if (currentRow.some((field) => field.length > 0)) {
            if (rows.length >= IMPORT_CSV_MAX_ROWS) throw new Error(IMPORT_LIMIT_MSG);
            rows.push(currentRow);
        }
        currentRow = [];
    };

    for (let i = 0; i < cleanText.length; i++) {
        const char = cleanText[i];
        const nextChar = cleanText[i + 1];

        if (inQuotes) {
            if (char === '"') {
                if (nextChar === '"') {
                    // 转义双引号 "" -> "
                    currentField += '"';
                    i++;
                } else {
                    // 离开引号
                    inQuotes = false;
                }
            } else {
                currentField += char;
            }
            if (currentField.length > IMPORT_CSV_MAX_FIELD_CHARS) throw new Error(IMPORT_LIMIT_MSG);
        } else {
            if (char === '"') {
                inQuotes = true;
            } else if (char === ",") {
                pushField();
            } else if (char === "\r") {
                if (nextChar === "\n") i++;
                pushRow();
            } else if (char === "\n") {
                pushRow();
            } else {
                currentField += char;
                if (currentField.length > IMPORT_CSV_MAX_FIELD_CHARS) throw new Error(IMPORT_LIMIT_MSG);
            }
        }
    }

    if (currentField.length > 0 || currentRow.length > 0) {
        pushRow();
    }

    return rows;
}

const COLUMN_ALIASES: Record<string, string[]> = {
    name: ["姓名", "名字", "联系人", "全名", "name", "fullname", "full name", "contact"],
    phone: ["电话", "手机", "手机号", "电话号码", "移动电话", "手机号码", "phone", "mobile", "tel", "cell"],
    wechat: ["微信", "微信号", "wechat", "weixin", "wx"],
    email: ["邮箱", "电子邮箱", "邮件", "email", "mail"],
    website: ["网站", "网址", "主页", "个人网站", "个人主页", "website", "url", "homepage", "site"],
    birthday: ["生日", "出生日期", "公历生日", "birthday", "bday"],
    isLunar: ["是否农历", "农历", "阴历", "是否阴历", "islunar", "lunar"],
    group: ["分组", "群组", "类别", "分类", "group", "category"],
    tags: ["标签", "tag", "tags"],
    org: ["组织", "公司", "单位", "学校", "工作单位", "机构", "organization", "company", "org", "school"],
    department: ["部门", "科室", "院系", "department", "dept"],
    title: ["职位", "职务", "头衔", "职称", "title", "position"],
    occupation: ["职业/技能专长", "职业／技能专长", "职业/技能", "职业／技能", "职业技能", "职业", "技能专长", "技能", "专长", "occupation", "occupations", "job", "skill", "skills"],
    note: ["备注", "说明", "个人备注", "note", "notes", "remark"],
};

function matchColumn(header: string): string | null {
    const normalized = header.toLowerCase().replace(/[\s*_#()（）*]/g, "").trim();
    if (!normalized) return null;

    let bestKey: string | null = null;
    let bestScore = 0;

    for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
        for (const alias of aliases) {
            const normalizedAlias = alias.toLowerCase().replace(/[\s*_#()（）*]/g, "").trim();
            if (!normalizedAlias) continue;
            let score = 0;
            if (normalized === normalizedAlias) {
                score = 1000 + normalizedAlias.length;
            } else if (normalized.endsWith(normalizedAlias)) {
                score = 500 + normalizedAlias.length;
            } else if (normalized.startsWith(normalizedAlias)) {
                score = 100 + normalizedAlias.length;
            }
            if (score > bestScore) {
                bestScore = score;
                bestKey = key;
            }
        }
    }
    return bestKey;
}

function parseBooleanValue(val: string): boolean {
    const s = val.trim().toLowerCase();
    return ["是", "对", "yes", "y", "true", "1", "农历", "阴历"].includes(s);
}

function normalizeBirthday(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    let match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(trimmed);
    if (match) {
        const y = match[1];
        const m = match[2].padStart(2, "0");
        const d = match[3].padStart(2, "0");
        const ymd = `${y}-${m}-${d}`;
        return isValidDateKey(ymd) ? ymd : "";
    }
    match = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
    if (match) {
        const ymd = `${match[1]}-${match[2]}-${match[3]}`;
        return isValidDateKey(ymd) ? ymd : "";
    }
    return "";
}

/** 解析 CSV 内容为标准联系人列表（兼容各种别名与中英文表头） */
export function parseCsvContacts(csvText: string): VCardContact[] {
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
        throw new Error("CSV 文件缺少有效数据行，请核对后重试");
    }

    // 寻找表头行
    let headerRowIndex = -1;
    let fieldIndices: Record<string, number> = {};

    for (let r = 0; r < Math.min(rows.length, 5); r++) {
        const row = rows[r];
        const mapping: Record<string, number> = {};
        for (let c = 0; c < row.length; c++) {
            const matched = matchColumn(row[c]);
            if (matched && mapping[matched] === undefined) {
                mapping[matched] = c;
            }
        }
        if (mapping.name !== undefined) {
            headerRowIndex = r;
            fieldIndices = mapping;
            break;
        }
    }

    if (headerRowIndex === -1 || fieldIndices.name === undefined) {
        throw new Error("CSV 文件未找到「姓名」列，请下载标准模板核对表头");
    }

    const contacts: VCardContact[] = [];

    for (let r = headerRowIndex + 1; r < rows.length; r++) {
        const row = rows[r];
        const nameCol = fieldIndices.name;
        const name = (row[nameCol] ?? "").trim();
        if (!name) continue; // 姓名为空跳过

        const phone = fieldIndices.phone !== undefined ? (row[fieldIndices.phone] ?? "").trim() : "";
        const email = fieldIndices.email !== undefined ? (row[fieldIndices.email] ?? "").trim() : "";
        const wechat = fieldIndices.wechat !== undefined ? (row[fieldIndices.wechat] ?? "").trim() : "";
        const website = fieldIndices.website !== undefined ? (row[fieldIndices.website] ?? "").trim() : "";
        const bdayRaw = fieldIndices.birthday !== undefined ? (row[fieldIndices.birthday] ?? "").trim() : "";
        const isLunarRaw = fieldIndices.isLunar !== undefined ? (row[fieldIndices.isLunar] ?? "").trim() : "";
        const group = fieldIndices.group !== undefined ? (row[fieldIndices.group] ?? "").trim() : "";
        const tagsRaw = fieldIndices.tags !== undefined ? (row[fieldIndices.tags] ?? "").trim() : "";
        const org = fieldIndices.org !== undefined ? (row[fieldIndices.org] ?? "").trim() : "";
        const department = fieldIndices.department !== undefined ? (row[fieldIndices.department] ?? "").trim() : "";
        const title = fieldIndices.title !== undefined ? (row[fieldIndices.title] ?? "").trim() : "";
        const occupationText = fieldIndices.occupation !== undefined ? (row[fieldIndices.occupation] ?? "").trim() : "";
        const note = fieldIndices.note !== undefined ? (row[fieldIndices.note] ?? "").trim() : "";

        const birthday = normalizeBirthday(bdayRaw);
        const isLunar = parseBooleanValue(isLunarRaw);

        const tags = tagsRaw
            ? tagsRaw.split(/[\s,、，#]+/).map((t) => t.trim()).filter(Boolean)
            : [];

        contacts.push({
            name,
            phone,
            email,
            wechat,
            website,
            birthday,
            isLunar,
            tags,
            ...(group ? { group } : {}),
            ...(org ? { org } : {}),
            ...(department ? { department } : {}),
            ...(title ? { title } : {}),
            ...(occupationText ? { occupationText } : {}),
            ...(note ? { note } : {}),
        });
    }

    if (contacts.length === 0) {
        throw new Error("CSV 文件中未读取到任何有效联系人数据");
    }

    return contacts;
}

/** 生成自带 UTF-8 BOM 的标准 CSV 模版，Excel 双击打开绝不乱码 */
export function generateCsvTemplate(): string {
    const BOM = "\uFEFF";
    const header = "姓名*,电话,微信号,邮箱,生日(YYYY-MM-DD),是否农历(是/否),分组,标签(空格分隔),职业/技能,组织/公司,部门,职位,备注";
    const row1 = "张三,13800138000,zhangsan_wx,zhangsan@example.com,1992-05-20,否,同事,投资 业务,职业:投资经理（主）、技能:财务分析（熟练）,金雨茂物,投资部,副总裁,大学同学";
    const row2 = "李四,13900139000,lisi_wx,lisi@example.com,1995-08-15,是,朋友,老乡,职业:电工（会）,,技术部,资深工程师,";
    return `${BOM}${header}\r\n${row1}\r\n${row2}\r\n`;
}

export function escapeCsvField(val: unknown): string {
    if (val === undefined || val === null) return "";
    let str = String(val);
    // 电子表格公式注入防御 (OWASP CSV Injection Defense)
    if (/^\s*[=@\t]/.test(str) || (/^\s*[+\-]/.test(str) && !/^\s*[+\-]?\d+(\.\d+)?\s*$/.test(str))) {
        str = `'${str}`;
    }
    if (str.includes('"') || str.includes(",") || str.includes("\n") || str.includes("\r")) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/** 导出联系人为符合 RFC 4180 标准且自带 UTF-8 BOM 的 CSV 文本 */
export function exportContactsToCsv(people: readonly ContactSummary[]): string {
    const BOM = "\uFEFF";
    const header = [
        "姓名", "电话", "微信", "邮箱", "网站", "生日", "农历", "分组", "标签", "职业/技能", "城市", "组织与职位"
    ].map(escapeCsvField).join(",");

    const rows: string[] = [header];
    for (const p of people) {
        const org = profileText(p.profile, "work");
        const cleanOrg = org !== "未填写" && org !== "尚未核实" && org !== "组织归属尚未核实" ? org : "";
        const city = extractNormalizedRegion(p).city;
        const cleanCity = city !== "未知" ? city : "";

        const row = [
            escapeCsvField(p.name),
            escapeCsvField(p.phone),
            escapeCsvField(p.wechat),
            escapeCsvField(p.email),
            escapeCsvField(p.website),
            escapeCsvField(p.birthday),
            escapeCsvField(p.isLunar ? "是" : "否"),
            escapeCsvField(p.group),
            escapeCsvField(p.tags.join(" ")),
            escapeCsvField(formatOccupationsText(p.occupations)),
            escapeCsvField(cleanCity),
            escapeCsvField(cleanOrg),
        ].join(",");
        rows.push(row);
    }

    return `${BOM}${rows.join("\r\n")}\r\n`;
}

/** 导出联系人为美观对齐的思源/GitHub Markdown 宽表 */
export function exportContactsToMarkdownTable(people: readonly ContactSummary[], title?: string): string {
    const lines: string[] = [];
    if (title?.trim()) {
        lines.push(`### 📋 ${title.trim()}（共 ${people.length} 人）\n`);
    }
    lines.push("| 姓名 | 分组 | 电话 | 微信 | 邮箱 | 城市 | 组织与职位 | 标签 |");
    lines.push("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |");
    for (const p of people) {
        const org = profileText(p.profile, "work");
        const cleanOrg = org !== "未填写" && org !== "尚未核实" && org !== "组织归属尚未核实" ? org : "";
        const city = extractNormalizedRegion(p).city;
        const cleanCity = city !== "未知" ? city : "";
        const escapeCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
        lines.push(`| ${escapeCell(p.name)} | ${escapeCell(p.group)} | ${escapeCell(p.phone)} | ${escapeCell(p.wechat)} | ${escapeCell(p.email)} | ${escapeCell(cleanCity)} | ${escapeCell(cleanOrg)} | ${escapeCell(p.tags.join(" "))} |`);
    }
    return lines.join("\n");
}

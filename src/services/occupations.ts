/**
 * 职业／技能专长 IAL 持久化（人物文档属性 `custom-lv-occupations`）：
 * per-doc Web Lock + 写后回读校验 + 失效名册；不新增 AV 列、不新增自管 JSON。
 */
import { flushBlockIndex, setBlockAttrs } from "../api/blocks";
import { queryBlockIal, sqlCoalescer } from "../api/sql-coalescer";
import { withStoreLock } from "../data/storage";
import { organizationIalAttributes } from "../domain/organization-operations";
import {
    OCCUPATIONS_ATTR,
    lookupDictionaryKind,
    normalizePersonOccupations,
    parseOccupationQuickInput,
    parseOccupationsAttr,
    serializeOccupationsAttr,
    validatePersonOccupations,
    type OccupationDictionary,
    type PersonOccupation,
    type QuickOccupationInput,
} from "../domain/occupations";
import { loadOccupationDictionary } from "./occupation-dictionary-loader";
import { invalidateRoster } from "./roster";

const NODE_ID = /^\d{14}-[0-9a-z]{7}$/;

function assertPersonDocId(personDocId: string): void {
    if (!NODE_ID.test(personDocId)) throw new Error("人物文档 ID 无效");
}

function extractOccupationsFromIal(ial: string | null | undefined): PersonOccupation[] {
    if (!ial) return [];
    let attrs: Record<string, string> = {};
    try {
        attrs = organizationIalAttributes(ial);
    } catch {
        const m = ial.match(new RegExp(`${OCCUPATIONS_ATTR}="([^"]*)"`));
        if (m) attrs[OCCUPATIONS_ATTR] = m[1];
    }
    return parseOccupationsAttr(attrs[OCCUPATIONS_ATTR]);
}

async function readOccupationsUnlocked(personDocId: string): Promise<PersonOccupation[]> {
    await flushBlockIndex();
    return extractOccupationsFromIal(await queryBlockIal(personDocId));
}

export async function loadPersonOccupations(personDocId: string): Promise<PersonOccupation[]> {
    assertPersonDocId(personDocId);
    return withStoreLock(`person-occupations:${personDocId}`, () => readOccupationsUnlocked(personDocId));
}

/** 快捷输入 + 词库类型（词库懒加载失败不阻断，仍按前缀/自由填写解析）。 */
export async function parseOccupationQuickInputWithDictionary(text: string): Promise<QuickOccupationInput> {
    let dictionary: OccupationDictionary | undefined;
    try { dictionary = await loadOccupationDictionary(); } catch { /* 词库不可用时退化为前缀/自由填写 */ }
    return parseOccupationQuickInput(text, (name) => lookupDictionaryKind(dictionary, name));
}

export async function savePersonOccupations(
    personDocId: string,
    items: readonly PersonOccupation[],
): Promise<PersonOccupation[]> {
    assertPersonDocId(personDocId);
    const errors = validatePersonOccupations(items);
    if (errors.length > 0) throw new Error(errors.join("；"));
    const prepared = normalizePersonOccupations(items);
    return withStoreLock(`person-occupations:${personDocId}`, async () => {
        const old = await readOccupationsUnlocked(personDocId);
        if (JSON.stringify(old) === JSON.stringify(prepared)) return old;
        const serialized = serializeOccupationsAttr(prepared);
        await setBlockAttrs(personDocId, { [OCCUPATIONS_ATTR]: serialized });
        sqlCoalescer.clearCache(personDocId);
        await flushBlockIndex();
        invalidateRoster();
        const verified = extractOccupationsFromIal(await queryBlockIal(personDocId));
        if (JSON.stringify(verified) !== JSON.stringify(prepared)) {
            throw new Error("职业／技能保存请求已接受，但回读尚未收敛到预期内容");
        }
        return verified;
    });
}

/**
 * 职业／技能词库懒加载器：
 * 词库外置为 `public/lvct-occupations.json`，仅在打开职业编辑器/联想时按需读取，不占主包；
 * 加载失败时抛出中文错误，由编辑器提示并允许重试（仍可自由自填）。
 */
import { fetchLocalMapAssetJson } from "../api/map-asset";
import { normalizeOccupationDictionary, type OccupationDictionary } from "../domain/occupations.ts";
import { resolveLvAssetBase } from "../libs/lv-asset-base.ts";

let cache: OccupationDictionary | null = null;
let inflight: Promise<OccupationDictionary> | null = null;

export function buildOccupationDictionaryCandidateUrls(): string[] {
    const candidates: string[] = [];
    try {
        const base = resolveLvAssetBase("siyuan-contacts");
        candidates.push(`${base}lvct-occupations.json`);
    } catch {}
    candidates.push("./plugins/siyuan-contacts/lvct-occupations.json");
    candidates.push("./lvct-occupations.json");
    return [...new Set(candidates)];
}

export function resetOccupationDictionaryLoaderForTest(): void {
    cache = null;
    inflight = null;
}

export async function loadOccupationDictionary(
    fetcher: (urls: readonly string[]) => Promise<unknown> = fetchLocalMapAssetJson,
): Promise<OccupationDictionary> {
    if (cache) return cache;
    if (inflight) return inflight;
    inflight = (async () => {
        const urls = buildOccupationDictionaryCandidateUrls();
        const parsed = await fetcher(urls);
        if (!parsed || typeof parsed !== "object" || (parsed as { version?: unknown }).version !== 1 || !Array.isArray((parsed as { items?: unknown }).items)) {
            throw new Error("职业／技能词库数据格式无效或版本不匹配");
        }
        const dictionary = normalizeOccupationDictionary(parsed);
        if (dictionary.items.length === 0) throw new Error("职业／技能词库为空或格式无效");
        cache = dictionary;
        return dictionary;
    })();
    try {
        return await inflight;
    } finally {
        inflight = null;
    }
}

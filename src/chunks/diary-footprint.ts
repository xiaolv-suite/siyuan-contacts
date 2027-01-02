import { aggregateTodayDiaryFootprint } from "../services/diary-footprint-service";
void aggregateTodayDiaryFootprint();
const module = { mount() { return { destroy() { /* non-UI footprint chunk */ } }; } };
const w = window as unknown as { __lvChunks?: Record<string, unknown> };
(w.__lvChunks ??= {})["siyuan-contacts:diary-footprint"] = module;

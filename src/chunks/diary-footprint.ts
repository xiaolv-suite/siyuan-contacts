import { aggregateTodayDiaryFootprint } from "../services/diary-footprint-service";
import { mountCalmGateBridge } from "../libs/calm-gate-bridge";
void aggregateTodayDiaryFootprint();
mountCalmGateBridge({ source: "siyuan-contacts", rootSelectors: [".contacts-app", ".contacts-root", ".lv-contacts", ".b3-dock"] });
const module = { mount() { return { destroy() { /* non-UI footprint chunk */ } }; } };
const w = window as unknown as { __lvChunks?: Record<string, unknown> };
(w.__lvChunks ??= {})["siyuan-contacts:diary-footprint"] = module;

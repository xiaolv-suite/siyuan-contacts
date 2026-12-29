/* 公历 ↔ 农历换算（1900–2100）。
   唯一事实源：src/libs/core/lv-lunar.ts（由根仓 packages/lv-kit/core/lv-lunar.ts 经 sync-kit 投射）。
   本文件仅保留人脉域内兼容导出，禁止在此重复维护农历表。 */

export {
    formatLunar,
    LUNAR_BASE_DATE,
    LUNAR_DAY_NAMES,
    LUNAR_MONTH_NAMES,
    lunarLeapMonth,
    lunarToSolar,
    lunarToSolarWithShortMonthFallback,
    solarToLunar,
    type LunarDate,
} from "../libs/core/lv-lunar.ts";

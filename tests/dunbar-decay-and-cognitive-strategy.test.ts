import { test } from "node:test";
import assert from "node:assert/strict";
import {
    inferDunbarTier,
    computeDunbarWarmthDecay,
    DUNBAR_CIRCLE_CONFIGS,
} from "../src/domain/cooling-radar.ts";

test("Station 7: Dunbar Circles Dynamic Decay Engine", async (t) => {
    await t.test("1. 邓巴圈层智能推断 (inferDunbarTier)", () => {
        // 家人关系直通 core_5
        assert.equal(inferDunbarTier({ relationshipLabel: "妻子", group: "家属" }), "core_5");
        assert.equal(inferDunbarTier({ group: "核心合伙人", totalInteractions: 10 }), "core_5");

        // 星标或好友归入 close_15
        assert.equal(inferDunbarTier({ isStarred: true, group: "大学同学" }), "close_15");
        assert.equal(inferDunbarTier({ group: "挚友", totalInteractions: 5 }), "close_15");

        // 同事归入 active_50
        assert.equal(inferDunbarTier({ group: "研发同事", totalInteractions: 4 }), "active_50");

        // 仅有 1 次接触归入 stable_150
        assert.equal(inferDunbarTier({ totalInteractions: 1 }), "stable_150");

        // 零互动且无特定组归入 loose_broad
        assert.equal(inferDunbarTier({ totalInteractions: 0 }), "loose_broad");
    });

    await t.test("2. 邓巴人际温度指数与动态衰减模型 (computeDunbarWarmthDecay)", () => {
        // 核心圈 (core_5，推荐节奏 14 天)
        // 刚联系 3 天：热络 (fresh)
        const resFresh = computeDunbarWarmthDecay(3, "core_5");
        assert.equal(resFresh.temperature, "fresh");
        assert.equal(resFresh.isOverdue, false);
        assert.equal(resFresh.overdueDays, 0);
        assert.ok(resFresh.warmthScore >= 80);

        // 刚联系 12 天：舒适正常 (comfortable)
        const resComfort = computeDunbarWarmthDecay(12, "core_5");
        assert.equal(resComfort.temperature, "comfortable");
        assert.equal(resComfort.isOverdue, false);

        // 逾期到 18 天：微凉 (cooling)
        const resCooling = computeDunbarWarmthDecay(18, "core_5");
        assert.equal(resCooling.temperature, "cooling");
        assert.equal(resCooling.isOverdue, true);
        assert.equal(resCooling.overdueDays, 4);

        // 逾期到 30 天：渐冻 (cold)
        const resCold = computeDunbarWarmthDecay(30, "core_5");
        assert.equal(resCold.temperature, "cold");
        assert.equal(resCold.isOverdue, true);
        assert.ok(resCold.actionAdvice.includes("深度电话交流或约见"));

        // 未知/从未联系安全防御
        const resUnknown = computeDunbarWarmthDecay(undefined, "core_5");
        assert.equal(resUnknown.temperature, "frozen");
        assert.equal(resUnknown.isOverdue, true);
        assert.equal(resUnknown.warmthScore, 10);
    });
});

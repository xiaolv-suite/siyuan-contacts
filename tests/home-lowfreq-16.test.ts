/**
 * 人脉-16（A 批）· 全仓 <12px 字号归零 + 弱提示文字对比度 ≥4.5:1。
 * - src 下所有 SCSS/Svelte/TS/JS 的 font-size 字面量（含内联样式与脚本注入样式）不得 <12px；
 *   唯一例外是共享 kit 副本 src/libs/lv-notice-kit.ts（由根仓 packages/lv-kit 统一同步，单仓不改）；
 * - --lvct-text-faint 的浅色/暗色取值在常用表面上的 WCAG 2.x 对比度均 ≥4.5:1。
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");
const SHARED_KIT_EXCEPTION = "libs/lv-notice-kit.ts";

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (/\.(scss|css|svelte|ts|js|mjs)$/.test(name)) out.push(full);
    }
    return out;
}

test("人脉-16：src 全仓 <12px font-size 字面量归零（仅共享 kit 副本除外）", () => {
    const re = /font-size\s*:\s*([0-9]*\.?[0-9]+)px/gi;
    const hits: string[] = [];
    const kitHits: string[] = [];
    for (const file of walk(SRC)) {
        const rel = path.relative(SRC, file).replace(/\\/g, "/");
        const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
        for (const match of text.matchAll(re)) {
            if (Number(match[1]) >= 12) continue;
            const line = text.slice(0, match.index).split("\n").length;
            if (rel === SHARED_KIT_EXCEPTION) {
                kitHits.push(`${rel}:${line} ${match[0]}`);
            } else {
                hits.push(`${rel}:${line} ${match[0]}`);
            }
        }
    }
    assert.deepEqual(hits, [], `仍有 <12px 字号：\n${hits.join("\n")}`);
    // 共享 kit 副本的残留必须如实记录（待根仓 packages/lv-kit 统一抬头后 sync-kit 同步到 8 仓）
    assert.ok(kitHits.length <= 7, `共享 kit 副本残留异常：${kitHits.length}`);
});

test("人脉-16：--lvct-text-faint 浅/暗取值在常用表面对比度 ≥4.5:1", () => {
    const tokens = readFileSync(path.join(SRC, "style/_tokens.scss"), "utf8");
    const light = /--lvct-color-ink-400:\s*(#[0-9A-Fa-f]{6})/.exec(tokens)?.[1];
    const dark = /--lvct-text-faint:\s*(#[0-9A-Fa-f]{6})/.exec(tokens)?.[1];
    assert.ok(light && dark, "应能定位浅色 ink-400 与暗色 text-faint");
    assert.match(tokens, /--lvct-text-faint:\s*var\(--lvct-color-ink-400\)/, "浅色 text-faint 仍指向 ink-400");

    const lum = (hex: string): number => {
        const channels = hex.slice(1).match(/../g)!.map((h) => parseInt(h, 16) / 255)
            .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const contrast = (a: string, b: string): number => {
        const la = lum(a);
        const lb = lum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    for (const bg of ["#FFFFFF", "#FAFBFD", "#F7F8FA", "#F1F3F7", "#E8EBF0"]) {
        assert.ok(contrast(light!, bg) >= 4.5, `浅色 text-faint ${light} 在 ${bg} 上仅 ${contrast(light!, bg).toFixed(2)}:1`);
    }
    for (const bg of ["#1C1F26", "#222630", "#252A35", "#2E3442"]) {
        assert.ok(contrast(dark!, bg) >= 4.5, `暗色 text-faint ${dark} 在 ${bg} 上仅 ${contrast(dark!, bg).toFixed(2)}:1`);
    }
    // 旧值记录：浅色 #A1A8B8（2.38:1）/ 暗色 #5B6273（2.6:1）不得回流
    assert.ok(!/--lvct-color-ink-400:\s*#A1A8B8/.test(tokens), "旧浅色弱文字 #A1A8B8 不得回流");
    assert.ok(!tokens.includes("--lvct-text-faint: #5B6273"), "旧暗色弱文字 #5B6273 不得回流");
});

import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

function stripComments(css: string): string {
    const out = css.split("");
    let i = 0;
    while (i < css.length) {
        if (css.startsWith("/*", i)) {
            const end = css.indexOf("*/", i + 2);
            const stop = end === -1 ? css.length : end + 2;
            for (let k = i; k < stop; k += 1) {
                if (out[k] !== "\n") out[k] = " ";
            }
            i = stop;
        } else {
            i += 1;
        }
    }
    return out.join("");
}

function collectNarrowSmallFonts(css: string, rel: string, hits: string[]): void {
    const clean = stripComments(css);
    const stack: string[] = [];
    let start = 0;
    let inString: string | null = null;

    const inspect = (decl: string, end: number) => {
        const match = /font-size\s*:\s*([0-9.]+)px/i.exec(decl);
        if (!match || Number(match[1]) >= 12) return;
        const atRules = stack.filter((header) => /^@(media|container)\b/i.test(header));
        if (atRules.length === 0) return;
        const offset = clean.lastIndexOf(match[0], end);
        const line = clean.slice(0, Math.max(0, offset)).split("\n").length;
        hits.push(`${rel}:${line} ${match[0]} in ${atRules.join(" / ")}`);
    };

    for (let i = 0; i < clean.length; i += 1) {
        const ch = clean[i];
        if (inString) {
            if (ch === "\\") {
                i += 1;
                continue;
            }
            if (ch === inString) inString = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inString = ch;
            continue;
        }
        if (ch === "{") {
            stack.push(clean.slice(start, i).replace(/\s+/g, " ").trim());
            start = i + 1;
        } else if (ch === ";" || ch === "}") {
            const decl = clean.slice(start, i).trim();
            if (decl && stack.length > 0) inspect(decl, i);
            if (ch === "}") stack.pop();
            start = i + 1;
        }
    }
}

function walkStyleFiles(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) {
            walkStyleFiles(full, out);
        } else if (name.endsWith(".scss") || name.endsWith(".css") || name.endsWith(".svelte")) {
            out.push(full);
        }
    }
    return out;
}

test("Q-02：窄屏媒体/容器查询内不得出现 <12px 字号（含 Svelte 样式块）", () => {
    const hits: string[] = [];
    for (const file of walkStyleFiles(path.join(ROOT, "src"))) {
        const rel = path.relative(ROOT, file).replace(/\\/g, "/");
        const text = read(rel);
        if (file.endsWith(".svelte")) {
            for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
                collectNarrowSmallFonts(match[1], rel, hits);
            }
        } else {
            collectNarrowSmallFonts(text, rel, hits);
        }
    }
    assert.deepEqual(hits, [], `窄屏查询内仍有 <12px 字号：\n${hits.join("\n")}`);
});

test("Q-02：人脉移动端触控目标 44px（组织成员勾选、全选本页、渠道主条目标签）", () => {
    const scss = readStyleSources();
    const mobile = scss.slice(scss.lastIndexOf("@media (max-width: 680px), (pointer: coarse)"));
    assert.ok(mobile.length > 0, "应存在移动端/粗指针样式块");

    assert.match(mobile, /\.lvct-org-manager__select-all\s*\{[\s\S]*?min-height:\s*44px;/);
    assert.match(
        mobile,
        /\.lvct-org-manager__member-checkbox-wrap\s*\{[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/,
    );
    assert.match(
        mobile,
        /\.lvct-channel-form__primary-toggle\s*\{[\s\S]*?min-height:\s*44px;/,
    );

    const org = read("src/components/org/OrgManagerDialog.svelte");
    assert.match(
        org,
        /<label class="lvct-org-manager__member-checkbox-wrap"[\s\S]*?type="checkbox"[\s\S]*?<\/label>/,
        "成员勾选包裹层应为 label，点击 44px 区域即可切换并阻止冒泡",
    );

    const person = read("src/components/people/PersonDetail.svelte");
    assert.match(person, /class="fn__flex lvct-channel-form__primary-toggle"/);
    assert.doesNotMatch(person, /font-size:\s*11\.5px/);
    assert.match(scss, /\.lvct-channel-form__primary-toggle\s*\{[\s\S]*?font-size:\s*12px;/);
});

test("Q-02：粗指针/窄屏媒体块内 notice 与离线地图控件 ≥44px，桌面基础尺寸不变", () => {
    const scss = readStyleSources();

    // 窄屏/粗指针：输入提示操作与关闭按钮热区 ≥44×44
    assert.match(
        scss,
        /@media \(max-width: 640px\), \(pointer: coarse\) \{\s*\.lvct-notice \{[\s\S]*?\.lvct-notice__action \{\s*min-height: 44px;[\s\S]*?\.lvct-notice__dismiss-btn \{\s*min-width: 44px;\s*min-height: 44px;/,
    );

    // 窄屏/粗指针：离线地图视角胶囊视觉收 32px，借透明 ::after 保留 44px 热区；分组下拉仍 ≥44px
    assert.match(
        scss,
        /@media \(max-width: 640px\), \(pointer: coarse\) \{\s*\.lvct-offline-map__pill \{\s*position: relative;\s*height: 32px;\s*min-height: 32px;\s*\}\s*\.lvct-offline-map__pill::after \{[\s\S]*?height: 44px;/,
    );
    assert.match(
        scss,
        /\.lvct-offline-map__filters > \.b3-select\.lvct-offline-map__group-select \{\s*height: 44px;\s*min-height: 44px;\s*max-height: 44px;\s*line-height: 42px;/,
    );

    // 反向断言：桌面基础块保持原视觉尺寸
    const noticeActionBase = scss.match(/\n\.lvct-notice__action \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.match(noticeActionBase, /padding: 2px 10px;/, "桌面提示操作保持原内边距");
    assert.doesNotMatch(noticeActionBase, /min-height:\s*44px/, "桌面提示操作不强制 44px");

    const noticeDismissBase = scss.match(/\n\.lvct-notice__dismiss-btn \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.match(noticeDismissBase, /padding: 2px;/, "桌面提示关闭按钮保持原尺寸");
    assert.doesNotMatch(noticeDismissBase, /min-(?:width|height):\s*44px/, "桌面关闭按钮不强制 44px");

    const offlinePillBase = scss.match(/\n\.lvct-offline-map__pill \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.match(offlinePillBase, /height: 28px;/, "桌面地图胶囊保持 28px 高度");
    assert.match(offlinePillBase, /min-height: 28px;/, "桌面地图胶囊保持 28px 最小高度");
    assert.doesNotMatch(offlinePillBase, /44px/, "桌面地图胶囊不膨胀到 44px");

    const offlineGroupBase =
        scss.match(/\n\.lvct-offline-map__filters > \.b3-select\.lvct-offline-map__group-select \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.match(offlineGroupBase, /height: 28px;/, "桌面分组下拉保持 28px 高度");
    assert.match(offlineGroupBase, /min-height: 28px;/);
    assert.match(offlineGroupBase, /max-height: 28px;/);
    assert.doesNotMatch(offlineGroupBase, /44px/, "桌面分组下拉不膨胀到 44px");
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("topic#75 第二批：人脉手机快捷开始 70/64→56、快捷卡 54→48、页标题 18、底栏 44，地址 44 不回退", () => {
    const scss = read("src/index.scss");

    // 快捷开始：桌面基础与窄屏覆盖都收敛到 56，双行内容仍完整。
    assert.match(scss, /\.lvct-dash__quickstart-item \{[\s\S]*?min-height: 56px;/);
    assert.doesNotMatch(scss, /\.lvct-dash__quickstart-item \{[\s\S]{0,100}?min-height: 70px;/);
    assert.match(scss, /\.lvct-dash__quickstart-item \{\s*min-height: 56px;/);
    assert.doesNotMatch(scss, /\.lvct-dash__quickstart-item \{\s*min-height: 64px;/);

    // 手机快捷卡 48px。
    assert.match(scss, /\.lvct-dash__mobile-quick-card \{[\s\S]*?min-height: 48px;/);

    // 页标题在手机头部规则降到 18px；底栏导航 44px。
    assert.match(scss, /\.lvct-workbench__header \{[\s\S]*?h1 \{[\s\S]*?font-size: 18px;/);
    assert.match(scss, /\.lvct-workbench__nav-item \{[\s\S]*?min-height: 44px;/);
    assert.doesNotMatch(scss, /\.lvct-workbench__nav-item \{[^}]*min-height: 46px !important/);

    // 上一轮地址修复不得回退：行内高德 44px 胶囊 + 长地址换行。
    assert.match(scss, /\.lvct-detail__address-amap--inline \{[\s\S]*?min-height: 44px;/);
    assert.match(scss, /\.lvct-detail__address-value \{[\s\S]*?overflow-wrap: anywhere;/);
});

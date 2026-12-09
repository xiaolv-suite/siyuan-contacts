import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("../src/components/people/PersonDetail.svelte", import.meta.url)), "utf8");

test("人物详情单位去重：概览只保留顶部身份一行，分组摘要只显示单位数量", () => {
    assert.doesNotMatch(src, /<dt>当前单位<\/dt>/, "概览不再重复「当前单位」行");
    assert.match(src, /\{#if birthday \|\| currentOrigin\?\.metAt \|\| currentIntroducer\}/, "基本档案区块不再由单位触发");
    assert.match(src, /const unitCount = \$derived\(/, "单位数量派生");
    assert.match(src, /\$\{unitCount\} 个单位/, "分组摘要显示单位数量而不是单位名称串");
    assert.doesNotMatch(src, /\[activeOrgDisplay, cityDisplay/, "分组摘要不再铺开 activeOrgDisplay");
    assert.match(src, /heroIdentityLine/, "概览顶部仍保留一行身份（单位 · 城市）");
    assert.match(src, /单位与组织归属/, "完整档案的单位区保留为唯一完整列表");
});

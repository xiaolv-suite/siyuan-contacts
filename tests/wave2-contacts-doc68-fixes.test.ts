import { compileStyleSources, readStyleSources } from "./style-sources.ts";
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("doc#68 小驴人脉 (1): OfflineContactsMap 点击联系人姓名无论是否跨城均稳定打开详情", () => {
    const mapSrc = read("src/components/people/OfflineContactsMap.svelte");
    const btnStart = mapSrc.indexOf('class="lvct-offline-map__person-name"');
    assert.ok(btnStart > 0);
    const btnBlock = mapSrc.slice(btnStart, btnStart + 900);
    assert.match(btnBlock, /if\s*\(onOpenDetail\)\s*\{\s*onOpenDetail\(entry\.person\);/);
    assert.match(btnBlock, /title=\{tr\("offlineMapViewDetailTitle", "查看 \{name\} 详情", \{ name: entry\.person\.name \}\)\}/);
});

test("doc#68 小驴人脉 (2): PeopleView 支持 Ctrl/Cmd+F 与 / 聚焦搜索、↑/↓ 选人、Enter 打开详情", () => {
    const pvSrc = read("src/components/people/PeopleView.svelte");
    const fnStart = pvSrc.indexOf("function handleGlobalKeydown");
    const fnEnd = pvSrc.indexOf("function mobileSheetModalHost", fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const fnBody = pvSrc.slice(fnStart, fnEnd);

    assert.match(fnBody, /\(event\.ctrlKey \|\| event\.metaKey\)[\s\S]*?event\.key\.toLowerCase\(\)\s*===\s*"f"/);
    assert.match(fnBody, /event\.key\s*===\s*"\/"/);
    assert.match(fnBody, /event\.key\s*===\s*"ArrowDown"\s*\|\|\s*event\.key\s*===\s*"ArrowUp"/);
    assert.match(fnBody, /keyboardSelectedId\s*=\s*target\.itemId/);
    assert.match(fnBody, /event\.key\s*===\s*"Enter"[\s\S]*?onOpenDetail\(target\)/);
    assert.match(pvSrc, /active=\{activePersonId === person\.itemId \|\| keyboardSelectedId === person\.itemId\}/);
});

test("doc#68 小驴人脉 (3) & P0 竖排文字挤压守卫: 中英文 README 设置键对齐真实偏好 + 列表行不挤压正文", () => {
    for (const file of ["README.md", "README.en-US.md"]) {
        const readme = read(file);
        assert.doesNotMatch(readme, /settings\.storagePath|settings\.cadenceCore|settings\.defaultViewMode/);
        assert.match(readme, /`notebookId`/);
        assert.match(readme, /`defaultView`/);
        assert.match(readme, /`peopleSort`/);
        assert.match(readme, /`peopleView`/);
        assert.match(readme, /`pinStarredFirst`/);
        assert.match(readme, /`autoSortPopulatedSections`/);
        assert.match(readme, /`privacyShieldEnabled`/);
        assert.match(readme, /Ctrl \+ F/);
        assert.match(readme, /`↑` \/ `↓`/);
        assert.match(readme, /`Enter`/);
    }

    const scss = readStyleSources();
    assert.match(scss, /\.lvct-exchanges-hub\s*\{[\s\S]*?&__row\s*\{\s*flex-wrap:\s*wrap;/);
    assert.match(scss, /\.lvct-exchanges-hub\s*\{[\s\S]*?&__row-main\s*\{\s*flex:\s*1 1 180px;/);
    assert.match(scss, /\.lvct-offline-map__person-name\s*\{[\s\S]*?min-width:\s*0;\s*flex:\s*1 1 auto;/);
});

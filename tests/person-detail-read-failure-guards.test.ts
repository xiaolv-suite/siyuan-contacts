import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const detail = readFileSync(fileURLToPath(new URL("../src/components/people/PersonDetail.svelte", import.meta.url)), "utf8");

test("通讯条目读取失败：禁止增删改并保留原列表，提供重试", () => {
    assert.match(detail, /let channelsReadFailed = \$state\(false\)/);
    assert.match(detail, /channelsReadFailed = true;[\s\S]{0,160}?channelsError = `通讯条目读取失败，已禁止修改以避免覆盖已有条目/);
    assert.doesNotMatch(detail, /channels\.length === 0[\s\S]{0,80}?alignChannelsWithContact\(current, \[\]\)/, "读取失败不得回退为空列表参与覆盖写");
    for (const fn of ["openAddChannel", "startEditChannel", "handleSaveNewChannel", "handleSaveEditedChannel", "handleRemoveChannel"]) {
        const start = detail.indexOf(`function ${fn}`);
        assert.ok(start > 0, `${fn} 应存在`);
        const body = detail.slice(start, start + 700);
        assert.match(body, /channelsReadFailed/, `${fn} 必须在读取失败时拒绝修改`);
    }
    assert.match(detail, /disabled=\{channelsReadFailed\}/, "读取失败时禁用添加/编辑/删除");
    assert.match(detail, /onclick=\{\(\) => void loadChannels\(\)\}>\{text\("retryRead", "重试读取"\)\}/, "通讯条目提供重试入口");
});

test("常住地/籍贯读取失败：禁止编辑并保留降级显示，提供重试", () => {
    assert.match(detail, /let locationsReadFailed = \$state\(false\)/);
    assert.match(detail, /locationsReadFailed = true;[\s\S]{0,160}?locationError = `常住地\/籍贯读取失败，已禁止修改以避免覆盖/);
    const editStart = detail.indexOf("function startEditLocations");
    assert.ok(editStart > 0);
    assert.match(detail.slice(editStart, editStart + 400), /locationsReadFailed/);
    const saveStart = detail.indexOf("async function handleSaveLocations");
    assert.ok(saveStart > 0);
    assert.match(detail.slice(saveStart, saveStart + 400), /locationsReadFailed/);
    assert.match(detail, /onclick=\{\(\) => void loadLocations\(\)\}>\{text\("retryRead", "重试读取"\)\}/, "常住地提供重试入口");
});

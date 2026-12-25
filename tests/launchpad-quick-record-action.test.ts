import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pickDefaultQuickRecordPerson } from "../src/domain/quick-record-default.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("D4 默认联系人：今日待联络优先 → 最近互动 → 名册首位，均须在名册内", () => {
    const roster = [
        { docId: "doc-a", name: "甲" },
        { docId: "doc-b", name: "乙" },
        { docId: "doc-c", name: "丙" },
    ];
    assert.equal(pickDefaultQuickRecordPerson(roster, ["missing", "doc-b"], { "doc-c": { occurredAt: 999 } })?.docId, "doc-b");
    assert.equal(pickDefaultQuickRecordPerson(roster, ["missing"], {
        "doc-a": { occurredAt: 100 },
        "doc-c": { occurredAt: 300 },
        "doc-b": { occurredAt: 300 },
    })?.docId, "doc-c");
    assert.equal(pickDefaultQuickRecordPerson(roster, [], { "missing": { occurredAt: 999 } })?.docId, "doc-a");
    assert.equal(pickDefaultQuickRecordPerson(roster, [], { "doc-c": { occurredAt: Number.NaN } })?.docId, "doc-a");
    assert.equal(pickDefaultQuickRecordPerson([], ["doc-a"], {}), undefined);
});

test("D4 罗盘快捷栏：注册稳定 action openQuickRecordDialog 并可直达快速记录", () => {
    const ui = read("src/panels/ui-coordinator.ts");
    assert.match(ui, /actions:\s*\[[^\]]*"快速记录一次人际互动"[^\]]*"openQuickRecordDialog"/);
    assert.match(ui, /case "快速记录一次人际互动":\s*\n\s*case "openQuickRecordDialog":\s*\n\s*this\.openLaunchpadQuickRecord\(\);/);
    assert.match(ui, /openLaunchpadQuickRecord[\s\S]*?pickDefaultQuickRecordPerson\(roster, preferredDocIds, recentInteractions\)[\s\S]*?this\.openQuickRecordDialog\(\{ currentPerson: defaultPerson, people: roster \}\);/);
    assert.doesNotMatch(ui, /case "快速记录一次人际互动":\s*\n\s*this\.openWorkbench\("home"\);/);
    assert.match(ui, /props:\s*\{\s*\n\s*plugin: this,\s*\n\s*person: options\.currentPerson,\s*\n\s*people: options\.people,/);
});

test("D4 快速记录弹层：罗盘直达时提供联系人选择器且默认选中传入联系人（统一 Composer）", () => {
    const quick = read("src/components/people/QuickRecordDialog.svelte");
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(quick, /import QuickRecordComposer/);
    assert.match(quick, /showPersonPicker=\{Boolean\(people && people\.length > 0\)\}/);
    assert.match(composer, /import PersonPicker from "\.\/PersonPicker\.svelte"/);
    assert.match(composer, /people\?: readonly ContactSummary\[\]/);
    assert.match(composer, /let selectedPerson = \$state<ContactSummary \| null>\(person \?\? null\)/);
    assert.match(composer, /\{#if canSwitchPerson\}[\s\S]*?<PersonPicker/);
    assert.match(composer, /disabled=\{busy \|\| interactionRecorded\}/);
});

/**
 * topic#203（contacts 44px 调优）：移动端过度膨胀的次级胶囊/标签/徽标视觉收至 28–34px，
 * 同时以透明 ::after 保留 44px 触控热区；主操作按钮/下拉/输入仍保持 ≥44px。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("topic#203 contacts 44px：主入口样式仍保留 44px 触控与桌面基础尺寸", () => {
    const css = read("src/index.scss");
    assert.match(css, /\.b3-button \{ min-width: 44px; min-height: 44px; \}/, "移动端主按钮保持 44px");
    assert.match(css, /\.lvct-workbench \.lvct-dash \.lvct-dash__actions \.lvct-dash__action-row > \.lvct-dash__row-main \{[\s\S]*?min-height: 44px !important;/, "行动行主入口保持 44px");
    assert.match(read("src/components/graph/RelationGraph.svelte"), /\.lvct-edge-dialog__foot > \.b3-button \{ min-height: 44px; \}/, "关系边弹窗主按钮保持 44px");
    const map = read("src/chunks/offline-map.scss");
    assert.match(map, /\.lvct-offline-map__filters > \.b3-select\.lvct-offline-map__group-select \{[\s\S]*?height: 44px;[\s\S]*?min-height: 44px;/, "地图分组下拉保持 44px");
    assert.match(map, /\.lvct-offline-map__person-actions :is\(\.b3-button, button\)[\s\S]*?min-height: 44px;/, "地图人物操作按钮保持 44px");
    assert.match(read("src/components/people/QuickRecordComposer.svelte"), /\.lvct-quick-composer \.b3-button \{\s*min-height: 44px;/, "快捷记录主按钮保持 44px");
});

test("topic#203 contacts 44px：详情/首页/快捷记录次级胶囊与标签收视觉 + 44px 透明热区", () => {
    const css = read("src/index.scss");
    // 移动端 .lvct-dialog-root 下通用 .b3-chip：32px 视觉 + 44px ::after
    assert.match(css, /\.b3-chip \{ position: relative; min-height: 32px !important; font-size: 12px !important; \}/, "移动端通用 b3-chip 视觉收 32px");
    assert.match(css, /\.b3-chip::after \{[\s\S]*?height: 44px;/, "移动端通用 b3-chip 保留 44px 热区");
    // 详情标签与删除徽标
    assert.match(css, /\.lvct-detail__tag-chip \{ min-height: 30px !important;/, "详情标签视觉收 30px");
    assert.match(css, /\.lvct-detail__tag-remove \{[\s\S]*?min-width: 28px !important;[\s\S]*?min-height: 28px !important;/, "标签删除按钮视觉收 28px");
    assert.match(css, /\.lvct-detail__tag-remove::after \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;/, "标签删除按钮保留 44×44 热区");
    // 详情 mini pill / mobile quick pill / anchor pill
    assert.match(css, /\.lvct-detail__mini-pill \{[\s\S]*?min-height: 32px !important;/, "详情 mini pill 视觉收 32px");
    assert.match(css, /\.lvct-detail__mini-pill::after \{[\s\S]*?height: 44px;/, "详情 mini pill 保留 44px 热区");
    assert.match(css, /\.lvct-detail__mobile-quick-pill \{ position: relative; min-height: 32px !important;/, "详情移动快捷 pill 视觉收 32px");
    assert.match(css, /\.lvct-detail__mobile-quick-pill::after \{[\s\S]*?height: 44px;/, "详情移动快捷 pill 保留 44px 热区");
    assert.match(css, /\.lvct-detail__anchor-pill \{ position: relative; flex: 0 0 auto; min-height: 32px;/, "详情节锚点 pill 视觉收 32px");
    assert.match(css, /\.lvct-detail__anchor-pill::after \{[\s\S]*?height: 44px;/, "详情锚点 pill 保留 44px 热区");
    // 首页城市胶囊 + 排队胶囊
    assert.match(css, /\.lvct-dash__city-chip \{ position: relative; min-height: 32px; padding: 0 11px; \}/, "首页城市胶囊视觉收 32px");
    assert.match(css, /\.lvct-dash__city-chip::after \{[\s\S]*?height: 44px;/, "首页城市胶囊保留 44px 热区");
    assert.match(css, /\.lvct-dash \.lvct-dash__actions \.lvct-dash__queue-pills \.b3-chip \{ position: relative; min-height: 34px !important; height: 34px;/, "首页队列胶囊视觉收 34px");
    // 快捷记录日期/芯片行
    assert.match(css, /\.lvct-quick-composer__chips > \.b3-chip,\s*\n\s*\.lvct-quick-composer__date-row > \.b3-chip \{[\s\S]*?min-width: 44px;[\s\S]*?min-height: 32px;/, "快捷记录芯片视觉收 32px（宽度保 44px）");
    assert.match(css, /\.lvct-quick-composer__chips > \.b3-chip::after,\s*\n\s*\.lvct-quick-composer__date-row > \.b3-chip::after \{[\s\S]*?height: 44px;/, "快捷记录芯片保留 44px 热区");
    // QuickRecordComposer 组件自身
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /\.lvct-quick-composer \.b3-chip \{\s*position: relative;[\s\S]*?min-height: 32px;/, "快捷记录组件芯片视觉收 32px");
    assert.match(composer, /\.lvct-quick-composer \.b3-chip::after \{[\s\S]*?height: 44px;/, "快捷记录组件芯片保留 44px 热区");
});

test("topic#203 contacts 44px：离线地图/关系图谱/组织多选次级胶囊与删除徽标收视觉 + 44px 热区", () => {
    const map = read("src/chunks/offline-map.scss");
    assert.match(map, /@media \(max-width: 640px\), \(pointer: coarse\) \{\s*\.lvct-offline-map__pill \{\s*position: relative;\s*height: 32px;\s*min-height: 32px;\s*\}\s*\.lvct-offline-map__pill::after \{[\s\S]*?height: 44px;/, "离线地图视角胶囊视觉 32px + 44px 热区");
    assert.match(map, /\.lvct-offline-map__privacy-btn,\s*\n\s*\.lvct-offline-map__layer-chip \{[\s\S]*?position: relative;[\s\S]*?min-height: 30px;[\s\S]*?::after \{[\s\S]*?height: 44px;/, "地图隐私/图层胶囊视觉 30px + 44px 热区");
    assert.match(map, /\.lvct-offline-map__perspectives \.lvct-offline-map__pill \{\s*position: relative;[\s\S]*?height: 32px;[\s\S]*?min-height: 32px;/, "窄容器/移动类视角胶囊视觉 32px");
    assert.match(map, /\.lvct-offline-map__perspectives \.lvct-offline-map__pill-text \{[\s\S]*?overflow: hidden;[\s\S]*?text-overflow: ellipsis;/, "视角胶囊文本溢出省略改由内层 span 承担，避免裁掉 44px 透明热区");
    assert.match(read("src/components/people/OfflineContactsMap.svelte"), /<span class="lvct-offline-map__pill-text">\{p\.label\}<\/span>/, "视角按钮文本包 span 以保留省略并把热区留给按钮伪元素");

    const graph = read("src/components/graph/RelationGraph.svelte");
    assert.match(graph, /\.lvct-graph-pathbar__chip, \.lvct-graph-pathbar__hop, \.lvct-edge-dialog__seg-btn \{\s*position: relative;\s*min-height: 32px;\s*\}/, "图谱寻路胶囊/分段按钮视觉收 32px");
    assert.match(graph, /\.lvct-graph-pathbar__chip::after, \.lvct-graph-pathbar__hop::after, \.lvct-edge-dialog__seg-btn::after \{[\s\S]*?height: 44px;/, "图谱寻路胶囊/分段按钮保留 44px 热区");

    const org = read("src/components/org/OrgMultiSelect.svelte");
    assert.match(org, /\.lvct-org-multi__chip button \{ position: relative; width: 28px; height: 28px; \}/, "组织多选删除徽标视觉收 28px");
    assert.match(org, /\.lvct-org-multi__chip button::after \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;/, "组织多选删除徽标保留 44×44 热区");

    const recovery = read("src/components/org/OrgOperationRecovery.svelte");
    assert.match(recovery, /\.lvct-org-recovery__pill-btn \{[\s\S]*?position: relative;[\s\S]*?min-height: 32px;/, "组织恢复胶囊按钮视觉收 32px");
    assert.match(recovery, /\.lvct-org-recovery__pill-btn::after \{[\s\S]*?height: 44px;/, "组织恢复胶囊按钮保留 44px 热区");
});

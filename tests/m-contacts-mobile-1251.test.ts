/* M-Contacts (v2026.12.51) mobile contracts: person detail hero actions, quick composer rows,
   safe-area bottom clearance and touch-first autofocus guards. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("M-Contacts: mobile hero nav gets its own compact row and 4 actions share 4 columns", () => {
    const scss = read("src/index.scss");
    const block = scss.slice(scss.indexOf("topic#151 移动端空间与密度 v1（人脉"));
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions \{[\s\S]*?grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);/);
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.lvct-detail__header-nav \{[\s\S]*?grid-column:\s*1 \/ -1;[\s\S]*?display:\s*flex;[\s\S]*?align-items:\s*center;/);
    assert.match(block, /\.lvct-detail__header-nav > \.lvct-detail__nav-btn \{[\s\S]*?min-width:\s*44px !important;[\s\S]*?height:\s*36px;/);
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.lvct-detail__more-tools > \.lvct-detail__more-trigger \{[\s\S]*?width:\s*100%;[\s\S]*?justify-content:\s*center;/);
});

test("M-Contacts: composer chips/date rows are single-line horizontal scroll and direction is row", () => {
    const scss = read("src/index.scss");
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /class="lvct-form__item lvct-quick-composer__direction-row"[^>]*style="[^"]*flex-direction: row;/);
    assert.match(scss, /\.lvct-quick-composer__chips,\s*\n\s*\.lvct-quick-composer__date-row \{[\s\S]*?flex-wrap:\s*nowrap !important;[\s\S]*?overflow-x:\s*auto;[\s\S]*?scrollbar-width:\s*none;/);
    assert.match(scss, /\.lvct-quick-composer__chips::-webkit-scrollbar,\s*\n\s*\.lvct-quick-composer__date-row::-webkit-scrollbar \{ display: none; \}/);
    assert.match(scss, /\.lvct-quick-composer__chips > \.b3-chip,\s*\n\s*\.lvct-quick-composer__date-row > \.b3-chip \{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;/);
    assert.match(scss, /\.lvct-quick-composer__date-row > span \{ display: none !important; \}/);
    assert.match(scss, /\.lvct-quick-composer__direction-row \{[\s\S]*?flex-direction:\s*row !important;/);
});

test("M-Contacts: user-facing object detail surfaces reserve safe-area bottom padding", () => {
    const scss = read("src/index.scss");
    const block = scss.slice(scss.indexOf("topic#151 移动端空间与密度 v1（人脉"));
    assert.match(block, /\.lvct-detail__overview-main \{[\s\S]*?padding-bottom:\s*max\(16px, env\(safe-area-inset-bottom, 0px\)\);/);
    assert.match(block, /\.lvct-detail__tab-panel \{[\s\S]*?padding-bottom:\s*max\(16px, env\(safe-area-inset-bottom, 0px\)\);/);
});

test("M-Contacts: touch/narrow dialogs and search fragments do not autofocus text fields", () => {
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /function prefersTouchNoAutoFocus\(\): boolean/);
    assert.match(composer, /if \(mode === "full" && !prefersTouchNoAutoFocus\(\)\) inputEl\?\.focus\(\);/);
    const edit = read("src/components/people/PersonEditDialog.svelte");
    assert.match(edit, /function prefersTouchNoAutoFocus\(\): boolean/);
    assert.match(edit, /onMount\(\(\) => \{[\s\S]{0,180}if \(!prefersTouchNoAutoFocus\(\)\)[\s\S]{0,100}phoneInput\?\.focus\(\{ preventScroll: true \}\)/);
    const search = read("src/components/dashboard/MobileGlobalSearchModal.svelte");
    assert.match(search, /const touchOrNarrow = typeof window !== "undefined"[\s\S]{0,180}if \(!touchOrNarrow\) inputEl\?\.focus\(\);/);
    const selection = read("src/components/capture/SelectionToInteractionModal.svelte");
    assert.match(selection, /const touchOrNarrow = isMobile[\s\S]{0,220}if \(!touchOrNarrow\) \{[\s\S]{0,260}searchInput\?\.focus\(\)/);
    const lvDialog = read("src/components/LvctDialog.svelte");
    assert.match(lvDialog, /if \(touchOrNarrow && inputLike\(target\)\) \{[\s\S]{0,220}focusables\(\)\.find\(\(item\) => !inputLike\(item\)\)/);
    const confirm = read("src/libs/confirm-dialog.ts");
    assert.match(confirm, /const touchOrNarrow = typeof window !== "undefined"[\s\S]{0,160}if \(!touchOrNarrow\) \{[\s\S]{0,120}inputEl\?\.focus\(\);/);
});

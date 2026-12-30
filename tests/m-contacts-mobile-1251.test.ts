/* M-Contacts (v2026.12.51) mobile contracts: person detail hero actions, quick composer rows,
   safe-area bottom clearance and touch-first autofocus guards. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const mobileBlock = () => {
    const scss = read("src/index.scss");
    return scss.slice(scss.indexOf("topic#151 移动端空间与密度 v1（人脉"));
};

test("M-Contacts: mobile hero nav gets its own row and content-sized actions wrap safely", () => {
    const block = mobileBlock();
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(block, /\.lvct-detail__hero \{\s*padding: 10px 12px 8px !important;\s*gap: 10px;\s*align-items: flex-start;\s*\}/, "hero vertical gap must clear the tag-add/nav hit areas (10px)");
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions \{\s*display:\s*flex;\s*flex-wrap:\s*wrap;[\s\S]*?gap:\s*6px;/, "hero actions must use content-sized flex wrap instead of equal columns");
    assert.doesNotMatch(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions \{[^}]*grid-template-columns:\s*repeat\(4,/, "equal 4-column grid must stay removed");
    assert.doesNotMatch(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.lvct-detail__header-nav \{[^}]*grid-column:/, "dead grid placement must stay removed from hero nav");
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.lvct-detail__header-nav \{\s*flex:\s*1 0 100%;[\s\S]*?display:\s*flex;[\s\S]*?align-items:\s*center;/, "hero nav must occupy its own compact flex row");
    assert.match(block, /\.lvct-detail__header-nav > \.lvct-detail__nav-btn \{[\s\S]*?min-width:\s*44px !important;[\s\S]*?height:\s*36px;/, "nav button keeps compact 36px visual with 44px minimum width");
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.b3-button,\s*\n\s*\.lvct-detail \.lvct-detail__header-actions\.lvct-detail__hero-actions \.lvct-detail__more-trigger \{\s*position:\s*relative;\s*flex:\s*1 1 auto;\s*min-width:\s*44px;\s*max-width:\s*100%;[\s\S]*?white-space:\s*nowrap;/, "action buttons must size to content, keep 44px touch width and never exceed the row");
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.b3-button > span,\s*\n\s*\.lvct-detail \.lvct-detail__header-actions\.lvct-detail__hero-actions \.lvct-detail__more-trigger > span \{\s*min-width:\s*0;\s*overflow:\s*hidden;\s*text-overflow:\s*ellipsis;\s*white-space:\s*nowrap;/, "long action labels must ellipsize safely instead of covering neighbours");
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.lvct-detail__more-tools \{\s*display:\s*flex;\s*flex:\s*1 1 auto;\s*min-width:\s*44px;[\s\S]*?max-width:\s*100%;/, "more-tools wraps the trigger without forcing a full-width row");
    assert.match(block, /\.lvct-detail__header-actions\.lvct-detail__hero-actions > \.lvct-detail__more-tools > \.lvct-detail__more-trigger \{[\s\S]*?width:\s*100%;[\s\S]*?justify-content:\s*center;/, "more trigger still fills its flexible box");
    assert.match(detail, /<Plus[^>]*\/>\s*<span>\{text\("dashQuickRecord", "记一笔"\)\}<\/span>/, "quick record label must be wrappable/ellipsizable inside a span");
    assert.match(detail, /<span>\{text\("detailEdit", ""\)\}<\/span>/, "edit label must be wrappable/ellipsizable inside a span");
    assert.match(detail, /<Sparkles[^>]*\/>\s*<span>\{text\("detailPreMeeting", ""\)\}<\/span>/, "icebreaker label must be wrappable/ellipsizable inside a span");
});

test("M-Contacts: composer chips/date rows are single-line horizontal scroll and direction is row", () => {
    const scss = read("src/index.scss");
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /class="lvct-form__item lvct-quick-composer__direction-row"[^>]*style="[^"]*flex-direction: row;/);
    assert.match(scss, /\.lvct-quick-composer__chips,\s*\n\s*\.lvct-quick-composer__date-row \{[\s\S]*?flex-wrap:\s*nowrap !important;[\s\S]*?overflow-x:\s*auto;[\s\S]*?scrollbar-width:\s*none;/);
    assert.match(scss, /\.lvct-quick-composer__chips::-webkit-scrollbar,\s*\n\s*\.lvct-quick-composer__date-row::-webkit-scrollbar \{ display: none; \}/);
    assert.match(scss, /\.lvct-quick-composer__chips > \.b3-chip,\s*\n\s*\.lvct-quick-composer__date-row > \.b3-chip \{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*32px;/);
    assert.match(scss, /\.lvct-quick-composer__chips > \.b3-chip::after,\s*\n\s*\.lvct-quick-composer__date-row > \.b3-chip::after \{[\s\S]*?height:\s*44px;/);
    assert.match(scss, /\.lvct-quick-composer__date-row > span \{ display: none !important; \}/);
    assert.match(scss, /\.lvct-quick-composer__date-row > input\[type="date"\] \{\s*flex:\s*1 0 128px;/, "date input must keep its 128px basis and scroll instead of squishing at 300px");
    assert.doesNotMatch(scss, /\.lvct-quick-composer__date-row > input\[type="date"\] \{\s*flex:\s*1 1 128px;/, "date input must not shrink below 128px");
    assert.match(scss, /\.lvct-quick-composer__direction-row \{[\s\S]*?flex-direction:\s*row !important;/);
});

test("M-Contacts: detail shell owns safe-area padding once and mobile surfaces keep simple 16px breathing", () => {
    const scss = read("src/index.scss");
    const block = mobileBlock();
    assert.match(scss, /\.lvct-dialog-panel--detail > \.lvct-dialog-panel__body \{\s*padding:\s*0 0 env\(safe-area-inset-bottom, 0px\);\s*\}/, "detail dialog body must remain the single safe-area owner");
    assert.match(block, /\.lvct-detail__overview-main \{\s*padding:\s*10px 12px;\s*padding-bottom:\s*16px;\s*gap:\s*10px;\s*\}/, "overview main keeps only 16px bottom breathing");
    assert.match(block, /\.lvct-detail__tab-panel \{\s*padding-bottom:\s*16px;\s*\}/, "tab panel keeps only 16px bottom breathing");
    assert.doesNotMatch(block, /\.lvct-detail__(?:overview-main|tab-panel) \{[^}]*safe-area-inset-bottom/, "mobile detail surfaces must not double-count safe-area inset");
    assert.doesNotMatch(block, /\.lvct-detail__overview-main \{[^}]*14px;/, "covered 14px padding declaration must stay removed");
});

test("M-Contacts: mobile dialog hides host resize handles and more-tools hit areas stay separated", () => {
    const scss = read("src/index.scss");
    const block = mobileBlock();
    assert.match(
        scss,
        /\.b3-dialog__container\.lvct-mobile-dialog \{[\s\S]{0,700}overflow-x:\s*hidden !important;[\s\S]{0,200}> \[class\^="resize__"\] \{\s*display:\s*none !important;/,
        "full-screen mobile dialog must clip host resize handles that extend 4px past 100vw",
    );
    assert.match(
        block,
        /\.lvct-dash__actions \.lvct-dash__actions-tools \{[\s\S]{0,260}flex-wrap:\s*wrap !important;/,
        "mobile action tools must wrap instead of overflowing horizontally",
    );
    assert.match(
        block,
        /\.lvct-dash \.lvct-dash__more-tools-panel \{\s*gap:\s*10px;[\s\S]{0,180}max-height:\s*min\(65dvh,\s*420px\);\s*\}/,
        "more-tools panel rows must keep 10px gap so 44px hit targets (34px visual + 5px each side) do not overlap, with room to fit full rows",
    );
    assert.match(
        scss,
        /\.lvct-dash__more-tools:not\(\[open\]\) > \.lvct-dash__more-tools-panel \{\s*display:\s*none !important;\s*\}/,
        "closed more-tools panel must not be laid out/hit-testable while details is closed",
    );
});

test("M-Contacts: active search autofocus is restored while passive dialogs stay guarded", () => {
    const search = read("src/components/dashboard/MobileGlobalSearchModal.svelte");
    const dashboard = read("src/components/dashboard/DashboardView.svelte");
    const lvDialog = read("src/components/LvctDialog.svelte");
    assert.match(search, /onMount\(async \(\) => \{\s*await tick\(\);\s*inputEl\?\.focus\(\);\s*\}\);/, "user-opened mobile global search must focus its input immediately");
    assert.doesNotMatch(search, /touchOrNarrow/, "active search modal must not suppress input focus on touch/narrow");
    assert.match(lvDialog, /allowTouchInputFocus = false,/, "LvctDialog must expose an explicit opt-in for active-search focusing");
    assert.match(lvDialog, /allowTouchInputFocus\?: boolean;/, "allowTouchInputFocus must be typed");
    assert.match(lvDialog, /if \(!allowTouchInputFocus && touchOrNarrow && inputLike\(target\)\) \{/, "only opt-in dialogs may bypass the touch input-focus guard");
    assert.match(lvDialog, /\[contenteditable\]:not\(\[contenteditable='false'\]\)/, "inputLike must treat all editable contenteditable variants as inputs");
    assert.doesNotMatch(lvDialog, /\[contenteditable='true'\]/, "binary contenteditable selector must stay removed");
    assert.match(dashboard, /<LvctDialog [^\n]*dashQuickCardSearch[^\n]*initialFocusSelector="\.lvct-mobile-search input"[^\n]*allowTouchInputFocus/, "dashboard search dialog must opt into input focus and target the search field");
    assert.equal((dashboard.match(/allowTouchInputFocus/g) || []).length, 1, "only the active search dialog may opt in");

    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /function prefersTouchNoAutoFocus\(\): boolean/);
    assert.match(composer, /if \(mode === "full" && !prefersTouchNoAutoFocus\(\)\) inputEl\?\.focus\(\);/);
    const edit = read("src/components/people/PersonEditDialog.svelte");
    assert.match(edit, /function prefersTouchNoAutoFocus\(\): boolean/);
    assert.match(edit, /onMount\(\(\) => \{[\s\S]{0,180}if \(!prefersTouchNoAutoFocus\(\)\)[\s\S]{0,100}phoneInput\?\.focus\(\{ preventScroll: true \}\)/);
    const selection = read("src/components/capture/SelectionToInteractionModal.svelte");
    assert.match(selection, /const touchOrNarrow = isMobile[\s\S]{0,220}if \(!touchOrNarrow\) \{[\s\S]{0,260}searchInput\?\.focus\(\)/);
    const confirm = read("src/libs/confirm-dialog.ts");
    assert.match(confirm, /import \{ lvLaunchpad \} from "\.\/lv-notice-kit";/, "prompt dialog must share the launchpad mobile-frontend guard");
    assert.match(confirm, /const isMobileFrontend = typeof lvLaunchpad\?\.isMobileFrontend === "function" && lvLaunchpad\.isMobileFrontend\(\);/, "prompt dialog must consult lvLaunchpad.isMobileFrontend()");
    assert.match(confirm, /const touchOrNarrow = isMobileFrontend \|\| \(typeof window !== "undefined" && \(window\.innerWidth <= 680 \|\| window\.matchMedia\?\.\("\(pointer: coarse\)"\)\?\.matches === true\)\);/, "prompt dialog guard must match the 680/coarse rule");
    assert.match(confirm, /if \(touchOrNarrow\) \{\s*setTimeout\(\(\) => cancelBtn\?\.focus\(\), 80\);\s*\} else \{\s*setTimeout\(\(\) => \{\s*inputEl\?\.focus\(\);\s*inputEl\?\.select\(\);\s*\}, 80\);\s*\}/, "touch prompt must focus cancel, desktop keeps input focus/select");
});

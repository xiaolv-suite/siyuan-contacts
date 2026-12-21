<div align="center">

<img src="icon.png" width="88" alt="Lv Contacts Logo" />

# Lv Contacts (小驴人脉)

[![CI](https://github.com/xiaolv-suite/siyuan-contacts/actions/workflows/ci.yml/badge.svg)](https://github.com/xiaolv-suite/siyuan-contacts/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xiaolv-suite/siyuan-contacts)](https://github.com/xiaolv-suite/siyuan-contacts/releases)
[![Docs](https://img.shields.io/badge/Docs-docs.68298100.xyz-5e59cb)](https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![SiYuan](https://img.shields.io/badge/SiYuan-%3E%3D%203.8.5-blue)

**Manage people, relationships, organizations, and milestones in SiYuan: person records are documents backed by a native SiYuan database.**

**Latest stable release: v2026.12.34** · [📖 Official Docs](https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇) · [Download and install](https://github.com/xiaolv-suite/siyuan-contacts/releases/tag/v2026.12.34) · [Open an issue](https://github.com/xiaolv-suite/siyuan-contacts/issues)

English | [简体中文](README.md)

<br/>

<img src="preview.png" alt="Lv Contacts Preview" width="880" />

</div>

---

## 🚀 What's New in v2026.12.34 (Touch Targets, Motion & Reduced-Motion, Text Contrast, i18n Cleanup)

> Follows v2026.12.33.1. Unified eight-repo CalVer `2026.12.34` hardening release; user Markdown, data model, budget JSON and shared kit are unchanged.

- **Touch targets**: three inline touch-target hotspots (settings, kinship tree, etc.) now meet the 44px minimum, with dead styles removed.
- **Motion & reduced-motion**: added selection-popover and mobile-sheet entrance keyframes; the reduced-motion control layer keeps opacity fades and drops duplicate `.01ms` overrides so motion stops without hiding fade feedback.
- **Text contrast**: 155 ordinary text declarations across 32 component/style files now use the dedicated `--lvct-accent-text` token, reaching WCAG AA ≥4.5:1 in default light and dark themes while primary/brand fills, backgrounds, borders and graphics keep their existing roles.
- **i18n cleanup**: 10 bare-Chinese strings (6 in PeopleView, 3 in PersonDetail, 1 in ui-coordinator) migrated to existing or new zh/en keys (added `peopleFilterAll` / `peopleReload`, dictionary parity 2709=2709; notify fallback uses runtime `tx`). Bare-Chinese counts return to the root baseline (PeopleView 129→123, PersonDetail 241→238, ui-coordinator 12→11).
- **Verification**: `pnpm check`, full `pnpm test` (1830 unit + 81 ecosystem), `pnpm build`, `pnpm check:bundle` (within existing ratchet; budget JSON untouched), `pnpm check:release`, and `audit:tokens` are green — see `docs/CURRENT-STATUS.md`.

## 🚀 What's New in v2026.12.33.1 (Strict Address City Parsing, City Self-Repair, Occupations & Skills, Add-Person Form Grouping)

> Single-repo patch release following v2026.12.33 (only Lv Contacts; the other 7 plugins stay at `2026.12.33`). User Markdown is untouched; no new AV columns or self-managed JSON; release budgets and shared kit are unchanged. Addresses the feedback on city misclassification from community names, the missing occupation/skill field decoupled from organizations, and overlapping alias/relationship/tag fields in the add-person form.

- **Strict address city parsing**: `locations.resident` (region picker / Amap pick) is the sole authority for same-city matching, region filters, city views, map pins and exports. Free-text addresses are parsed only on explicit administrative structure (explicit `XX市`, province + city, leading city + valid district; separators are not sufficient boundaries): `北京小区`, `北京 小区`, `上海 花园3号楼`, `深圳 路88号`, `南京 大厦`, `杭州 湾小区`, `北京 市场`, `杭州湾新区` etc. no longer guess a city; `广州 天河区北京路8号` → Guangzhou and `河北省廊坊市三河市燕郊北京小区` → Langfang still resolve. When a province/district is selected without a city, the selection is preserved with an unknown city; conflicting or unstructured text keeps only `rawText`; organizations/tags never infer cities; Amap picks prefer `adcode`/`district`.
- **City self-repair**: Settings → Data & Fields → "Address City Self-Repair" (lazy low-frequency chunk) performs a read-only scan of saved `locations.resident` and lists rows whose `rawText` re-parse disagrees with (or cannot confirm) the stored city; nothing is written until the user confirms adopt / clear city while keeping address + coordinates / re-pick with the region picker. Scan performs zero writes; before writing it strictly compares a full normalized `locations` baseline (any coordinate/district/province change since the scan → `stale`, zero write), shares the per-person `person-locations:<docId>` lock with `savePersonLocations`, verifies by reading back, and never auto-retries.
- **Occupations & skills (independent multi-value field)**: stored on the person document root IAL attribute `custom-lv-occupations` (`{name, kind: job|skill, level: main/side/know/skilled/expert, note?}`; max 20 items, deduped by kind+name preserving order; no new AV column or self-managed JSON and no migration). A bundled dictionary `lvct-occupations.json` (321 entries: 259 jobs + 62 skills, 27 categories) is lazy-loaded for suggestions (recent/frequent → roster usage → dictionary, supporting aliases/categories/pinyin initials) while free entry stays available. Adds search, any/all occupation filters, saved views, roster-derived stats, CSV template/export/import, detail badges and an editor entry in the low-frequency chunk (fresh IAL read before opening; read failure blocks empty-state overwrite).
- **Add-person form, Option A**: always-visible "What does this person do?" group with quick multi-value occupations (`泥瓦工（主）、电工（会）`), optional organization (can be left empty, decoupled from occupations), department/title; the optional details are grouped into "How to address them (aliases)", "Relationship to me" and "Other (resident, hometown, detailed address, notes)"; tags are described as macro categories; the detailed address is text/navigation only and never guesses or overrides the resident city.
- **Known boundaries**: strict parsing intentionally stops inferring cities from company names or ordinary tags; previously stored misclassified resident cities are not overwritten automatically — use the city self-repair scan and confirm, or edit the resident manually; records without `rawText` (standard picker / Amap without address text) are out of scope for self-repair; relationship labels require a designated self profile; the occupation dictionary is a built-in v1 list and does not auto-merge synonyms.
- **Verification**: `pnpm check`, full `pnpm test` (unit + ecosystem), `pnpm build`, `pnpm check:bundle` (within existing ratchet, no budget JSON changes), `pnpm check:release` all green; an isolated real SiYuan 3.9.0 Electron automated acceptance pilot passed (26 checks, 16 screenshots, zero console/network/renderer-crash errors, host/golden/workspace-demo integrity unchanged) — see `docs/CURRENT-STATUS.md`.

## 🚀 What's New in v2026.12.33 (Mobile Spacing & Density Spec v1: Home & Person Detail)

> Follows v2026.12.32. Unified eight-repo CalVer `2026.12.33`; user Markdown, data model and release budgets are unchanged. This repo ships the first batch of the mobile spacing & density spec v1 (≤640px mobile branch only; desktop 1440×900 unchanged):

- **Denser home first screen**: header collapsed to a single row (101→59px); quick 2×2 cards tightened (gap 10→6); action-list header 96→~50px; filter pills 94→44px in a single horizontally scrollable row with right-edge fade; contact rows 130→86px; fully visible contacts on the first screen **1.6 → 4**.
- **Person detail tightened**: hero 205→~170px; 4-column action row without wrapping (Quick record keeps a real 44×44 target); tighter section spacing and card padding; total detail height reduced by **130px+**.
- **Real 44px hit targets**: compressed mobile controls use `::after` transparent vertical extension to 44px (12 selector groups, 53/53 hit points verified); all font sizes in the override block are ≥12px.
- **Regression & boundaries**: dark 390×844, 320×568 and 130% font without horizontal overflow or clipping; desktop 1440×900 byte-identical; override scoped to `@media (max-width: 640px)` under existing root containers, no `:root`, no new `:has(`.
- **Known trade-off**: the mobile inline entry hides the visible "record date" text label (input keeps `aria-label="互动日期"`, with Today / Yesterday / Before-yesterday quick buttons) so dates do not truncate on ultra-narrow screens or 130% font.
- **Verification**: `pnpm check`, `pnpm test:unit`, `pnpm test:ecosystem:reliability`, `pnpm build`, `pnpm check:bundle`, `pnpm check:release` all green — see `docs/CURRENT-STATUS.md`.

## 🚀 What's New in v2026.12.32 (Shared KIT P1 Lifecycle/Security Hardening & Contacts UI Regression Fixes)

> Follows v2026.12.31. Unified eight-repo CalVer `2026.12.32`; user Markdown and data model are unchanged; release budget baselines were minimally adjusted with approval (hard caps unchanged). This repo ships the shared KIT P1 batch plus UI regression fixes:

- **Shared KIT-01 (top-bar entry cleanup)**: top-bar entries follow the exact 8-plugin allowlist and restore after close or last-owner unload; restore preserves state, refreshes external baselines and guards unmanaged entries.
- **Shared KIT-13 (external bridge & check-in reconciliation)**: reentrancy/cycle guards, structured check-in outcome and caller-proof lazy retries; cross-package activity hops/cycles now take effect.
- **Shared KIT-06/07/08 (AI routing & secret boundary)**: policy denials degrade gracefully and `isConfigured` is source-aware; secrets go through a single secret-host write path, AI gate defaults to deny, router/notice cannot bypass the shell, AI-hub patches synced with 12px type floor.
- **Shared KIT-09/10/11 (streaming & lifecycle)**: streaming reader releases in `try/finally` with precise 404/405 fallback; explicit install lifecycle for router/gate/ui-prefs with recoverable globals; notice listeners and import-time side effects start/stop with the owner and can reload, with no permanent compat owner.
- **Shared KIT-04/05 (notices & external dialogs)**: native snackbar delivers before hiding (post receipt) with narrower upgrade copy; external dialogs/compressed blocks close by default, hide without proxy-clicking and stay recoverable.
- **Contacts UI regression fixes**: four D-0043 home assertions aligned (todo total, annual records, stats expanded by default, activity log); narrow-container (≤760px) contact toolbar keeps the 291px search-width floor.
- **Verification**: `pnpm check`, `pnpm test:unit`, `pnpm test:ecosystem:reliability`, `pnpm build`, `pnpm check:bundle`, `pnpm check:release` all green — see `docs/CURRENT-STATUS.md`.

## 🚀 What's New in v2026.12.31 (P1 Fixes CT-02/03/04/05 & Shared KIT-02 Lossless Snapshot/DR)

> Follows v2026.12.30. Unified eight-repo CalVer `2026.12.31` (scope: completed P0 items + P1 fast-fix batches 1/2); user Markdown, data model and release budgets are unchanged. This repo ships shared KIT-02 lossless sanitization plus four P1 fixes:

- **Shared KIT-02**: snapshot/DR redaction is now lossless and no longer mangles ordinary text or fields through heuristics.
- **CT-02 non-UI copy i18n**: facade notifications/activity stream, context-menu labels, Raikiri home, `api/client` and `api/blocks` errors (error-code → `err.<code>` dictionary keys), managed-section messages, AI candidate errors and PersonEditDialog confirm prompts now use the runtime dictionary; 282 new zh/en keys (2349→2631, matching placeholders, no CJK in English) with `tests/ct02-non-ui-i18n.test.ts`.
- **CT-03 interaction→check-in reconciliation**: new durable `checkin-reconcile.json` queue (Web Lock + verified readback, max 200 entries, attempts/lastError). Facade, external bridge and follow-up completion share `syncCheckinEventWithReconcile`; failures are queued for retry, flushed on startup, and removed on undo.
- **CT-04 whole-document recognition via API**: the "extract info (whole document)" menu no longer clones the DOM synchronously; it calls `exportMdContent`, normalizes Markdown conservatively, shows a cancellable progress capsule and throttles per document.
- **CT-05 unified map external links**: all three map external-link entries call `launchAmapAddress` (mobile prefers the Amap app with web fallback, desktop uses web).
- **Verification**: `pnpm check`, `pnpm test:unit` (1794/1794), `pnpm build`, `pnpm check:bundle`, `pnpm check:release` — see `docs/CURRENT-STATUS.md`.

## 🚀 What's New in v2026.12.30 (Home & First-Screen Polish, Type/Contrast, i18n Backfill & Shared Kit B)

> Follows v2026.12.29. Unified release: the home view is reflowed with recent activity and stats expanded by default, a bilingual stats section and seamless 760/761 breakpoint; the map page collapses its desktop console by default so the canvas is visible on first paint; visible type is floored at 12px with weak-hint contrast ≥4.5:1; 125 missing component i18n keys (139 occurrences) are backfilled in both languages with a static gate; shared lv-kit B "modern cards", 44px composer/document-picker controls, 44px sheet history/recent chips and display labels for muted category IDs are synced. User Markdown is unchanged.

- **Home & map first screen**: recent activity and stats expand by default and align at 1440/390; activity naming is unified; the map page collapses its desktop console so the canvas is prioritized.
- **Readability**: visible fonts ≥12px and weak-hint contrast ≥4.5:1, with tighter toolbar and card spacing on mobile/desktop.
- **i18n**: all 125 missing literal keys are backfilled in zh-CN/en (2224→2349 keys, matching placeholders, no CJK in new English); new static gate `tests/i18n-literal-keys.test.ts`.
- **Shared base**: lv-kit B modern-card overlays/buttons, 44px composer/document-picker controls, 44px sheet history/recent chips, and display labels for muted category IDs (logic IDs unchanged).
- **Verification**: `pnpm check`, `pnpm test`, `pnpm build`, `pnpm check:bundle`, `pnpm check:release` — see `docs/CURRENT-STATUS.md`.

## 🚀 What's New in v2026.12.29 (Q-Wave UX Fixes: Layer Tokens, 44px Touch, Drag Hint & Esc Scopes)

> Follows v2026.12.28. This release focuses on UX fixes: confirm/modal/popover layers unified on tokens (dynamic cap 1349), mobile sub-12px fonts cleared with 44px touch floors, a dismissible drag-to-parse hint layer (Esc/backdrop/close) with focus return, cross-chunk Esc-scope singleton and nested dialogs closing only themselves, and Stage 1 P-series critical fixes; user Markdown is unchanged.

- **Q-01 layer tokens**: confirm/modal/popover layers converge on tokens with a dynamic cap of 1349.
- **Drag-to-parse hint layer**: dismissible via Esc/backdrop/close with focus return on unmount; hint copy localized to restore the i18n stop-gain gate.
- **Esc scopes**: registry moved to a globalThis Symbol cross-chunk singleton; nested LvctDialog closes only itself and refocuses.
- **Q-02 mobile**: fonts ≥12px; list and map controls on the 44px touch floor.
- **Stage 1 P-series**: P-01 controlled-block aggregation audit with ledger write-back/dedup, P-02 privacy shield, P-03 clear-key null guard, P-04 map drawer focus, P-11 list 44px.
- **Map**: online basemap config convergence with plan-A privacy boundary and dual-Key interlink.
- **Also**: backlink mention dedup and legacy container-block interaction fixes; shared lv-kit Wave1 K-03~K-06 sync; read-only Linux zip preflight workflow.

## 🚀 What's New in v2026.12.28 (Shared Base K-01/K-02 Chunk Sync & Release Gate Whitelist Alignment)
> Follows v2026.12.22. No new features: syncs the shared lv-kit K-01 notice-kit zero-behavior slimming and the K-02 Compass `lv-kit-capture.js` lazy chunk (backup/restore moved into `lv-kit-vault.js`), and registers the new chunk in the release gate whitelist; user Markdown is unchanged and Stage 1 items are deferred by the cut line.

- **Shared base (K-01/K-02)**: zero-behavior slimming of `lv-notice-kit`; Compass splits out `lv-kit-capture.js` with backup/restore in `lv-kit-vault.js`; `publish.resources` and `scripts/check-release.mjs` whitelist updated.
- **Verification**: `pnpm check`, `pnpm test`, `pnpm build`, `pnpm check:bundle`, `pnpm check:release` results per release record.

## 🚀 Previous Release (v2026.12.22 · Mobile Map First-Screen Layers Drawer, Full i18n & Key Setup Guidance)

> Follows v2026.12.21. This release closes out mobile Contacts map polish: the mobile first screen moves perspective/privacy/online base map/layer settings into a "Layers & Base Map" drawer so the canvas starts much higher, new map copy is fully localized in English, the Key panel explains how to get a key without auto-opening links, and the 390px graph horizontal overflow is fixed; user Markdown is unchanged and the real AMap Key is still not validated online.

- **CT-B1 mobile first-screen consolidation**: `layersDrawerOpen` defaults to false with a new 44px "Layers & Base Map" toggle; meta/online base map/layers/legend controls move into an expandable inline drawer; mobile hides the drawer by default, uses single-row 44px perspective buttons and compact filters/stats while long copy moves into the drawer; desktop keeps the fully expanded layout.
- **CT-B2 full map i18n**: map components, online overlay, loader, PeopleView and region explorer pass `i18n` through, adding 200 `offlineMap*` / `amapOnlineMap*` keys in zh/en (2061-key parity, Chinese fallback preserved); 390 en dark visible UI copy is English.
- **CT-B3 Key guidance**: the Key panel always shows that the Web service Key and Web-side JS API Key are not interchangeable plus a collapsible 3-step guide, with no automatic links or `<a href>`/`window.open`.
- **CT-B5 overflow and font sizes**: `.lvct-graph-mode` adds `box-sizing:border-box;max-width:100%` to fix ~6px horizontal overflow at 390px; map hints/counts/roles/primary labels are raised to at least 12px.
- **Verification**: `pnpm check`, `pnpm test`, `pnpm build`, `pnpm check:bundle`, `pnpm check:release` results per release record.

## 🚀 Previous Release · v2026.12.21 (Shared Base Sync: Safe Confirm Keyboard, Notice/Search/Settings/Recovery/AI Honest Copy & Block Assistant Fixes)

> Follows v2026.12.19.1. This release includes the shared lv-kit base sync; it also includes Contacts mobile home UI fixes (44px touch targets and unified neutral hairline hierarchy for primary/secondary action buttons and the `⋯` more button, 16px bottom sidebar safe area); user Markdown is unchanged. Other per-repo business UX refinements are deferred to the next release.

- **Safe confirm keyboard (P0)**: danger confirmations focus Cancel first; Enter on Cancel/Close/outside the dialog does not confirm and Esc cancels.
- **Honest "complete all today's tasks" copy/receipt**: the badge count (which may include make-up chances) is no longer presented as the number to complete; zero pending skips the continue confirmation; success offers a real "open check-in" action, failures give an error receipt and no batch undo is promised.
- **Notices/search/quick actions/settings/recovery**: dynamic notice source filters and clear-read (keeping unread), action button font/touch sizes; clickable search relay with query restore; renamed and routed quick actions keeping legacy aliases; 9 settings sections with deduped mobile entry; M-23 restore checksum fix, export failure list entry and restore result panel.
- **AI & block assistant**: honest AI copy on key storage/clear-key, public-pool masking scope and custom-channel masking limits; contacts multi-candidate/conflict status dispatch, de-gleaned read-only AI companion and Alt+B rebind yielding to native backlinks.
- **Governance gates**: release-gate truth fixes, real dist-chunk smoke in check-kit, down-only artifact baselines and artifact-meta version checks.

- **Contacts mobile home UI fixes**: the mobile (≤640px) quick-action `⋯` column is 44px wide and uses a unified transparent neutral-hairline style; the primary quick action overrides host outline styles with tonal accent without border/shadow, secondary actions use neutral hairline, with 44px min height and 12px nowrap text; workbench sidebar bottom padding gains a `max(..., 16px)` safe-area floor (desktop/templates unchanged).

## 🚀 Previous Release · v2026.12.19.1 (Map Content Enhancements & Optional AMap Online Base Map)

> A single-repository point release following v2026.12.19 (no other plugin versions changed), focused on the contacts map.

- **Offline Map P0 content enhancements**: unified "1 person = 1 primary anchor, never double-counted" definition with per-perspective descriptions and stats; optional overlay role layers (work / home / school / hometown, off by default, deduplicated per city and role without changing main bubble counts); selected multi-location contacts show all role addresses and cross-city arcs (short in-map labels with full tooltips; same-city multi-address lists addresses with no fake cross-city arc); bidirectional city ↔ drawer ↔ person ↔ detail/roster linkage (roster region filter returns the map focus to that city / hometown perspective); three-level map privacy (default city-level / district / precise-points this-device-only; local UI-only state not exported, backed up or synced; exports stay city-level; no street/raw address or coordinate numbers); same-city precise points only in precise mode + selected city + manually saved GCJ-02 coordinates, aggregated into warm/cool markers with no automatic geocoding or network requests.
- **Optional AMap JS API 2.0 online base map (off by default)**: loads the official loader dynamically only after an explicit user opt-in with a user-supplied Web-side JS API Key (security code optional, usually required for keys issued after 2021-12-02); no bundled SDK/tiles and no automatic loading. The key/security code is stored in plaintext only in this device's localStorage and is never exported, backed up, or synced. Main city (one anchor per city), role layers, and precise-point markers match the offline privacy rules; light/dark theme switching and online zoom/reset controls are supported; load failures, timeouts or offline states fall back automatically to the offline schematic map with a generic message. The online map is used only for the base map and local markers, never sends names, phones, notes or full addresses to AMap, and calls no geocoding, routing or search services; AMap logo/copyright are preserved and no approval number is fabricated; the UI states personal-developer quotas are limited and commercial use requires an AMap license.

## 🚀 Previous Release · v2026.12.19 (Wave 2: Occasion Sync Opt-In, Bridge Gates & Single-Writer Person Facts)

> Builds on 2026.12.18 with opt-in occasion sync and a one-stop Sync & Reminders card, least-privilege bridge gates, lock-and-dedupe person facts with a quick-record action, and Lv Compass D4 sync.

- **D6 opt-in occasion sync**: new installs no longer push occasions to Check-in by default; existing values are preserved with a dismissible migration notice; Check-in pushes, Home batch sync and full `.ics` export consolidate into the Sync & Reminders card in the anniversaries hub, with truthful failure reporting instead of false success.
- **M-02 bridge gates by default**: search/picker return only 5 summary fields; extended profile reads and every write method are rejected with `bridge_disabled` until the user enables them in Settings → Service Bridge (off by default, revocations take effect immediately); the undocumented `executeCommand` entry is removed.
- **M-12/D4 single-writer facts & quick record**: person facts are written inside the document lock with `id`/`sourceRef` dedupe and read-back verification (`savePersonFacts` kept for compatibility only); bridge `appendFact` replays idempotently with zero writes; quick record is reachable from Launchpad/mobile.
- **Base sync**: syncs Lv Compass D4 (quick-bar confirmation, notice-count clear confirmation, search-scope truncation notes).

## 🚀 Earlier Release · v2026.12.18 (Data-Safety Closeout: RM1–RM6, GH3/GH5 & Kit Sync)

> Builds on 2026.12.17 and closes out large-library retest, write admission, migration snapshot/rollback, organization sync, test wiring, media resources and missing-asset notices. LP5 remains blocked and is not part of this release.

- **RM1 large-library retest**: a new isolated 8.7 MB / 26,103-block UI retest script covers desktop and 390×844 mobile organization edits, handwritten-section preservation, unknown-fingerprint zero-overwrite, bounded retries, restart persistence and 180s idle zero-write.
- **RM2 write admission**: the API boundary is fail-closed and verifies target notebook and block ownership before every write; 3.9 encrypted notebooks are rejected, missing/duplicate/timed-out listings fail closed, 3.8 stays compatible, and a real 3.9-kernel six-state zero-write E2E passes.
- **RM3 migration and rollback**: snapshots include legacy locations and managed-section fingerprints; rollback restores missing JSON and fingerprints with idempotent cleanup; JSON business keys keep current state; migration/rollback UI moves into the low-frequency chunk.
- **RM4 organization sync**: member writes share a lock with unified projections; social preferences use single/person tombstones and both merge orders so deletions do not revive; notifications carry complete affected document IDs (five recorded edge follow-ups remain for later).
- **RM5 test wiring**: default tests explicitly cover 72 ecosystem reliability cases and CI/release run them as blocking steps; mobile UI becomes a blocking gate with desktop/mobile fixed samples at 530/530.
- **RM6 media resources**: new avatars/business cards/org logos upload to `assets/…` and are read back before switching, with rollback on failure; legacy Base64 stays compatible; loose IAL parsing fixes escaped-character save/clear failures; migration restore surfaces missing assets (real-host upload/leading-slash limits are documented in `docs/DATA-CONTRACT.md`).
- **GH3/GH5 and base**: capability negotiation prevents duplicate registration of the retired Raikiri surface; CI/release share Noto CJK font evidence and fix font-metric false positives; lv-kit and LP3 back/dialog/focus fixes are synced. The 390px graph 6px horizontal overflow remains a follow-up.

## 🚀 Historical Release · v2026.12.17 (Ecosystem Stable: EN-wire, Interaction Polish & i18n Compatibility)

> This is the unified 8-plugin stable release with a feature freeze: it adds the Wave 1b EN-wire wiring (health probes, pre-migration snapshots, encryption banner), the OPT-11a mobile interaction polish and OPT-11b i18n compatibility, and restores the desktop UI regression gate at 528/528.

### Highlights in v2026.12.17

- **EN-wire (EN-01/03/04)**: the Doctor now registers "greeting-due criteria / encrypted notebook / graph chunk" checks and reports budget facts via resource timing; organization backlink repair and recycle-bin clearing go through `withPreMigrationSnapshot` and refuse to write when the snapshot fails; settings reuse `getWorkspaceWriteBanner` so encrypted anchors are visible up front.
- **Low-frequency UI chunks (OPT-07a)**: SettingsView plus the organization manager, profile editor, contacts import/export, activity log and city-contacts dialogs move into the `contacts-lowfreq` IIFE; the main `dist/index.js` drops from 2,549,578 to 2,217,389 B (-332,189 B), with a retry host and publish-resource whitelist.
- **Mobile interaction polish (OPT-11a)**: 36 `vh` values in mobile previews, dialogs and full-screen panels gain a `dvh` fallback (desktop values unchanged); 390-wide primary touch targets reach 44×44 under `(max-width: 768px), (pointer: coarse)`; the `lv-notice-kit` UA fallback is kept and listed separately (five structural signals come first).
- **i18n compatibility (OPT-11b)**: the build emits `zh-CN/zh_CN` and `en/en_US` locales (byte-identical aliases from a single source) and `plugin.json` gains `zh_CN`/`en_US`/`en` keys for `displayName`/`description`/`readme`.
- **Desktop UI regression restored**: the harness catches up with the 11-23 `disposePersonPanels` removal and context contracts; desktop `test:ui` is **528/528** and blocking again, while mobile stays 524/528 (4 known design-caliper cases, non-blocking).
- **Gates and base**: CI now builds before Check and enforces a gzip budget; `lv-kit` settings chunk and the EN-04 export shell are synced; gzip is 676,332 B against a 700,486 ratchet.

### v2026.12.14 Release Content

> This release closed out Wave 1: interaction undo rolls back in order, background sync failures are no longer silent, and low-frequency profile details fold away.

- **Undo race closure**: Undo now waits for the diary write promise before deleting the block; the check-in `externalRef` and the fact-section `savedFactId` are bound before the undo card is emitted; delete or rollback failures are no longer swallowed, and partial failures are collected into "undone, but some linked updates did not finish".
- **Visible background errors (FUNC-17)**: profile-to-document background sync failures now show a 30-second-throttled card with a "retry sync" action instead of `.catch(() => {})`; a saved interaction whose profile/diary sync did not finish shows the concrete reason.
- **3.9 encrypted-notebook shared guard**: `src/services/encrypted-notebook.ts` delegates to `src/libs/lv-encrypted-notebook.ts`; diary append, delete and update plus profile document writes all check admission before landing.
- **Profile right-column folding (UI-12)**: addresses/locations and basic-profile/important-date fields fold into `details` while keeping copy, edit and Amap actions, making the mobile right column more compact.
- **AI endpoint fallback hardening**: on a 3.8 host an abnormal response now also triggers the `/api/ai/chatGPT` fallback; business errors still never fall back.

![Live Demo](assets/demo-siyuan-contacts.webp)

> 📺 Full interactive guides & HD video walkthroughs: [Lv Contacts Official Docs](https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇) · [Ecosystem Integration Guide](https://docs.68298100.xyz/40-插件联动指南)

<details>
<summary>View Historical Release Highlights (v2026.12.3 and earlier · Full history in CHANGELOG.md)</summary>

- **v2026.12.3**: Ecosystem 2026.12.3 hotfix — cross-version `lv-kit` style isolation and Compass self-healing.

- **v2026.12.2**: Ecosystem Wave 1B (2026.12.2) birth-date codec, data sovereignty backfill, doc-section rebuild, and `doc#59` minimalist notifications.

- **v2026.12.1**: Ecosystem Wave 1A (2026.12.1) hardening & kit closure — static `bridge-caller-proof.ts` wiring, re-entrant cross-window mutexes, and `12-01` empty-diary cleanup wizard.

- **v2026.12.0**: Ecosystem 2026.12.0 safety hemostasis & kit consistency release — P1 block/selection/diary/UI safety hardening and `listOpenNotebooksStrict` fail-closed notebook probe.

- **v2026.11.1**: Ecosystem v4.1 CalVer milestone — frequent region pinning, resident/hometown quick filters, P1 safety closure, incremental relation graph, and mobile icebreaker cards.

- **v0.7.21**: v4.0.1 shared `lv-kit` disk persistence, `make-superblock-card` catalog entry, and People/Map top toolbar UI polish.

- **v0.7.20**: v4.0 Pilot bundle slimming (-604 KiB), 3 UX enhancements, SQL-only Fail-Closed follow-up sync, and slimmed `lv-kit` upgrade.

- **v0.7.19**: v3.1 cross-plugin interop closure, `lv-kit` Plan B Block Assistant, and Android/desktop-mirror fixes.

- **v0.7.18**: Clarity UI overhaul & offline contact map Phase 1, full-element multi-dimensional search, complete 3,237 China GB/T 2260 districts/counties, and `lv-kit` v210 R3 UI/Block-Assistant polish.

</details>

---

## 🎯 What Problem Does Lv Contacts Solve?

Personal connections are often fragmented across phone address books, chat remarks, and scattered meeting notes — making it easy to forget what you last discussed, who introduced whom, dietary taboos before a dinner, or when an important relationship has quietly gone cold.

**Lv Contacts** brings Local-First Personal Relationship Management (PRM) natively into SiYuan Note:
- **One Person, One Document**: Every contact is both a native SiYuan document and a structured Attribute View database row, keeping 100% of your data local.
- **Anti-Drift Relationship Temperature**: Tiered contact cadences (14/30/90/180 days) automatically track warmth and highlight overdue connections.
- **30-Second Pre-Meeting Brief**: One collapsible card summarizes last conversation, how you met & introducer, preferences/taboos, and shared acquaintances.
- **Visual Relationship & Organization Graph**: Dual-mode network graph (explicit relations, directed introducer links, co-attendance + native document backlinks) and multi-tenure organization history.

---

## 💡 Key Features & Capabilities

Lv Contacts is a **Local-First**, **privacy-centric**, and **bi-directionally linked** Personal Relationship Management (PRM) platform. Unlike sales-oriented corporate CRMs, Lv Contacts is built for nurturing authentic, long-term personal ties, relationship temperature tracking, mutual exchanges, and milestone memories.

| Category | Purpose & Value | Key Capabilities |
| :--- | :--- | :--- |
| **📇 Universal Person Dossier<br>(One Person, One Document)** | Each person corresponds to a native SiYuan document backed by a native database row — both structured roster and rich personal journal. | • Native Attribute View database backbone<br>• Name, phone, WeChat, email, website, city, birthday (Gregorian/Lunar auto-conversion)<br>• Privacy Shield (1-click mask for sensitive contacts with 5-sec temporary reveal)<br>• Squircle multi-color initials avatar spectrum & Pinyin index |
| **🌡️ Cadence & Relationship Temperature** | Moving past mechanical reminders to objectively calculated relationship temperatures, preventing connections from slipping away unnoticed. | • 4-tier dynamic temperature: 🔥 Hot (frequently contacted) / 🍃 Warm (healthy) / 🌬️ Cool (mildly overdue) / ❄️ Cold (distant)<br>• Custom cadence intervals (1–365 days) or pause snooze<br>• Home "Cooling Radar & Reconnect Hub" console with star VIP weighting and 1-click drilldown |
| **💬 Interactions & Scene Templates** | Conversational timeline tracking with contextual variables, extracting insights directly from your discussions. | • Bubble interaction timeline distinguishing visits, coffee, meals, calls, chat, and meetings<br>• 9 curated scenario templates (business visit, coffee chat, banquet dinner, forums, consultations, etc.)<br>• Dynamic variables (`{{name}}`, `{{date}}`, `{{lastContact}}`, `{{company}}`, `{{role}}`, `{{city}}`)<br>• Automatic fact extraction: quotes, preferences, and verified facts |
| **🗓️ Itineraries & Visit Preparation** | Designed for appointments, travel, and meetings, ensuring you arrive well-prepared and follow up without re-typing. | • Structured agenda, time, venue, companions, and checklist items<br>• Interactive preparation checklist (documents, samples, gifts) with checkmarks<br>• Countdown badges (Today / N days away / Overdue)<br>• 1-click "Fulfill and Log Interaction" to append minutes into timeline; 1-click Markdown copy |
| **🛡️ Preferences & Dietary Taboos** | Record genuine dietary habits and taboos directly inside the person's SiYuan document to avoid missteps when hosting or meeting. | • Native person-document facts block supporting preferences & `🚫 Taboo Red Lines`<br>• Header "Micro-Preferences Ribbon" and 30-Second Pre-Meeting Brief automatically surface red-line alerts<br>• Home "Pre-Meeting Hub & Taboo Radar" to audit taboos across all contacts |
| **⚖️ Bilateral Promises & Favor Ledger** | Keep factual records of mutual commitments and gift/favor exchanges. | • Bilateral commitments: track my promises vs. their promises and fulfillment dates<br>• Gift & favor ledger: transparent tracking of favors and settlement status |
| **🌐 Network Graph & Hubs Analysis** | Visualizing complex social connections and identifying central hubs and bridge connectors across circles. | • Dual modes: explicit relations graph + native SiYuan document reference graph<br>• 4 layout engines: CoSE, Concentric, Breadthfirst, Circle<br>• Timeline growth slider replaying network evolution over the years<br>• "Network Hubs & Bridge Connectors" modal identifying degree hubs and cross-circle bridges |
| **📜 Chronicles & Milestone Documents** | Archiving shared history and milestones into lifelong digital records. | • Longitudinal milestones chronicle tracking first acquaintance, stage shifts, and fulfilled promises<br>• 1-click export to native SiYuan document (`/人脉回顾/📜 人脉交往编年史 · Name`) and Markdown<br>• Header "Anniversary Milestones Banner" celebrating N-year milestones with ready-to-use greeting copy<br>• Standard RFC 5545 iCalendar (`.ics`) export for all anniversaries and birthdays |
| **🎴 Business Card Posters & Riff Flashcards** | Sharable vector business cards and spaced-repetition flashcards for cognitive retention. | • Pure SVG vector business card posters (horizontal 600x380 / vertical 440x600, 3 luxury themes)<br>• 1-click generation of native SiYuan Riff Q&A flashcards for FSRS spaced-repetition review |
| **👥 Organizations & Family Kinship Tree** | Mapping institutional coordinates and family bonds. | • Institutional rosters and multi-tenure member career history<br>• 5-generation family kinship tree (elders, spouse, siblings, children, relatives) with 1-click document links |
| **🎪 Group Occasions & Gatherings Hub** | Connecting multi-attendee gatherings to individual dossiers. | • Reverse-chronological timeline of seminars, dinners, weddings, salons, and summits<br>• Metrics on total occasions, cumulative attendees, and linked notes<br>• Attendee avatar ribbons with 1-click "Roster Drilldown" to filter attendee contacts |
| **🗑️ Roster Soft-Delete Trash Bin** | 30-day safety buffer preventing irreversible accidental deletions. | • Card roster displaying deleted contact name, phone, group, and tags snapshot<br>• Real-time countdown (`N days remaining`, red warning for ≤3 days)<br>• 1-click restoration to database and roster; permanent purge confirmation |
| **🧹 Advanced Filters, Tidy Drawer & Export** | High-volume contact management and clean local interoperability. | • Multi-dimensional filters (temperature, stage, region, organization, data gaps) with saved views<br>• "Tidy Drawer" recommending groups and inferred tags for unorganized contacts<br>• UTF-8 BOM CSV export and formatted Markdown roster tables<br>• vCard 2.1/3.0/4.0 import & vCard 3.0 export |
| **🗺️ Offline China Map (Province Sketch + Cities)** | Built-in offline schematic map for visual footprint and regional networking. | • 34 province sketch outlines, 348 standard cities, 47 hotspot counties and 16 overseas city coordinates (the district picker separately covers 3,237 districts); the base map and contact clustering render locally with no automatic contact upload<br>• Smart / work / home / hometown perspectives (1 person = 1 primary anchor, never double-counted) plus optional overlay role layers (work / home / school / hometown, off by default, deduplicated per city and person, never changing bubble counts) and same-city / hometown quick filters<br>• 1-click drilldown from any city to matching contacts; multi-location contacts show all role addresses and curved cross-city arcs while same-city multi-address stays a list with no fake arc<br>• Display level defaults to city-level (city/province only); district-level is limited to structured districts, and "Precise points · this device only" shows only manually picked home/work coordinates inside the selected city in a local same-address aggregate panel — offline mode does no automatic geocoding and requests no network tiles or AMap JS SDK, with no street/raw address or coordinate numbers shown; the level is UI-only state, never written to contacts, persisted, exported, backed up or synced, and trip lists / city topic sync stay city-level<br>• Optional AMap JS API 2.0 online base map (off by default): each visit starts on the offline schematic map with no AMap script preloaded; it requires your own Web-side JS API Key (and optional security code when required by keys issued after 2021-12-02), stored in plaintext only in this device's localStorage (never in preferences, exports, backups, migration bundles, or cloud sync); after explicit enable it loads the official JS API 2.0 and base map only, draws local markers, calls no geocode/inputtips/direction/search/static-map service, and sends no names, phones, notes, or full addresses to AMap; personal developer quota is limited and commercial use requires your own AMap license; Logo/copyright and map approval number follow the AMap base map; failures/timeouts fall back automatically to the offline schematic map without automatic retries<br>• 1-click drilldown; only when you click AMap navigation are the selected city/coordinates sent to AMap (key-free URI, no name/phone), and only after confirming "View this address in AMap" on an address row is that single address keyword sent (no name, phone, contact list or other addresses). Schematic base map, not for navigation or boundary claims |
| **🔒 Local-First, Vault & AI Gate** | True data sovereignty: zero cloud dependency, zero data leaks, full backup. | • 100% stored in local SiYuan workspace, zero telemetry<br>• Per-device cross-machine Vault (`/data/storage/petal/xiaolv-suite/vault/devices/<deviceId>/`) stripping all tokens/keys<br>• `lvAiGate` privacy guard ("SiYuan Built-in AI Only" toggle & preflight confirmation)<br>• Complete 24-module migration bundle & Web Lock protection |

---

## 📝 Recent Updates

- **SiYuan 3.8.10+ Native Adaptations**: Contact detail avatar supports right-click `openNativeAssetPicker` to select workspace assets; robust avatar URL resolution (`resolveAvatarUrl`) for both relative paths and DataURLs; relation graph drawer and org docs support native document tree context menus; half-width slash title protection (`safeDocTitleFromHPath`).
- **Input Method & Keyboard Defense**: All 16 search/input handlers (dual-end search boxes, person picker, aliases, relation labels, quick memo, org rename, and 7 detail-view inputs) yield during IME composition to prevent premature submission; 4 `role="button"` elements gained Enter/Space keyboard activation; graph legend items announce `aria-pressed`.
- **Responsive & Visual Polish**: Mobile workbench bottom whitespace reduced by 20px aligned with 64px nav + safe area; search inputs standardized to 16px font-size to prevent iOS auto-zoom; business card SVG gradient IDs theme-suffixed to prevent DOM ID collision.

---

<details>
<summary><b>📜 Historical Release Notes (v0.7.9 ~ v0.5.2 Click to Expand)</b></summary>

### v0.7.9 (2026-11-10)

- Migration to `xiaolv-suite` organization; mobile full-screen exit flow via `openMobileFileById`; pull-down gesture input guards; instant haptic feedback.

### v0.7.7 (2026-11-02)

Deep Native Document & Daily Note Synchronization, Xiaolv Federation SDK Integration, Multi-Granularity Graph Timeline & Full-Stack Isolated E2E Acceptance:

- **Deep Native SiYuan Document Linkage (Phases 1 ~ 6)**:
  - **Native Block References Everywhere**: Upgraded person, organization, occasion, and daily note cross-links to standard SiYuan block references (`((docId 'Name'))`), lighting up native backlink panels and local graphs;
  - **Organization Controlled Dossier**: Automated dossier SuperBlocks (`custom-lvct-org-dossier`) on organization documents embedding descriptions, department trees, and active/former member native block references;
  - **Daily Note Row-Level Bi-Directional Synchronization**: Tagged interaction entries in Daily Notes with `custom-lvct-event-id`; amendments and tombstone deletions update or remove daily note rows in place without text drift;
  - **Global Alias Mapping**: Direct synchronization of contact aliases into document root `alias` block attributes, enabling global `Ctrl+P` and `((` autocompletion;
  - **Occasion Gathering Memo**: 1-click export of occasion summaries embedding all attendee native block references (`FEAT-01`);
  - **Department Tree Cascade**: Stable ID cascading across organizational departments (`cascadeRenameDepartmentMembers`);
  - **Editor Float Strip**: Native protyle top strip (`.lvct-doc-strip`) with full editing callbacks.
- **Xiaolv Federation SDK Ecosystem Linkages (IDEA-15 ~ IDEA-18)**:
  - **Lv Launchpad & Ecosystem Commands**: Registered the `siyuan-contacts` Launchpad hub entry (quick lookup, due follow-ups, new contact, pre-meeting brief); the legacy undocumented `executeCommand` bridge entry was removed in favor of stable-ref calls to `ensurePerson`/`recordInteraction`;
  - **LvCards Review Deck Push (IDEA-15)**: 1-click flashcard generation for client preferences and taboos via `CardsBridgeApi.createCard`;
  - **Home Calendar Sync (IDEA-17)**: Automatic synchronization of anniversaries and birthdays to `siyuan-home` schedule;
  - **Raikiri Dynamic Widget (IDEA-18)**: Real-time action counts, upcoming birthdays, and overdue alerts in desktop dynamic widgets.
- **Relation Graph Micro-Interactions & Multi-Granularity Time Evolution (Batch D / IDEA-11 ~ IDEA-14)**:
  - **4 Topology Layouts**: Smooth switching across Force-Directed (`cose`), Concentric (`concentric`), Breadthfirst (`breadthfirst`), and Circle (`circle`);
  - **Multi-Granularity Time Evolution**: Custom timeline slices by Year, Month (`YYYY-MM`), or Day (`YYYY-MM-DD` with configurable +1/+7/+30 day steps);
  - **Neighbor Spotlight & Glow Paths**: Hover neighbor focus with dimming (0.15 opacity) and canvas shortest-path glow (`.lvct-graph-path-highlight`);
  - **Node Quick Action Island**: Hover pills for ⚡ Log Interaction, 🎯 Set as Center, Full Profile, and ↗ Open Doc.
- **Refined Typography & Sticky Layout**:
  - **Sticky Sidebar**: Fixed sidebar scroll-off with `.lvct-tab-root` viewport sticky navigation;
  - **Compact Typography Scale**: Standardized `.font-size-10` ~ `.font-size-13` scale, reducing member card text to 10.5px / 11.5px;
  - **High-DPI & Narrow Viewport Zero Overflow**: Pinned dialog submit bar, zero overflow under 150% scaling (`853×533`) and 390px mobile viewports.

### v0.7.6 · 2026-11-01
- Multi-channel entries (`person-channels.ts`), physical business card image management with fullscreen viewer, avatar pipeline unified across roster and dashboard, and clean borderless layout.

### v0.7.5 · 2026-10-31
- Isolated live web preview (`pnpm preview:isolated`), incremental document mirror scheduler, direct SiYuan native `alias` sync, human-readable supplementary fields, and deduplicated follow-ups.

### v0.7.4 · 2026-10-31
- Document strip & cross-dialog button link repairs, cold-start `requestWorkbenchNavigation` queue, shared-org tie discovery, immediate ContextPanel cleanup on deletion, and 150% scaling sticky CTA.

### v0.7.3 · 2026-10-31
- Switched real-host transport to `fetchSyncPost`, added nested-path ancestor doc creation for SiYuan `3.8.9`, wrapped multi-block controlled sections in atomic `{{{row ... }}}` SuperBlocks, fixed detail refresh draft/tab races, and added `pnpm e2e:isolated`.

### v0.7.2 · 2026-10-31
- In-place interaction editing (`amendInteraction`), preferences & `🚫 Taboo` red lines unified into the person document facts section, removal of groundless 0–100 scores, and first-screen consolidation across Roster, Person Detail, and Home.

### v0.7.1 · 2026-10-31
- How We Met / Introducer Link (`person-origin.ts`), 30-Second Pre-Meeting Brief card, 14/30/90/180-day cadence tiers, 24-module lossless migration bundle, duplicate merge 19-step completion, directed `introducer` edge preservation, and local timezone unification.

### v0.7.0 · 2026-10-30
- Roster soft-delete trash bin drawer (`TrashDrawer.svelte`) with 30-day buffer and 1-click restore.
- Group Occasions & Gatherings Hub console (`OccasionsHubDialog.svelte`) with roster drilldown.
- 23-module lossless data migration bundle (`migration-bundle.ts`) and systemic visual overhaul.

### v0.6.58 · 2026-10-29
- Lunar calendar 30th day and Chinese New Year's Eve (12/30) adaptation to 29th; support for unknown-year `0000-MM-DD` anniversaries.
- Contact duplicate merge 10 entity stores completion (anniversaries, promises, kinships, preferences, scratchpads, itineraries, projects, cadences, lifecycle stages, aliases).
- Memory leak and timer cleanup governance; local timezone alignment; graph force-layout debouncing.

### v0.6.57 · 2026-10-29
- Multi-dimensional roster sort modes: added "By Interaction Depth" (`frequency`) and "By Date Added" (`created`).
- Anniversaries & Milestones Hub console (`AnniversariesHubDialog.svelte` & `DashboardView.svelte`) with tailored greetings and `.ics` export.

### v0.6.56 · 2026-10-29
- Unorganized contacts detection & inference engine (`domain/unorganized-tidy.ts`) deducing suggested groups and tags.
- Roster tidy drawer with 1-click batch adoption (`TidyDrawer.svelte` & `PeopleView.svelte`).

### v0.6.55 · 2026-10-29
- RFC 4180 CSV export with UTF-8 BOM (`exportContactsToCsv`) and Markdown table generator (`exportContactsToMarkdownTable`).
- Batch bar dual-channel export: 1-click `.csv` file download and 1-click Markdown table clipboard copy.

### v0.6.54 · 2026-10-29
- Project progression status lifecycle tracker (`active` ➔ `completed` ➔ `archived`) and collaborator filtering.
- Person detail project card interactive status switcher.

### v0.6.53 · 2026-10-29
- Contact detail header "Micro-Preferences Ribbon" extracting up to 4 high-priority preferences.
- Red-line taboos rendered with high-contrast alert styling for 1-second dining checks.

### v0.6.52 · 2026-10-29
- Batch update relationship lifecycle stages in roster with transition history tracking (`batchUpdatePersonLifecycleStages`).
- Batch toolbar modal supporting instant stage selection for all selected contacts.

### v0.6.51 · 2026-10-29
- Multi-dimensional cross-filtering by relationship heat levels (`heatLevel`) and saved custom views serialization.
- Roster filter drawer heat selector and dynamic condition chips.

### v0.6.50 · 2026-10-29
- Anniversary Milestones Banner & Congratulatory Flow extracting 14-day and today's milestones with N-year calculations.
- Automatic generation of tailored congratulatory greetings with 1-click pre-fill into interaction notes.

### v0.6.49 · 2026-10-29
- Mutual Reciprocity & Exchange Balance Audit comparing bilateral promises fulfillment and ledger balance.
- Dual-sided balance bar and 0–100 reciprocity index with maintenance advice.

### v0.6.48 · 2026-10-29
- Home dashboard Relationship Lifecycle Funnel Console computing maturity rates across the 5 stages.
- Interactive funnel bar with 1-click drilldown into roster filtering.

### v0.6.47 · 2026-10-29
- Network Hubs & Bridge Connectors topologic analysis identifying super-connectors and cross-domain brokers.
- Graph modal with community labels and 1-click canvas node centering.

### v0.6.46 · 2026-10-29
- Meeting & Visit Itineraries with interactive preparation checklists (documents, samples, gifts).
- 1-click "Complete & Log" pre-filling meeting notes; copy Markdown itinerary.

### v0.6.45 · 2026-10-29
- Relationship Cadence Cooling Radar & Reconnect Hub weighting VIPs and overdue days.
- Dashboard cooling alert dialog for immediate reconnection.

### v0.6.44 · 2026-10-29
- Reusable interaction note templates with 9 featured scenarios and dynamic variable inserter (`{{姓名}}`, `{{公司}}`, etc.).

### v0.6.43 · 2026-10-29
- Persona smart tag inference and quick single/batch adoption based on multi-dimensional facts.

### v0.6.42 · 2026-10-29
- Pre-Meeting Check Hub & Taboo Radar on the home dashboard.

### v0.6.41 ~ v0.5.2
For earlier release notes, please see the full [CHANGELOG](CHANGELOG.md).

</details>

---

## Install

Manual installation from GitHub Releases is currently recommended:

1. Download `package.zip` from the [latest stable Release v2026.12.34](https://github.com/xiaolv-suite/siyuan-contacts/releases/tag/v2026.12.34).
2. Extract its contents into `data/plugins/siyuan-contacts/` in your SiYuan workspace. `plugin.json` must be at that directory root.
3. Restart SiYuan and enable **Lv Contacts** under **Settings → Marketplace → Installed**.

Requires **SiYuan 3.8.5 or later**.

## 🚀 Quick Start Guide

### 3 Steps to Your First Scenario
1. **Initialize Workspace**: Click the contacts icon in the top toolbar (or search for `openWorkbench` in the command palette) to follow the 1-second setup wizard and create your dedicated notebook, native Attribute View database, and 9 essential fields.
2. **Add or Import Contacts**:
   - *Manual*: Click "New Contact" at the top of the roster to enter a name, phone, WeChat, and birthday.
   - *Batch Import*: Click "Import vCard" in the toolbar to load a phone `.vcf` export, or right-click selected card text in any note and choose "Contacts: Recognize profile".
   - *Adopt Notes*: Click "Adopt Notes" to bind existing person documents in your workspace into the database.
3. **Nurture Connections & Track Temperature**:
   - Open person details, log interactions on the conversational timeline (or pick from curated scene templates).
   - Log dietary preferences, bilateral commitments, and anniversary milestones.
   - Monitor the home dashboard for 🔥 relationship temperatures, 🎂 birthday reminders, and action follow-ups.

### ⌨️ Shortcuts & Gestures

| Action / Scenario | Shortcut / Trigger | Description & Feedback |
| :--- | :--- | :--- |
| **Open Workbench** | Command `openWorkbench` / Topbar Icon | Opens the main PRM window, automatically restoring your last active view. |
| **Capture from Note** | Command `captureFromNote` / Context Menu | Extracts attendees and insights from the current document. |
| **Focus Roster Search** | `/` or `Ctrl + F` (Mac: `⌘ + F`) | Focuses and selects the contact roster search input in People view. |
| **Navigate Roster Selection** | `↑` / `↓` | Moves keyboard selection across visible contacts (cards or table rows) in People view. |
| **Open Selected Contact** | `Enter` | Opens the detail drawer for the currently keyboard-selected contact. |
| **Close / Back** | `Esc` key | Clears search or closes the active dialog or drawer with unsaved draft protection. |
| **Graph Navigation** | `+` / `-` / `0` / `F` / `R` | `+`/`-` zoom, `0` fit canvas, `F` expand fullscreen, `R` re-layout. |
| **Mobile Drawer Gesture** | Swipe down (Swipe-to-Dismiss) | Pull down from top of scroll container with damped physics to dismiss drawer. |

### ⚙️ Core Settings & Defaults

> Workspace anchors live in `contacts-settings.json` (set during setup); view and interaction preferences live in `view-preferences.json` (updated live in Plugin Settings).

| Category | Setting | Key | Default | Impact & Purpose |
| :--- | :--- | :--- | :---: | :--- |
| **Workspace Anchor** | Contacts Notebook & Root | `notebookId` / `rootPath` | `Set on setup` | Binds the target SiYuan notebook and root folder storing contact documents and the Attribute View database. |
| **Navigation** | Default Opening View | `defaultView` | `home` | Opens `home`, `people`, `graph`, or `orgs` when launching the workbench. |
| **Navigation** | Open on Startup | `openOnStartup` | `false` | Automatically opens the contacts workbench when SiYuan launches. |
| **Roster Display** | Default Roster View | `peopleView` | `card` | Displays contacts as `card` (card grid) or `table` (compact table). |
| **Roster Display** | Default Sort Order | `peopleSort` | `name` | Supports 8 sort modes: `name`, `group`, `birthday`, `recent`, `frequency`, `created`, `updated`, `stale`. |
| **Roster Display** | Pin Starred First | `pinStarredFirst` | `false` | Pins starred contacts at the top of the roster regardless of active sort order. |
| **Detail Layout** | Auto-Sort Populated Sections | `autoSortPopulatedSections` | `true` | Places populated profile sections first in the Full Profile tab while tucking empty sections at the bottom. |
| **Privacy** | Privacy Shield | `privacyShieldEnabled` | `false` | Masks phone, WeChat, and email by default; click to temporarily reveal for 5 seconds. |
| **Reminders** | Birthday / Stale / Grace Days | `birthdayWindowDays` / `staleThresholdDays` / `reminderGraceDays` | `30` / `30` / `14` | Configures birthday lookahead, cooling threshold, and new-contact grace period (0–365 days). |
| **Graph & AI** | Default Graph Mode & AI | `graphMode` / `aiEnabled` | `relations` / `true` | Chooses `relations` or `native` document graph mode and toggles AI-assisted features. |

### ❓ Frequently Asked Questions (FAQ)

- **Q: Where is my data stored and how do I back it up?**
  - **A**: All data is stored 100% locally in your SiYuan workspace. To migrate or backup, go to **Settings → Data & Fields → Export Center** and click **Export Migration Bundle (.zip)**. On your new device, click **Import Migration Bundle** to restore all 24 modules losslessly with current-first merge.
- **Q: Will Lunar New Year's Eve (12/30) birthdays be missed in short years?**
  - **A**: No. Lv Contacts includes a Chinese calendar dual-track engine that automatically shifts 12/30 to 12/29 when a year only has 29 days in the 12th lunar month, ensuring celebrations are never missed.
- **Q: Why does the exported CSV open cleanly without mojibake in Excel?**
  - **A**: All CSV exports include an authentic UTF-8 BOM (`\uFEFF`) signature, allowing Windows Excel and WPS Office to detect the character encoding without garbled text.

## Data and Privacy

- **Local-First Storage**: Person documents, notes, and the contact database live inside your SiYuan workspace (`data/storage/petal/siyuan-contacts/`). Zero telemetry or analytics SDKs.
- **Cross-Device Snapshot Vault (`lvSnapshotVault`)**: Optional per-device disaster recovery shards are written under `/data/storage/petal/xiaolv-suite/vault/devices/<deviceId>/` (`manifest.json` + `siyuan-contacts.lvsnap.gz`), automatically stripping secrets and never overwriting non-empty snapshots from an empty store.
- **Unified AI Privacy Gate (`lvAiGate`)**: AI analysis runs only upon explicit user action after preflight destination confirmation. Enabling "SiYuan Built-in AI Only" (`aiSiyuanOnly`) or revoking shared-key permissions in Lv Compass hard-blocks external AI endpoints.
- **Offline Map Display Boundary**: The map defaults to city-level (city/province only); district-level only formats structured districts; "Precise points · this device only" reads locally stored manual GCJ-02 picks for home/work in the currently selected city and projects a local same-address aggregate panel without automatic geocoding, network tiles, AMap JS SDK, street addresses, raw text, or coordinate numbers in offline mode. The level is local UI-only state (never written to contacts, persisted, exported, backed up or synced), and copied visit lists, itinerary notes and city topic sync remain city-level.
- **Optional Online Base Map Boundary**: The optional AMap JS API 2.0 online base map is off by default and every visit starts on the offline schematic map with no AMap script preloaded; the map settings area shows only a one-line status summary (Not configured / Off / Loading… / On / Fell back offline) with Enable/Disable and Configure actions, while full disclosures and Key fields live in a settings dialog. Enabling it requires an explicit user action plus a user-supplied online base map Key (Web-side JS API Key; security code optional when required by keys issued after 2021-12-02); no AMap script or network request is made before saving. **While the online base map is active, the "Precise points · this device only" layer is disabled (offline only), and precise-point coordinates are never handed to the AMap JS SDK or rendered as online precise markers; turning the online base map off restores the layer.** The key is stored only in this device's localStorage, never in preferences, exports, backups, migration bundles, or cloud sync; replacing the Key does not silently carry over the old security code (it is cleared by default and must be re-entered for the new Key); clearing the local Key requires a second confirmation. Online mode loads only the official JS API 2.0 and base map for local markers, calls no geocoding/inputtips/directions/search/static-map services, and sends no contact names, phones, notes, or full addresses to AMap. Personal developer quota is limited; commercial use requires your own AMap authorization. Map Logo/copyright and approval number follow the AMap base map; load failures/timeouts automatically fall back to the offline schematic map with categorized hints and never loop retries.
- **Two Different Keys**: the **online base map Key (Web-side JS API Key)** is configured in Contacts → Map → AMap online base map → Configure and uses its own device keys `lvct:amap-js-key:v1` / `lvct:amap-js-security-code:v1`; the **address search Key (Web service Key)** is configured in Settings → General and uses its own device key `lvct:amap-web-key:v1`. Both places point to each other and state that the two Keys are not interchangeable — do not mix them up.

## Little Donkey Plugin Series

Each plugin is maintained independently and shares the unified **Lv Compass & Quick Action Dock**, `lvNotify`, Block Assistant (`Alt+B`), and cross-device Vault:

| Plugin | Core Purpose | Repository |
| :--- | :--- | :--- |
| **Lv Check-in (小驴打卡)** | Local-first habit tracking, countdowns, and yearly heatmaps | [`siyuan-checkin`](https://github.com/xiaolv-suite/siyuan-checkin) |
| **Lv Home (小驴管家)** | 1-to-1 `.sy` household archive, expiry alerts, and LifeLog sync | [`siyuan-home`](https://github.com/xiaolv-suite/siyuan-home) |
| **Lv Contacts (小驴人脉)** | One-person-one-doc PRM, offline China map, and pre-meeting briefs | [`siyuan-contacts`](https://github.com/xiaolv-suite/siyuan-contacts) |
| **Lv Glean (小驴拾遗)** | Deep reading library, grounded library Q&A, and 4 academic citations | [`siyuan-glean`](https://github.com/xiaolv-suite/siyuan-glean) |
| **Lv Cards (小驴闪卡)** | Native FSRS flashcards, SiYuan 3.9 V2 compatibility, and authoring studio | [`siyuan-lv-cards`](https://github.com/xiaolv-suite/siyuan-lv-cards) |
| **Lv Exam (小驴考试)** | Timed mock exams, targeted wrongbook drills, and A4 dual-column printing | [`siyuan-exam`](https://github.com/xiaolv-suite/siyuan-exam) |
| **Lv Common (小驴常用)** | Native block snippets, dynamic variable forms, and safe clipboard history | [`xiaolv-common`](https://github.com/xiaolv-suite/xiaolv-common) |
| **Lv Speed Switch (小驴雷切)** | Instant tab switcher, sequential snippet stack, snippet lab, and FAB | [`siyuan-speed-switch`](https://github.com/xiaolv-suite/siyuan-speed-switch) |

## Development

Requires Node.js 24+ and pnpm 12.x.
Standard checks: `pnpm check`, `pnpm test`, `pnpm test:ui`, `pnpm test:ui:mobile`, `pnpm test:ui:host`, `pnpm build`, `pnpm check:release`.

[MIT License](LICENSE)

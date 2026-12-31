<div align="center">

<img src="icon.png" width="88" alt="Lv Contacts Logo" />

# Lv Contacts (小驴人脉)

[![CI](https://github.com/xiaolv-suite/siyuan-contacts/actions/workflows/ci.yml/badge.svg)](https://github.com/xiaolv-suite/siyuan-contacts/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xiaolv-suite/siyuan-contacts)](https://github.com/xiaolv-suite/siyuan-contacts/releases)
[![Docs](https://img.shields.io/badge/Docs-docs.68298100.xyz-5e59cb)](https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![SiYuan](https://img.shields.io/badge/SiYuan-%3E%3D%203.8.5-blue)

**Manage people, relationships, organizations, and milestones in SiYuan: person records are documents backed by a native SiYuan database.**

**Latest stable release: v2026.12.72** · [📖 Official Docs](https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇) · [Download and install](https://github.com/xiaolv-suite/siyuan-contacts/releases/tag/v2026.12.70) · [Open an issue](https://github.com/xiaolv-suite/siyuan-contacts/issues)

**MCP Integration**: [Xiaolv SiYuan Suite — Unified 7-Plugin MCP Spec & Integration Guide](https://github.com/xiaolv-suite/xiaolv-ecosystem-workspace/blob/master/docs/MCP-GUIDE.md)

English | [简体中文](README.md)

<br/>

<img src="preview.png" alt="Lv Contacts Preview" width="880" />

</div>

---

## 🚀 What's New in v2026.12.72 (T-W2-16 fetch timeouts / lv-ial+lv-http Phase 2, T-W3-03 deterministic zip tail, T-W2-17 kernel-readonly thin adapters and 12.72 sync-kit)

> This 2026.12.72 unified release for Lv Contacts completes T-W2-16 default fetch timeouts in API transports and Phase 2 adoption of shared `lv-ial`/`lv-http` projections, the T-W3-03 `repro:audit` double-build audit tail, T-W2-17 wave2 thin `kernel-readonly`/GH6 adapters, T-W2-13 keyed `{#each}` cleanup, the graph-timeline cross-year fix and T-W4-02 `ecosystem-reliability` sharded sync-kit (lock generated=55). User raw Markdown, schema, data model, budget thresholds, lv-kit managed content and tracked `package.zip.sha256` are unchanged.

- **T-W2-16 fetch timeouts / Phase 2 (PR #134/#136)**: `createHttpKernelTransport` in `assets` / `map-asset` / `client` adds a default `AbortController` timeout and aborts the underlying fetch; shared `lv-http` / `lv-ial` / `lv-pinyin` / `lv-kernel-readonly` projections adopted; API transports plus `doc-section` / `flashcards` / `pre-meeting-brief` now use shared IAL/HTTP primitives.
- **T-W2-17 wave2 (PR #137)**: local `kernel-readonly` transport and GH6/3.8 host adapters become thin adapters over shared lv-kit projections, keeping export names, transport shapes and error wording.
- **T-W3-03 deterministic zip tail (PR #135)**: adds `scripts/reproducible-build-audit.cjs` (two production builds compared across `dist/index.js` / `dist/index.css` / `package.zip`), `pnpm run repro:audit` and CI wiring, plus `tests/wave5-deterministic-zip.test.mjs`.
- **T-W2-13 / graph timeline (PR #131/#132)**: all 59 unkeyed `{#each}` sites now use stable keys with a static guard; the graph timeline cross-year boundary follows node dates and accepts injected `now`.
- **T-W4-02 / T-W2-12 / T-W3-11 / T-W4-07**: `ecosystem-reliability` split into 5 shards + helpers + thin shim (lock generated=55, sourceCommit `2397956b`); T-W2-12 sync-safe is a shared ecosystem feature (no repo-local change); WP2 A-class cleanup follows the ecosystem baseline (no new whitelist entries); root API-contract baselines, `--live`/`--compare-schema` reports and offline network guard (PR #85/#86/#87) are part of the 12.72 ecosystem baseline.
- **Local build (2027-01-01, Windows, v2026.12.72 release prep)**: `dist/index.js` 2,238,604 B (gzip 684,933 B; ratchet 721,162 B / hard 760,000 B), `dist/index.css` 570,794 B, `dist/kernel.js` 91,817 B, `dist/plugin.json` 2,728 B (version 2026.12.72), `package.zip` 2,851,460 B / SHA-256 `06058938fc36a9b5401b25a1afda5e689aee366d8118d8ac7cfa8750e7a77188` (local Windows snapshot; tracked `package.zip.sha256` keeps the latest main value until Linux Release writeback).
- **Verification**: `pnpm check`, `pnpm test:unit`, `pnpm test:ecosystem:reliability`, `pnpm build`, `pnpm check:bundle`, `pnpm run repro:audit`, `node scripts/check-release.mjs`, `node scripts/check-redlines.mjs`, `pnpm audit:tokens`, `pnpm test:ui`, `pnpm test:ui:mobile`, `pnpm test:axe` are verified by PR CI; artifact sizes/digests follow the actual `v2026.12.72` tag CI Release (no budget/baseline/sidecar changes, no unpublished hashes pre-written).

<details>
<summary>📜 Historical Release Notes Summary (click to expand / collapse)</summary>

- **v2026.12.71**: W5-B3 P3-2a–2g sharedSlots migration (55 keys) and 12.71 Stage B sync-kit (PR #128).
- **v2026.12.70**: W5-B2 Path C round-3 dedupe (libs reuse main-bundle `lv-ai-gate` sharedSlots, PR #124), compass-daily chunk and Stage B sync-kit (PR #125).
- **v2026.12.69**: W5-B3 sharedSlots migration (P1 canonical registry + P2 three waves) and Stage B sync-kit (PR #121).
- **v2026.12.67**: microkernel version injection & runtime dedupe, settings a11y and Stage B shared base (PR #113).
- **v2026.12.66**: microkernel shim, axe-core accessibility audit and Stage B Doctor feedback loop (PR #108/#109/#110).
- **v2026.12.65**: README MCP interlinks, v12.64 provenance SHA typo fix and Stage B compass dock order fix (PR #104/#105).
- **v2026.12.64**: mobile 44px compact pills, `siyuan-contacts-chunk-*` DOM id prefix and Stage B lv-kit 44px sync (PR #99/#100/#101); v12.64 receipt provenance SHA typo corrected (corrected to measured `…d442…`).
- **v2026.12.63**: emergency hotfix — chunk registry keys migrated to the dedicated `siyuan-contacts:*` namespace, fixing workspace/graph/org load failures from bare `__lvChunks` `libs/hub/settings` collisions with Lv Cards/Exam/Glean; adds cross-plugin regression tests.
- **v2026.12.62**: Wave 4 — adds the `__lvContactsShared` shared domain and `chunks/libs` two-layer IIFE dedupe; `siyuan` 1.2.7→1.3.0 and `npm-run-all2@^9.1.0`; MCP write tokens/rollback persisted across restarts; Stage A0/B 42-entry lv-kit sync (Compass main area defaults to show-all/tabbed, compact quick-note capsules).
- **v2026.12.61**: Wave 3 — `PersonDetail` split into 8 subviews with `RequestScope`; `src/index.scss` deduped by −26.48% (non-kit `!important` 696→664); vCard `rawExt`/ICS VALARM, MCP write state persisted across restarts, MiniRelationRadar mobile 44px; deterministic jszip packaging and Wave 3 Stage B 42 lv-kit lock entries.
- **v2026.12.60**: Wave 2 36-entry shared base / 6 core primitives with `check-redlines`; Svelte/shared runtime externalization and `settings`/`data-io`/`hub` low-frequency chunks; one-click demo roster creation/clearance; shared `isImeComposing` and `core/lv-lunar` single source.
- **v2026.12.57 (2026-12-29)**: merge snapshots / rollback / 7-day undo, explicit channel corruption recovery, 1933/2060 lunar table fix (60 days), and lv-kit 2026.12.57 sync plus the `check-redlines` gate; user Markdown, schema, data model and budget JSON unchanged.
- **v2026.12.56 (2026-12-29)**: vCard/ICS interop fixes (TEL URI `tel:` normalization, UTF-8 byte-aware ICS line folding and per-item CATEGORIES escaping, vCard ORG/ADR escaped-semicolon splitting and multi-TEL round-trips, lone CR escaping) and mobile add-contact `+` button accessibility; user Markdown, data model and budget JSON unchanged.
- **v2026.12.55 (2026-12-29)**: Streamlined Profile Part 2 — core full-profile modules by default with low-frequency modules tucked into "More details", plus optional note key-point extraction that writes only individually confirmed candidates; user Markdown, data model and budget JSON unchanged.
- **v2026.12.54 (2026-12-28)**: Unified 8-plugin release for Lv Contacts: default-off `lv_contacts_write` controlled MCP write PoC, contact channels & multi-phone, overview redesign, streamlined add/edit first screens, global settings search, Dependabot maintenance and full bare-Chinese cleanup (367→0); user Markdown, data model and budget JSON unchanged.
- **v2026.12.52 (2026-12-28)**: Maintenance & debt-reduction release for Lv Contacts: 266 bare-Chinese strings across 7 high-frequency UI components migrated to bilingual i18n entries (static scan 633→367); Dependabot Actions upgrade merged; user Markdown, data model and budget JSON unchanged.
- **v2026.12.51 (2026-12-28)**: Unified 8-plugin release for Lv Contacts: mobile 390px walkthrough fixes, read-only `lv_contacts` kernel MCP, C3 i18n cleanup (548 strings across three modules) and shared kit hardening.
- **v2026.12.48 (2026-12-27)**: Unified Track 0 close-out patch for Lv Contacts: syncs the lv-kit 2026.12.48 shared base (slimmer notice kit, dynamic `getDoc()`, `lv-kernel-mcp.ts` wrapper); no functional, interaction or data-model changes.
- **v2026.12.47 (2026-12-26)**: Wave 5 UI modernization E1+E2+E3 (home action cards/anniversaries/pre-meeting brief, compact contacts first screen + combined graph export/mobile folding, complete person profile without duplicate IDs/linear icons/lazy org page) plus 5 independent final-review edge fixes.
- **v2026.12.46 (2026-12-26)**: Wave 4 D1 UX loop + D2 architecture slimming (offline map/low-frequency chunks, MCP headless blocking, 20 data-sovereignty items) plus real-kernel walkthrough/visual fixes and 3 P1/3 P2 final-review fixes.
- **v2026.12.45 (2026-12-25)**: Small hotfix for 5 real defects in 12.44 (AddPersonDialog invalid nesting, stable CaptureDialog docId/itemId, PersonDetail quick-record copy/save, popover viewport clamping, 390px org-member card wrapping).
- **v2026.12.44 (2026-12-25)**: Three-wave UX deepening (data safety, graph & quick-record loop, data-health center & org upgrades) + 11 isolated real-kernel walkthrough fixes; 22 low-frequency dialogs/drawers moved into the `contacts-lowfreq` lazy chunk, shrinking the main bundle by about 81.3 KB vs v2026.12.43.
- **v2026.12.43 (2026-12-25)**: Wave 1 core UX: editable relation edges (type/closeness/introducer/note stored in sidecar JSON without changing the AV structure) and a top path-finding bar (1/2/3 hops, relation chips, evidence jumps); duplicate merges preserve relation edge metadata; user Markdown, data model, budget JSON and shared kit unchanged.
- **v2026.12.42 (2026-12-25)**: unified eight-plugin maintenance patch: version numbers and release documentation baseline bumped to 2026.12.42; no functional, interaction, styling, data-model or budget changes; user Markdown, data model, budget JSON and shared kit unchanged.
- **v2026.12.41 (2026-12-25)**: unified eight-plugin maintenance release: version numbers and release documentation baseline bumped to 2026.12.41; no functional, interaction, styling, data-model or budget changes; user Markdown, data model, budget JSON and shared kit unchanged.
- **v2026.12.40 (2026-12-24)**: City assistant search/contact-card accessibility, annual activity heatmap fluid layout and ARIA grid keyboard navigation, compact-mode readability and density-toggle state, mobile channel-entry two-row grid with 44px touch targets, and i18n main-flow passthrough fixes; no shared-base changes, user Markdown, data model, budget JSON and shared kit untouched.
- **v2026.12.39 (2026-12-24)**: Quick-record dirty-draft guard, home count consistency and expanded English flow — closing a quick-record dialog with an unsaved draft uses the close guard with a three-way choice (Cancel/Esc/outer X/overlay) and blocks close while saving; the home view shows empty-directory guidance at 0 contacts and aligns to-contact/to-greet card titles, numbers and clicked lists to one source; main-flow copy, filters, quick-record and detail views expand English coverage; no shared-base changes, user Markdown, data model, budget JSON and shared kit untouched.
- **v2026.12.38 (2026-12-24)**: Compact-card keyboard access, initial focus for add/edit and Enter submit — the compact-card name area becomes a focusable detail button (`lvct-person-card__compact-open`) with `:focus-visible` styling; add-contact focuses the name input and edit-contact focuses the phone input after lazy loading, while plain Enter submits and protects IME/composition keys/dropdowns; no shared-base changes, user Markdown, data model, budget JSON and shared kit untouched.
- **v2026.12.37 (2026-12-23)**: Shared base AI security hardening, legacy zero-out and release workflow close-out — explicit/shared API keys must pass the authorized source allowlist, errors are redacted without echoing raw model output, AI wait overlays use unique per-instance ids, clean only their own stack layer and support initial focus and focus-trap restore; all 8 former legacy chunks are rebuilt from TypeScript (`legacyPatches: []`), `lv-kit-compass` aligns B-02 (hide only, no click-through) and fixes 51 stray C-08 parentheses, `lv-kit-capture` escapes title/data-doc-id and whitelists upload extensions; all 8 `release.yml` files switch to the org `reusable-plugin-release` template with dry-run validation; user Markdown, data model, budget JSON and shared kit unchanged.
- **v2026.12.36 (2026-12-22)**: Shared base batch 0 security hotfix and release-gate close-out — vault cross-year combined backups/quarantine/fail-closed, reconcile empty-shell batching and SQL fail-closed, Block Assistant 3.9 encrypted-notebook fail-closed/read-only/attribute preservation/formatting rollback, AI official-ID whitelist/cache source isolation/fail-closed secret writes/Tier2 allowedHosts/URL private-network redirect path validation/public-pool expectedOrigin egress binding, native/third-party `#message` snackbars stay visible while the notice center archives silently, and release-gate files-schema budget rules; user Markdown, data model, budget JSON and shared kit unchanged.

- **v2026.12.34 (2026-12-21)**: accessibility & motion close-out — 44px touch targets, selection-popover/mobile-sheet entrance motion and reduced-motion, AA text contrast across 32 files, 10 bare-Chinese strings migrated to bilingual keys; user Markdown, data model, budget JSON and shared kit unchanged.
- **v2026.12.33.1**: strict address city parsing and self-repair (`locations.resident` is the sole authority; organizations/tags never infer cities) and the independent multi-value Occupations & Skills field (`custom-lv-occupations`, 321-entry dictionary) with the add-person form grouping.
- **v2026.12.33**: mobile spacing & density spec v1 batch 1 (first-screen contacts 1.6→4, person detail −130px+, real 44px hit targets; ≤640px only).
- **v2026.12.32**: shared KIT P1 batch (top-bar entry allowlist/restore, bridge & check-in reconciliation, source-aware AI routing and secret boundary, streaming reader release, explicit install lifecycle, snackbar/external-popup convergence) plus Contacts UI regression fixes.
- **v2026.12.31**: shared KIT-02 lossless snapshot/DR; P1 fixes CT-02 non-UI i18n, CT-03 unified check-in reconciliation, CT-04 whole-doc detection via API, CT-05 unified Amap channel for map links.
- **v2026.12.30**: home/first-screen reflow and map console collapsed by default on desktop; ≥12px type floor and weak-hint contrast ≥4.5:1; 125 missing i18n keys backfilled with a static gate; shared kit B "modern cards" and 44px controls.
- **v2026.12.29**: Q-wave UX fixes: layer-token convergence (dynamic cap 1349), mobile ≥12px & 44px touch floor, dismissible drag-to-parse hint with focus return, cross-chunk Esc-scope singleton; Wave1 K-03~K-06 sync and read-only Linux zip preflight.
- **v2026.12.28**: shared lv-kit K-01 zero-behavior notice-kit slimming and K-02 Compass `lv-kit-capture.js` lazy chunk, with release-gate whitelist alignment.
- **v2026.12.22**: mobile map first screen consolidated into the "Layers & Base Map" drawer; full map i18n (+200 keys per locale, parity 2061); Key setup guidance with no auto links; 390px graph horizontal overflow fixed.
- **v2026.12.21**: keyboard-safe confirms (danger confirm focuses Cancel); honest "complete all today's tasks" copy and receipt; notice/search/quick-actions/settings/recovery checks and result panel; honest AI copy and block-assistant fixes; Contacts mobile 44px touch and bottom safe area.
- **v2026.12.19.1**: offline map content enhancements (1 person = 1 primary anchor, optional role layers, three-level privacy display, two-way linkage) and optional AMap JS API 2.0 online base map (off by default; key only in local localStorage).
- **v2026.12.19**: opt-in occasion sync with the Sync & Reminders card (D6); least-privilege bridge gates (M-02); single-writer person facts under the doc lock and quick record (M-12/D4).
- **v2026.12.18**: data-safety closeout: large-library retest (RM1), fail-closed write admission (RM2), migration snapshot/rollback (RM3), organization sync (RM4), test wiring (RM5), media resources (RM6) and GH3/GH5 base sync.
- **v2026.12.17**: ecosystem stable release: EN-wire probes/snapshots/encryption banner, low-frequency UI lazy chunks (main bundle −332KB), mobile `dvh` and 44px touch, four locale outputs with `zh_CN`/`en_US` aliases.
- **v2026.12.14**: Wave 1 close-out: ordered undo rollback, visible background-sync failures (FUNC-17), shared 3.9 encrypted-notebook guard, profile right-column folding (UI-12), 3.8 AI endpoint fallback hardening.
- **v2026.12.3**: ecosystem hotfix — cross-version `lv-kit` style isolation and Compass self-healing.
- **v2026.12.2**: ecosystem Wave 1B — birth-date codec, data-sovereignty backfill, section rebuild and minimalist notices.
- **v2026.12.1**: ecosystem Wave 1A hardening — non-forgeable bridge proof, re-entrant cross-window mutex and empty-diary cleanup wizard.
- **v2026.12.0**: safety hemostasis and kit consistency — fail-closed notebook probe and block/selection/diary hardening.
- **v2026.11.1**: v4.1 CalVer milestone — frequent-region pinning, same-city/hometown entries, P1 safety closure, incremental relation graph and mobile icebreaker cards.
- **v0.7.21**: v4.0.1 kit disk persistence, Block Assistant superblock card maker and top toolbar polish.
- **v0.7.20**: v4.0 bundle slimming (`cytoscape` and 3,237 districts externalized, main bundle −604 KiB), three UX upgrades and SQL fail-closed follow-ups.
- **v0.7.19**: v3.1 cross-plugin interop closure, kit Plan B Block Assistant and Android/desktop-mirror fixes.
- **v0.7.18**: clarity UI overhaul and offline contact map Phase 1, full-element multi-dimensional search, 3,237 districts/counties and kit v210 polish.
- **v0.7.17**: kit v200 slimming and native Compass icon, cross-machine snapshot vault, read-only rebuild, AI privacy gate and mobile 2×2 quick cards.
- **v0.7.16**: Graphite Mist UI overhaul, trash batch-delete protection, IME and cross-tab draft safety hardening.
- **v0.7.15**: ecosystem reconstruction milestone (palette and WCAG AA contrast, duplicate-person merge, lunar birthdays, province/city/district picker, four-level folded diary area).
- **v0.7.14 ~ v0.5.2**: O(1) doc switching and self-healing, Compass debounce and LifeLog photo stream / atomic multi-block undo, native asset-picker avatars and document-tree menus on SiYuan 3.8.10+, mobile exit flow and migration to the xiaolv-suite organization; plus native 3.8.10+ adaptations, IME-safe search/input handlers, keyboard activation, and responsive/visual polish (full notes in CHANGELOG).

> 📌 Full history: [CHANGELOG.md](./CHANGELOG.md).

</details>

![Live Demo](assets/demo-siyuan-contacts.webp)

> 📺 Full interactive guides & HD video walkthroughs: [Lv Contacts Official Docs](https://docs.68298100.xyz/30-人脉/30.1-人脉-介绍篇) · [Ecosystem Integration Guide](https://docs.68298100.xyz/40-插件联动指南)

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

---

## Install

Manual installation from GitHub Releases is currently recommended:

1. Download `package.zip` from the [latest stable Release v2026.12.64](https://github.com/xiaolv-suite/siyuan-contacts/releases/tag/v2026.12.64).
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

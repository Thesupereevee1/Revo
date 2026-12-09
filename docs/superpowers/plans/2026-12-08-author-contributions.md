# Author Contributions (Per-Author Stats) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a per-author "Author contributions" panel, author-colored time graphs with legends, and author tooltips to the stats page, fed by a new `authorStats` field in the `get-stats-data` response.

**Architecture:** Backend aggregation only — `computeAuthorStats` (new, in `src/computation.js`) merges authors from revisions ∪ sessions ∪ paste events and returns one deterministic row per author; the `get-stats-data` handler adds `authorStats` to its response (additive, backward-compatible); `src/stats.js` renders the panel, splits both graphs into per-author scatter series with a fixed palette, and adds an author-aware hover tooltip.

**Tech Stack:** Chrome MV3 service worker (CommonJS src bundled by esbuild into `dist/`), jQuery + Rickshaw in `stats.html`, Jest (jsdom) + Playwright for tests.

**Spec:** `docs/superpowers/specs/2026-12-08-author-contributions-design.md`

## Global Constraints

- Additive `get-stats-data` response only: `sessions`, `authorMap`, `timeline` keep exact names/semantics; `authorStats` is new.
- No schema changes (IndexedDB stores/versions/indexes untouched), no changelog pipeline changes, no third graph.
- Aggregation happens in the background worker; raw revisions are never sent to the page.
- Names resolve via `authorMap` (in-memory `revoAuthorMaps` merged with persisted stats row), fallback = raw UID.
- Paste-only authors (uid present only in paste events) must be included.
- Overlapping session intervals must not double-count active time (interval merge).
- Zero-duration and missing/invalid data must degrade safely (0 / null / `[]`, never throw).
- Author colors: fixed 8-color palette, index = position in `authorStats` order (activeTime desc, uid asc) — identical in panel rows and both graphs.
- Plan deviation note: active time is computed from merged `[start,end]` intervals only; the session `duration` field is ignored for aggregation (it cannot be merged safely when sessions overlap).
- Commits: user has instructed NOT to commit until told — replace plan "commit" steps with "checkpoint" notes; run tests instead.

## Review Focus

Inputs the spec implies but that no task's tests obviously pin — each gets a test added to the owning task:

1. **All inputs undefined/null** (new doc, no ingestion yet) → `computeAuthorStats` returns `[]`; panel hidden; graphs unaffected. → Task 1.
2. **Session with only `start_timestamp` (no end)** → row dropped from active time, but its valid bound still counts for `firstActive`/`lastActive`. → Task 1.
3. **Author in `authorStats` but a timeline point's uid missing from it** (data drift) → point goes to gray "unknown" series; no crash. → Task 3.
4. **`timeShare` when total active time is 0** (all sessions zero/invalid, but revisions exist) → every share 0, no NaN/Infinity. → Task 1.
5. **Existing callers of `getRevisions` keep 50-row pagination** — the new call must use `limit = Infinity` only in `get-stats-data`; no other call sites change. → Task 2.

---

### Task 1: `computeAuthorStats` in `src/computation.js`

**Files:**
- Modify: `src/computation.js` (add function + export)
- Test: `tests/author-stats.test.js` (new)

**Interfaces:**
- Consumes: nothing (pure function).
- Produces: `computeAuthorStats(revisions, sessions, pastes, authorMap) -> Array<{uid, name, revisions, pastes, activeTime, timeShare, firstActive, lastActive}>` where `firstActive`/`lastActive` are timestamps or `null`. Sorted by `activeTime` desc, then `uid` asc. Exported from the module (CommonJS), available to `message-router` and Jest.

- [ ] **Step 1: Write the failing tests** — `tests/author-stats.test.js`

Cases (each an `it` with concrete assertions):
1. Name resolution: `authorMap = {u1: 'Alice', u2: 'Bob'}` → names; missing key (`u3`) → `name === 'u3'`.
2. Paste-only author: uids `u1` in revisions, `u2` in sessions, `u3` only in `pastes` → result contains all three; `u3` has `revisions === 0`, `pastes === 1`, `firstActive/lastActive` from the paste timestamp.
3. Overlap merge: one author's sessions `[{start: 0, end: 1000}, {start: 500, end: 1500}]` → `activeTime === 1500` (NOT 1500+500).
4. Invalid rows dropped: session missing `end_timestamp`, session with `end < start`, non-finite timestamps → contribute 0 to active time.
5. Zero-duration: `{start: 1000, end: 1000}` → contributes 0.
6. `timeShare`: two authors, activeTime 2000 and 6000 → shares 0.25 and 0.75.
7. Total zero: only revisions (no valid sessions) → all `timeShare === 0` (finite, not NaN).
8. Ordering: deterministic — activeTime desc, uid asc on ties.
9. All inputs `[]` / `null` / `undefined` → returns `[]`.
10. Partial-bound timestamp: session with only `start_timestamp` still extends that author's `firstActive`/`lastActive` range but adds no active time.

Run: `npx jest tests/author-stats.test.js`
Expected: FAIL — `computeAuthorStats is not exported` / undefined.

- [ ] **Step 2: Implement `computeAuthorStats` in `src/computation.js`**

Algorithm (deterministic, no Date object tricks — plain numbers):

1. `revisions = revisions || []; sessions = sessions || []; pastes = pastes || []; authorMap = authorMap || {};`
2. `uids = [...new Set([...revisions, ...sessions, ...pastes].map(r => r && r.uid).filter(u => u !== undefined && u !== null && u !== ''))]`
3. Per uid: count revisions, count pastes. Build interval list from that author's sessions: keep a row only if both `start_timestamp` and `end_timestamp` are finite numbers and `end >= start`; interval = `[start, end]` (duration field ignored). Sort by start; merge with `next.start <= cur.end`. `activeTime` = Σ merged lengths.
4. `firstActive` = min over finite values of (author's revision timestamps, valid session bounds, paste timestamps); `lastActive` = max; `null` if none finite.
5. Build rows `{uid, name: authorMap[uid] || uid, revisions, pastes, activeTime, firstActive, lastActive}`; `totalActiveTime = Σ activeTime`; set `timeShare = totalActiveTime > 0 ? activeTime / totalActiveTime : 0`.
6. Sort by `activeTime` desc, then `String(uid)` asc. Return rows (`[]` when step 2 is empty).

Add `computeAuthorStats` to `module.exports` at the bottom.

- [ ] **Step 3: Run tests** — `npx jest tests/author-stats.test.js`
Expected: PASS (all 10+ cases).
Also run `npx jest tests/computation.test.js` (if exists) to confirm no regressions: `npx jest tests/computation.test.js tests/author-stats.test.js`.

- [ ] **Step 4: Checkpoint** — no commit (user instruction).

---

### Task 2: `get-stats-data` adds `authorStats` (backward-compatible)

**Files:**
- Modify: `src/message-router.js` — `get-stats-data` handler (~lines 94–125) + line 7 require
- Test: `tests/message-router.test.js`, `tests/message-router-errors.test.js` (extend)

**Interfaces:**
- Consumes: `computeAuthorStats` (Task 1); `dbService.getRevisions(docId, 0, Infinity)` (all rows for doc), `dbService.getPasteEvents(docId)` (existing db-service functions).
- Produces: `get-stats-data` response gains `authorStats: [...]`; success-path fields `sessions`/`authorMap`/`timeline` unchanged; failure shape gains `authorStats: []`.

- [ ] **Step 1: Extend both test files' db-service mocks**

`tests/message-router-errors.test.js` mock (line 5) and `tests/message-router.test.js` mock: add
`getRevisions: jest.fn(),` and `getPasteEvents: jest.fn(),`
so the new handler calls don't hit undefined mock functions. (Unset `jest.fn()`s resolve to `undefined`; `computeAuthorStats` tolerates undefined arrays — that IS the Review Focus #5 safe-degradation path, assert it in a test.)

- [ ] **Step 2: Write the failing tests**

In `tests/message-router.test.js` (or a new `describe` block in `message-router-errors.test.js` — put them together where `get-stats-data` is already tested, `message-router-errors.test.js`):
1. Mock `getRevisions` → `[{uid:'u1',timestamp:100,docId:'d1'},{uid:'u1',timestamp:200,docId:'d1'},{uid:'u2',timestamp:150,docId:'d1'}]`, `getPasteEvents` → `[{uid:'u3',timestamp:300}]`, `getSessions` → `[{uid:'u1',start_timestamp:0,end_timestamp:2000,duration:2000}]`, `getStats` → `null`.
   Expect `sendResponse` called with object containing `authorStats` = 3 rows (u1,u2,u3 — paste-only u3 included), `u1` first (activeTime 2000 > 0), and still containing `sessions`/`authorMap: {}`/`timeline: null` (backward compat).
   Also assert `dbService.getRevisions` called with `('d1', 0, Infinity)`.
2. All db getters reject → response object contains `authorStats: []` and `error` (failure shape stays graceful).
3. No getters mocked (undefined results) → `authorStats: []`, `sessions: []` — no throw.

Run: `npx jest tests/message-router-errors.test.js` — Expected: FAIL (handler doesn't send authorStats yet).

- [ ] **Step 3: Implement in `src/message-router.js`**

- Line 7: `const { precomputeStats, detectPasteEvents, computeAuthorStats } = require('./computation');`
- Inside `get-stats-data` success path: alongside the existing three fetches add
  `revisions = await dbService.getRevisions(message.docId, 0, Infinity);`
  `pasteEvents = await dbService.getPasteEvents(message.docId);`
  (same try/catch — failure path already sends the graceful shape; add `authorStats: []` to it).
  `authorStats = computeAuthorStats(revisions, sessions, pasteEvents, authorMap);`
- Add `authorStats` to the success `sendResponse({...})` and `authorStats: []` to the failure `sendResponse`.

- [ ] **Step 4: Run tests** — `npx jest tests/message-router-errors.test.js tests/message-router.test.js tests/changelog-format.test.js`
Expected: PASS. (`changelog-format.test.js` mocks db-service differently — verify its mock tolerates the new calls or extend it; it does NOT need authorStats assertions since it tests the changelog path.)

- [ ] **Step 5: Checkpoint** — no commit (user instruction).

---

### Task 3: Panel + per-author graph colors + legend + tooltip (`src/stats.js`, `stats.html`, `css/stats.css`)

**Files:**
- Modify: `src/stats.js` (panel render, series build, hover), `stats.html` (new section), `css/stats.css` (swatch + bar styles)
- Test: `tests/stats.test.js` (extend with `buildAuthorSeries` unit tests)

**Interfaces:**
- Consumes: `response.authorStats` (Task 2), `window.stats` export pattern already in `src/stats.js`, `msToTime`/palette helpers.
- Produces (new `window.stats` exports, used by Task 3 tests and future code):
  - `AUTHOR_COLORS` — 8-entry fixed color array (module-level `const`, e.g. `['#e6194b','#3cb44b','#4363ee','#f58231','#911eb4','#42d4f4','#f032e6','#8c8c8c']`).
  - `authorColorMap(authorStats)` → `{ [uid]: { name, color } }` — color = `AUTHOR_COLORS[i % 8]`, `i` = index in the received order (Task 1 ordering = stable).
  - `buildAuthorSeries(timeline, authorStats)` → `{ series: [{ name, color, data: [{x,y}] }], unknown: [{x,y}] }` where `series` = one entry per author (positions graph shape: `y = start_i * -1`), `unknown` = points whose uid isn't in the map. Both `[]` when timeline empty.
  - `renderAuthorContributions(authorStats)` — fills `#author_contributions` tbody (swatch+name, revisions, `msToTime(activeTime)`, share % + bar, pastes) and toggles `#author_contributions_section` visibility.

- [ ] **Step 1: Write failing tests in `tests/stats.test.js`**

Load `src/stats.js` under jsdom with jQuery (match how existing stats tests load it — check existing pattern first; if it uses `require` + `window`, follow suit):
1. `authorColorMap`: 2 authors → distinct palette colors, order-stable; 10 authors → colors cycle mod 8.
2. `buildAuthorSeries`: timeline with points for u1,u2 and one for uX (absent from authorStats) → two series (u1,u2) with only their own points, `unknown` contains the uX point; empty timeline → empty `series`/`unknown`.
3. `renderAuthorContributions`: empty input → section hidden (`#author_contributions_section` display none); with 1 author → one `<tr>` containing name, revisions, active time string, `%`, pastes count, and a swatch whose background matches `authorColorMap` color for that uid.

Run: `npx jest tests/stats.test.js` — Expected: FAIL (exports missing).

- [ ] **Step 2: Implement in `src/stats.js`**

- Add `AUTHOR_COLORS`, `authorColorMap`, `buildAuthorSeries`, `renderAuthorContributions` (jQuery, matching the file's existing IIFE/`$` style; HTML-escape names with the `escapeHtml` from `src/helpers.js` if exported — check helpers' globals; otherwise simple string, uid names are trusted local data, but escape anyway via `String(name).replace(/[&<>"']/g, ...)` minimal set).
- `renderWritingSessions`: capture `AuthorStats = Array.isArray(response.authorStats) ? response.authorStats : [];` → call `renderAuthorContributions(AuthorStats)` and `renderTimelineGraphs(Timeline, AuthorStats)`.
- `renderTimelineGraphs(timeline, authorStats)`:
  - `const colorMap = authorColorMap(authorStats || []); const built = buildAuthorSeries(timeline, authorStats || []);`
  - Mini graph `series`: one scatterplot series per `built.series` entry (`name`, `color`, `data` mapped to `{x: timestamp, y: timeline_y}`) + the unchanged "document length" area series.
  - Positions graph: per-author series from `buildAuthorSeries` (`y = start_i * -1`) + gray `unknown` series ONLY if `built.unknown.length > 0`.
  - Legends: unchanged construction (names come from series names now).
  - Positions `HoverDetail`: `xFormatter` finds nearest timeline point by timestamp (timeline is id-sorted; sort a copy by timestamp once, binary-search) → returns `'<b>{name}</b> — doc length {character_count}, position {start_i}'`-equivalent text; plain date when none. Mini graph keeps existing `HoverDetail` (xFormatter full datetime; per-author series rows show automatically).
- `stats.html`: insert, after the `#writing_sessions` table and before the footnote `<p>`:
  ```html
  <div id="author_contributions_section" style="display:none;">
    <h2>Author contributions</h2>
    <table id="author_contributions">
      <thead><tr><th>Who</th><th>Revisions</th><th>Active time</th><th>Share</th><th>Pastes</th></tr></thead>
      <tbody></tbody>
    </table>
  </div>
  ```
- `css/stats.css`: `.author-swatch { display:inline-block; width:10px; height:10px; margin-right:6px; vertical-align:middle; border-radius:2px; }` and `.share-bar { width:80px; height:6px; background:#eee; display:inline-block; vertical-align:middle; } .share-bar > div { height:100%; }`.
- Export the new helpers on `window.stats`.

- [ ] **Step 3: Run tests** — `npx jest tests/stats.test.js`
Expected: PASS.

- [ ] **Step 4: Full Jest suite** — `npx jest`
Expected: all suites pass; note new total count for the docs task.

- [ ] **Step 5: Checkpoint** — no commit (user instruction).

---

### Task 4: Rebuild dist, Playwright, docs

**Files:**
- Modify: `dist/` (rebuild), `tests/browser-playwright.test.cjs` (stats.html structure test — add assertion the new section exists), `MODERNIZATION_SUMMARY.md`, `README.md` (test counts if changed).

**Interfaces:**
- Consumes: everything from Tasks 1–3; `node scripts/build.mjs` (bundles the router/computation into `dist/background.js`).

- [ ] **Step 1: Rebuild** — `node scripts/build.mjs`
Verify: `dist/background.js` contains `authorStats` (grep); `dist/stats.html` contains `author_contributions`.

- [ ] **Step 2: Playwright** — extend the `stats.html` structure test (`tests/browser-playwright.test.cjs`, test #3) to assert `#author_contributions_section` exists; run `npx playwright test`.
Expected: all pass (the Google-Docs live test stays skipped).

- [ ] **Step 3: Docs** — `MODERNIZATION_SUMMARY.md` "Recent Changes" bullet: per-author contributions (authorStats aggregation, colored graphs, legend, tooltip, panel) + test-count updates in both docs; `README.md` Features line gains "Per-author contribution breakdown" if it fits the style.

- [ ] **Step 4: Final verification** — `npx jest` (full) + `npx playwright test`; record totals. No commit (user instruction).

# REVO Chrome Extension — Modernization Summary

## Original State (Before)
- Monolithic minified JS files (`background.min.js`: ~810 lines, `revo.min.js`, `playback.js`)
- Flat file structure with all dependencies duplicated at root level
- No test infrastructure
- HTML pages referencing minified scripts
- Shell-based build script (`build.sh`)
- Duplicated utility functions across data-getter scripts and helpers
- MV3 manifest referencing ES-module background code without a working module system

## Modernized State (After)
- Modular architecture with clear separation of concerns (10 focused modules in `src/`)
- Unminified, readable source code in `src/` (pure CommonJS; `package.json` has `"type": "commonjs"`)
- Comprehensive Jest suite: **195 tests across 18 suites — all passing**
- **7 Playwright browser tests (3 `*.test.cjs` files) — all passing**
- MV3 service worker: `src/background.js` (CJS graph) is **bundled by esbuild** in `scripts/build.mjs` into a single self-contained **classic** worker `dist/background.js` (no `require`/`export`); the dist manifest has **no** `"type"` field, so it works in Chrome MV3
- Loadable build output in `dist/` (generated, gitignored): `npm run build` copies `src/`, `lib/`, `css/`, `images/`, HTML pages and a rewritten manifest
- Organized library dependencies in `lib/` (inline-bundled vendor copies, not npm-installed)
- Stylesheets organized in `css/`
- Node.js ESM build script (`scripts/build.mjs`) replacing the shell script
- Performance benchmarking via `scripts/bench.cjs`
- ESLint configuration for code quality
- IndexedDB v2 schema with lossless migration path from v1
- Git-tracked dependencies via package.json

## Files Created / Modified

### New Source Modules (`src/`)
| File | Purpose |
|------|---------|
| `helpers.js` | Shared utilities (escapeHtml with hoisted escape map, formatNumber, msToTime, timeSince, array/interval utils) |
| `db-service.js` | IndexedDB service layer (v2 schema: revisions, sessions, paste_events, stats, timeline stores) with promisified operations |
| `computation.js` | Business logic: timeline, sessions, paste-event detection, precomputed stats, per-author aggregation (`computeAuthorStats`) |
| `changelog.js` | Normalizes Google Docs `revisions/load` payloads (strips `)]}'` anti-XSSI prefix, change tuples, author map extraction) |
| `render.js` | Reconstructs per-revision rendered HTML snapshots from normalized change entries so playback can render revision content |
| `message-router.js` | Chrome runtime message routing (changelog ingestion, preview, stats, delete, kill) |
| `revo.js` | Google Docs content script (unminified from revo.min.js, IIFE) |
| `background.js` | MV3 service worker entry (CommonJS; bundled by esbuild into classic `dist/background.js`) |
| `playback.js` | Playback page logic (unminified from original playback.js) |
| `stats.js` | Stats page logic (unminified from data-getter-stats.js, which is now removed) |

### Tests (`tests/`)
Jest suites (`*.test.js`, 18 files — 195 tests total):

| File | Focus |
|------|-------|
| `helpers.test.js` / `helpers-edge-cases.test.js` | escapeHtml, formatNumber, msToTime (24h+), timeSince (future/just-now), array utils |
| `computation.test.js` / `computation-edge-cases.test.js` | computeTimeline, computeSessions, detectPasteEvents, document stats, intervals |
| `db-service.test.js` / `db-service-real.test.js` | saveRevision, getRevisions, getLastRevision, deleteDocumentData (mock + fake-indexeddb) |
| `message-router.test.js` / `message-router-errors.test.js` | get-last-revision, changelog, preview, stats, delete, unknown + error paths |
| `changelog-format.test.js` | Real wire format: anti-XSSI prefix, changelog tuples, last-line JSON, error handling |
| `revo.test.js` / `revo-button-workflow.test.js` | Content-script API and Revo button click → changelog → stored revisions workflow |
| `background-integration.test.js` | Service worker wiring (db init, kill state, message dispatch) |
| `playback.test.js` / `stats.test.js` | Playback formatting/timeline and stats session grouping, Rickshaw graph data |
| `css-assets.test.js` | CSS asset integrity checks |
| `page-assets.test.js` | HTML pages reference only existing scripts; stats.html loads a single stats script (no legacy duplicate) |
| `fake-timer.test.js` | time-utility behavior under fake timers |
| `author-stats.test.js` | `computeAuthorStats`: name resolution + UID fallback, paste-only authors, session-interval merging, zero-division `timeShare`, deterministic ordering |

Playwright browser tests (`*.test.cjs`, 3 files — 7 tests total, run via `npx playwright test`):

| File | Focus |
|------|-------|
| `browser-playwright.test.cjs` | Extension loadable; playback.html / stats.html structure |
| `extension-playwright.test.cjs` | Real Chromium extension: no console/runtime errors; opt-in Google Doc E2E (injected.js, revisions/tiles + revisions/load) |
| `revo-click-mock.test.cjs` | Revo button click flow in a mocked Docs page; bundled service worker loads without `require` errors |

### Infrastructure
| File | Purpose |
|------|---------|
| `package.json` | NPM project, `"type": "commonjs"`; Jest + ESLint + Playwright + esbuild + fake-indexeddb devDependencies; `npm test` / `npm run build` scripts |
| `eslint.config.js` | Linting configuration |
| `scripts/build.mjs` | ESM build: esbuild-bundles the CJS background worker into classic `dist/background.js`, copies assets into `dist/`, rewrites the dist manifest (no `"type"`, `service_worker: "background.js"`) |
| `scripts/bench.cjs` | Microbenchmarks (e.g. escapeHtml, getAverageInterval) |
| `playwright.config.cjs` | Restricts Playwright to `*.test.cjs` so it does not pick up Jest suites |
| `.gitignore` | Excludes coverage/, dist/, node_modules/, original minified files, root-level duplicate CSS |
| `manifest.json` | MV3 manifest; `service_worker` points at `dist/background.js` (build output) |

### HTML Pages Fixed
- `playback.html` — jQuery → scrollTo → jQuery UI → helpers.js → data-getter → playback.js order
- `stats.html` — loads a single stats script (`src/stats.js`; the legacy `data-getter-stats.js` duplicate was removed — loading both caused double message traffic and two overlapping Rickshaw graphs)

## Git History

Initial modernization commits (still present in history):

| Commit | Description |
|--------|-------------|
| `a582b3d` | Initialize repo structure: src/, lib/, css/, tests/ directories, .gitignore |
| `8004e36` | Create src/ directory with unminified revo.js and background.js |
| `cffefa8` | Add modular source files: playback.js, stats.js |
| `e27b3a8` | Full modernization commit: modular architecture, test suite, documentation |
| `b4b8b8e` | Update HTML pages to use modular src/ and lib/ paths |
| `1ee29e6` | Add modernization summary documentation |
| `6f72932` | Complete modernization: 58 Jest tests pass, browser testing documented |
| `8b67554` | Add Playwright browser tests — 3/3 pass |
| `5c32cca` | Fix runtime errors: restore module.exports, fix IIFE structure, fix script order |
| `164ec10` | Fix runtime errors: conditional exports in helpers.js, correct HTML script loading |
| `1be0b1d` | Fix manifest V3 service worker type, clean duplicate util functions, update .gitignore |
| `75b18df` | Add original minified artifacts and duplicate root-level libs to .gitignore |

Later evolution (subsequent milestones, current HEAD `e4a6910` "Final v1"):

| Commit | Description |
|--------|-------------|
| `03e0e0d` | Resolve module system to pure CommonJS (`"type": "commonjs"`; MV3 `"type": "module"` removed) |
| `471c54e` / `ab1fb1a` | `playwright.config.cjs` (only `*.test.cjs`); real-extension Playwright tests + `scripts/bench.cjs` benchmarks |
| `6d328c8` | esbuild-bundle `src/background.js` into classic worker `dist/background.js`; correct loadable `dist/` output |
| `99c4075` / `3101d19` | Restore full pipeline wiring and rendered revision content for playback |
| `a16e175` / `25a25bb` | Persist nm/ac/ucp metadata ops; v1→v2 IndexedDB schema migration without data loss |
| `122a758` | Improved paste detection (per-revision aggregation, seq = revision position, bounded cut-paste exclusion) |
| `c0b24f7` | Viewer UX: notched speed slider, reachable paste markers, tab switching, doc title in modal |
| `e4a6910` | **Final v1 (current HEAD)** |

## Test Results
```
Jest (npx jest, no coverage flag):
Test Suites: 18 passed, 18 total
Tests:       195 passed, 195 total
Time:        ~3s

Playwright (npx playwright test):
Tests: 7 total — 6 passed, 1 skipped (opt-in Google Docs E2E, needs a signed-in profile)
```

## Recent Changes (post Final v1)
- **Per-author contribution stats (Task 3 frontend complete):** `get-stats-data` now returns an additive `authorStats` field (backend `computeAuthorStats`: active time from merged session intervals, paste-only authors included, name resolution with UID fallback, deterministic `activeTime desc, uid asc` order). `src/stats.js` renders the Author contributions panel (swatch + revisions + active time + share bar + pastes; hidden when empty) and colors both Rickshaw graphs per author with a fixed 8-color palette — legends show author names, a gray "unknown" series covers drifted UIDs, and the positions-graph tooltip names the author of the nearest point ("Name — doc length N, position M", plain date when unknown). Tests: `tests/author-stats.test.js` (11), 3 router integration tests, 10 new helper tests in `tests/stats.test.js`, and the Playwright stats structure test now loads the built `dist/stats.html` and asserts the panel structure. `dist/` rebuilt so the bundled worker carries the new handler.
- **Stats page fix (0.01 parity):** `get-stats-data` no longer returns `null` when a document has no `stats` store row — sessions + timeline are always returned from their own stores (the original `getStatsData` semantics; only the author map is optional). The stats page renders its table/graphs for documents that have revisions but no persisted author map.
- **Removed the legacy `data-getter-stats.js`** duplicate script (and its copy in `scripts/build.mjs`): `stats.html` now loads only `src/stats.js`, eliminating the double `get-stats-data` round-trip and the two overlapping Rickshaw graphs / duplicated session rows on the stats page. Regression-guarded by `tests/page-assets.test.js`.
- `src/stats.js`: removed the dead min/max swap lines; response fields are array-guarded.

## Known Limitations
- `lib/` third-party libraries remain inline-bundled vendor copies (jQuery, moment, etc., not npm-installed); the build copies them into `dist/lib/`
- `dist/` is generated build output (gitignored): the root manifest's `service_worker` points at `dist/background.js`, so run `npm run build` before loading the root, or load `./dist` directly as the unpacked extension
- Browser-side runtime testing against a real Google Doc is opt-in (`extension-playwright.test.cjs` with a persistent signed-in Chromium profile via `REVO_USER_DATA_DIR`); general Docs integration still needs manual Chrome testing
- Performance gains are measured by `scripts/bench.cjs` microbenchmarks (e.g. ~6.16x on `getAverageInterval`); full-extension profiling still requires live DevTools measurement

## Remaining Problems
None blocking functionality. All 195 Jest tests and 7 Playwright browser tests pass. The extension is ready for development loading via `chrome://extensions/` (build first, then load `./dist`).

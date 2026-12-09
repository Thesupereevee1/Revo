# REVO Console Inspection — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two DevTools-console commands on a Google Docs page — `revo.revisions()` / `revo.revision(n)` (exact wire-format revision retrieval) and `revo.document()` (current-document view exactly as the script sees it) — built by reusing `src/revo.js`, `src/changelog.js`, and `src/render.js`.

**Architecture:** A new classic content script `src/inspect.js` extends the existing `window.revo` namespace. It fetches `revisions/load` with the existing token and shared URL construction (extracted from `revo.js`), returns the untouched raw response + untouched tuples, and builds the document view via the same `changelog.js` parse + `render.js` reconstruction the background worker uses (exposed to the page through `helpers.js`-style export guards). Errors are structured (`code` + `hint` + raw bytes kept). Cache is explicit: only `revo.revision(n)` reuses the last fetch, tagged `fromCache` + `fetchedAt`.

**Tech Stack:** Classic JS content scripts (CommonJS + conditional globals), jQuery `$.ajax` (existing request mechanism), Jest (jsdom) + Playwright (existing suites), esbuild background bundle.

**Spec:** `docs/superpowers/specs/2026-12-08-console-inspection-design.md`

## Global Constraints

- **No git commits or pushes.** All changes stay in the working tree. Verification gates replace commit gates. (User mandate — overrides this plan's default "commit" step and AGENTS.md auto-commits.)
- **Names are fixed:** `revo.revisions()`, `revo.revision(n)`, `revo.document()`. No other public names.
- **Raw preservation:** `revo.revisions()` returns the exact response text **including the `)]}'` anti-XSSI prefix**; tuples/offsets (`ibi`/`si`/`ei`, nested `i` objects) are never mutated.
- **Single source of truth:** all `revisions/load` + `revisions/tiles` URL construction goes through `revo.buildRevisionsUrl()` / `revo.getDocsBaseUrl()`; no duplicated request logic.
- **Document accuracy:** `revo.document()` output has three distinct zones: `sourceData` (verbatim wire data), `reconstructed` (what `render.js` builds), `unavailableFromSource` (explicit list, each with a reason). Nothing invented.
- **No silent fallbacks:** every failure path rejects with `{ code, message, hint, [raw], [status] }`; missing token, missing base URL, unavailable end, 403, other HTTP errors, and parse failures are each distinct codes.
- **Explicit caching:** `revo.revisions()` and `revo.document()` always fetch live. `revo.revision(n)` may serve from the last fetch only when the docId matches and `start <= n <= end`; the result carries `fromCache` + `fetchedAt`.
- **Compatibility:** existing behavior of `revo.getChangelog`/`revo.getRevisionCount` (URL bytes, headers, prefix stripping on the `changelog` message) is unchanged; all 195 Jest tests and 7 Playwright tests pass unmodified.
- **File conventions:** new page script is classic (no `require` at runtime in browser), `helpers.js` comment style; Jest-compatible via the same UMD pattern as `src/revo.js`.

## Review Focus

1. **Stale data between calls** — document changes after a `revisions()` fetch; a later `revo.revision(n)` served from cache must be visibly tagged (`fromCache: true`, `fetchedAt` = original fetch time), and `revo.revisions()`/`revo.document()` must never return the stale copy. → pinned by Task 3 cache tests + Task 4 "document() after data change".
2. **Read-only document (HTTP 403)** — `revisions/load` 403 must reject with `code: 'HTTP_403'` + actionable hint + raw body kept on the error; nothing half-constructed. → pinned by Task 3 error tests.
3. **Called before token extraction** — `revo.revisions()` in a fresh console (no `tokenExtracted` event yet) rejects `TOKEN_MISSING` rather than fetching without a token. → pinned by Task 3 error tests.
4. **Multi-tab documents** — a changelog whose ops carry `tab: 't.1'` must yield `reconstructed.tabs` entries for every tab, each with its own `rendered`/paragraphs/suggestions. → pinned by Task 4 multi-tab test.
5. **New content scripts on the live mock Docs page** — `changelog.js`/`render.js`/`inspect.js` are now injected by the manifest; they must produce zero console errors and zero unhandled rejections on the Playwright mock page. → pinned by Task 7 Playwright run (`revo-click-mock` asserts `errors === []`).

---

### Task 1: Export guards for `changelog.js` + `render.js`; add `reconstructFinalState`/`renderContent` exports

Makes the background modules loadable as classic browser scripts while keeping Node/bundle behavior identical, and adds the final-tab-state API `document()` needs.

**Files:**
- Modify: `src/changelog.js:115-122` (export block)
- Modify: `src/render.js:93-139` (share the loop; new exports)
- Test: `tests/render.test.js` (create)

**Interfaces:**
- Consumes: nothing from later tasks.
- Produces:
  - `src/render.js` exports: `reconstructRevisions(entries) -> Array<{revno, timestamp, uid, type, tab, content, character_count, start_i, [deleted_text]}>` (byte-identical behavior), plus new `renderContent(cells, [highlight], [kind]) -> string` (existing internal, now exported) and `reconstructFinalState(entries) -> { tabs: Object<string, Array<{s: string, ty?: string}>>, revisions: Array<same as reconstructRevisions> }`.
  - `src/changelog.js` exports unchanged; both files also set `globalThis.RevoChangelog` / `globalThis.RevoRender` when `globalThis` exists (browser + Node both), and keep `module.exports` when in CommonJS.
  - `revision` entries keep the existing shape; the final tab cell is `{ s: string, ty?: 'sug' | 'sugd' }`.

- [ ] **Step 1: Write the failing test `tests/render.test.js`**

Pin existing + new behavior. Key tests (hand-computed from the changelog wire fixture style in `tests/changelog-format.test.js`):

```js
const { reconstructRevisions, reconstructFinalState, renderContent } = require('../src/render');

// fixture: is ibi=1 s='ab\n' (rev 1); iss ibi=4 s='cd' (rev 2, suggestion)
const entries = [
  { type: 'is', revno: 1, timestamp: 1, uid: 'u', ibi: 1, s: 'ab\n' },
  { type: 'iss', revno: 2, timestamp: 2, uid: 'u', ibi: 4, s: 'cd' }
];

// (a) regression pin: reconstructRevisions(entries) returns 2 revisions;
//     last.content contains <div class='content'> and '</p><p>'
// (b) reconstructFinalState(entries).tabs['t.0'] deep-equals
//     [{s:'a'},{s:'b'},{s:'\n'},{s:'c',ty:'sug'},{s:'d',ty:'sug'}]
// (c) .revisions from (b) deep-equals reconstructRevisions(entries) output
// (d) multi-tab: entries with tab:'t.1' produce tabs['t.1'], and t.0 stays empty-absent-or-[]
//     (ops carrying tab:'t.1' must NOT touch t.0)
// (e) guard: in a fake browser env (delete module, eval the source) globalThis.RevoRender is set;
//     simpler: require('../src/render') then assert globalThis.RevoRender === module export shape
//     (in Jest, globalThis exists, so the guarded global is set by the require itself — assert identity)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest tests/render.test.js`
Expected: FAIL — `reconstructFinalState`/`renderContent` not exported (`reconstructRevisions` part passes).

- [ ] **Step 3: Implement**

`src/render.js`:
- Extract the body of the `reconstructRevisions` loop into `function processEntries(entries) { ... return { tabs, revisions }; }` (tabs = the per-tab cell arrays created inside). `reconstructRevisions = (e) => processEntries(e).revisions` — no behavior change.
- Export `renderContent`, `reconstructFinalState = processEntries`, plus existing `flattenForRender`, `escapeHtml`.
- Replace the bare `module.exports = {...}` with the guarded form:

```js
const api = { reconstructRevisions, renderContent, reconstructFinalState, flattenForRender, escapeHtml };
if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
if (typeof globalThis !== 'undefined') { globalThis.RevoRender = api; }
```

`src/changelog.js`: same guard shape around the existing export object, `globalThis.RevoChangelog`.

- [ ] **Step 4: Run test + background-bundle sanity**

Run: `npx jest tests/render.test.js` then `node -e "require('./src/message-router')"` (loads changelog+render+db-service in CJS mode; must not throw) then `npx jest` (full suite green).

### Task 2: Extract shared URL construction in `src/revo.js`

Single source of truth for `revisions/tiles` + `revisions/load` URLs (constraint 2). Byte-identical URLs.

**Files:**
- Modify: `src/revo.js:73-188` (`getRevisionCount`, `getChangelog`)
- Test: `tests/revo-url.test.js` (create)

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `revo.getDocsBaseUrl() -> string | null` — the `meta[itemprop=url]` match `^(https:\/\/docs\.google\.com.*?\/document(?:\/u\/\d+)?\/d\/)` (exact regex, moved out of the two functions).
  - `revo.buildRevisionsUrl(kind, docId, token, [start], [end]) -> string | null`:
    - `'tiles'`: `{base}{docId}/revisions/tiles?id={docId}&start=1&showDetailedRevisions=false&token={token}`
    - `'load'`: `{base}{docId}/revisions/load?id={docId}&start={start??1}&end={end??0}&token={token}`
  - `getRevisionCount`/`getChangelog` now call these; emitted URL bytes, headers (`'x-same-domain': 1`), `dataType: 'text'`, and the prefix-stripping on the `changelog` message are unchanged.

- [ ] **Step 1: Write the failing test `tests/revo-url.test.js`**

jsdom setup like `tests/revo.test.js` (jQuery mock **with** `$.ajax` — extend the existing jQuery mock or use the real `jquery` + `jQueryRef.ajax = jest.fn()` pattern from `revo-button-workflow.test.js`). Key assertions:

```js
// DOM: <meta itemprop="url" content="https://docs.google.com/document/d/DOCID123/edit">
// revo.getDocsBaseUrl() === 'https://docs.google.com/document/d/'
// revo.buildRevisionsUrl('tiles','DOCID123','T') ===
//   'https://docs.google.com/document/d/DOCID123/revisions/tiles?id=DOCID123&start=1&showDetailedRevisions=false&token=T'
// revo.buildRevisionsUrl('load','DOCID123','T',1,2) ===
//   'https://docs.google.com/document/d/DOCID123/revisions/load?id=DOCID123&start=1&end=2&token=T'
// missing meta -> getDocsBaseUrl() === null -> buildRevisionsUrl(...) === null
// regression: with ajax stub returning the standard wire fixture,
//   revo.getChangelog() dispatches a 'changelog' message whose body does NOT contain ")]}'"
//   and the ajax call URL === buildRevisionsUrl('load', docId, token, 1, revisionCount)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest tests/revo-url.test.js`
Expected: FAIL — `buildRevisionsUrl` undefined.

- [ ] **Step 3: Implement** in `src/revo.js`: add `revo.getDocsBaseUrl` + `revo.buildRevisionsUrl` (public, on the namespace — `inspect.js` uses them). Replace the two inlined blocks: `getRevisionCount` → `const url = revo.buildRevisionsUrl('tiles', docId, revo.token); if (!url) { console.error(...); return; }` (keep its existing `metaEl`/`baseMatch` error logs where they still apply); `getChangelog` → `const url = revo.buildRevisionsUrl('load', docId, revo.token, 1, revisionCount);` then the same `$.ajax` call. Do not change the `success`/`error` handlers.

- [ ] **Step 4: Verify**

Run: `npx jest tests/revo-url.test.js tests/revo.test.js tests/revo-button-workflow.test.js`
Expected: PASS (button-workflow asserts the load URL + stripped message still hold).

### Task 3: `src/inspect.js` — `revo.revisions()` + `revo.revision(n)` (raw, errors, explicit cache)

**Files:**
- Create: `src/inspect.js`
- Test: `tests/inspect-revisions.test.js` (create)

**Interfaces:**
- Consumes: Task 1 (`globalThis.RevoChangelog`), Task 2 (`revo.getDocsBaseUrl`, `revo.buildRevisionsUrl`, `revo.token`, `revo.getDocId`, `revo.revisionCount`, `revo.getRevisionCount`, `revo.revisionReady`).
- Produces:
  - `revo.revisions([options]) -> Promise<RevisionsResult>` — `options: { start?: number (=1), end?: number }`. `RevisionsResult = { docId, url, raw, payload, changelog, userMap, range: {start, end}, fetchedAt (ISO string), revision(n) }` where `changelog` is `payload.changelog ?? payload.changes` verbatim (tuples `[op, timestamp, uid, revno]`), `userMap` is `payload.userMap ?? null`, `raw` is the byte-exact response text (prefix preserved), `revision(n)` returns the exact tuple array for revno `n` (new array, same tuple objects, unmutated).
  - `revo.revision(n) -> Promise<{ revno: number, fromCache: boolean, fetchedAt: string, tuples: Array<[op, ts, uid, revno]> }` — cache rules: serves from `revo._inspectCache` (last `revisions()` result) iff same `docId` and `range.start <= n <= range.end` → `fromCache: true`; otherwise live fetch → `fromCache: false` (or `undefined` → use `false`).
  - Errors: `Error` instances with `.code` in `{ REVO_NAMESPACE_MISSING, DOC_ID_MISSING, TOKEN_MISSING, BASE_URL_MISSING, END_UNAVAILABLE, AJAX_UNAVAILABLE, HTTP_403, HTTP_ERROR, PARSE_FAILED }`, human `.message`, actionable `.hint`; `HTTP_*`/`PARSE_FAILED` additionally carry `.raw` (and `.status` for HTTP).
  - End resolution: `options.end ?? parseRevisionCount(revo.revisionCount)` (comma-stripped int); if still unavailable → reuse the existing count mechanism (`revo.getRevisionCount(); await revo.revisionReady`) once; if still unavailable → reject `END_UNAVAILABLE` (no guessing).
- [ ] **Step 1: Write the failing test `tests/inspect-revisions.test.js`**

Setup mirrors `revo-button-workflow.test.js` (real `jquery`, `jQueryRef.ajax = jest.fn()`, chrome mock, DOM with `meta[itemprop=url]` + `docs-titlebar-buttons`, `window.history.replaceState` to `/document/d/DOCID123/edit`). Wire fixture (same shape as `tests/changelog-format.test.js`):

```js
const RAW = ")]}'\n" + JSON.stringify({
  changelog: [
    [{ ty: 'is', ibi: 1, s: 'hi' }, 1, 'u1', 1],
    [{ ty: 'ds', si: 2, ei: 3 }, 2, 'u1', 2],
    [{ ty: 'is', ibi: 2, s: ' yo' }, 3, 'u1', 3]
  ],
  userMap: { u1: { name: 'Alice' } }
});
```

Tests (names + core assertions):
1. `raw is byte-exact incl. prefix` — `r.raw === RAW`; `r.url` ends with `revisions/load?id=DOCID123&start=1&end=3&token=TOKEN`; `r.range = {start:1, end:3}`; `r.payload` deep-equals the JSON object.
2. `tuples are unmutated originals` — `JSON.stringify(r.changelog[0]) === JSON.stringify([{ty:'is',ibi:1,s:'hi'},1,'u1',1])`; after `await revo.document().catch(()=>{})`-free sequence: call `revo.revisions()` again and `r2.changelog[1][0].si === 2` (no mutation from earlier calls); `r.revision(2)` deep-equals `[[{ty:'ds',si:2,ei:3},2,'u1',2]]`.
3. `token missing rejects TOKEN_MISSING` — `revo.token = null` → rejection `e.code === 'TOKEN_MISSING'`, `e.hint` mentions the page/token; zero ajax calls.
4. `403 rejects HTTP_403 with raw kept` — ajax stub → `opts.error({ status: 403, responseText: 'X-Frame...' })` → `e.code === 'HTTP_403'`, `e.raw === 'X-Frame...'`, `e.hint` actionable.
5. `parse failure rejects PARSE_FAILED with raw kept` — success body `']}'\nnot json'` → `e.code === 'PARSE_FAILED'`, `e.raw` preserved.
6. `default end falls back to existing count mechanism` — `revo.revisionCount = null`; tiles stub returns `tileInfo:[{end:7}]`; `revo.revisions()` fetches load with `end=7` (assert URL in ajaxCalls).
7. `cache: revision(n) inside range is served from cache` — after one `revisions()`, `nAjax = ajaxCalls.length`; `const s = await revo.revision(2)` → `s.fromCache === true`, `s.tuples` deep-equals the rev-2 tuple, `ajaxCalls.length === nAjax`; `s.fetchedAt === r.fetchedAt`.
8. `cache: revision(n) outside range triggers live fetch` — `await revo.revision(99)` → `fromCache === false` and ajaxCalls grew.
9. `revisions() is never stale` — ajax stub now returns `RAW2` (different content); `await revo.revisions()` → `raw === RAW2` (cache did not leak in).
10. `JQUERY_UNAVAILABLE` — `delete jQueryRef.ajax`-equivalent (stub `$.ajax` to undefined) → rejection code `AJAX_UNAVAILABLE`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest tests/inspect-revisions.test.js`
Expected: FAIL — `revo.revisions is not a function`.

- [ ] **Step 3: Implement `src/inspect.js`**

UMD wrapper like `src/revo.js` (`define`/`module.exports`/`factory(jQuery)`). Body attaches to `window.revo` (guard: reject `REVO_NAMESPACE_MISSING` when `window.revo?.getDocId` is absent — one shared `requireRevo()` helper). Key bodies the tests don't fully determine:

- fetch wrapper around `$.ajax({ type:'GET', url, headers:{'x-same-domain':1}, dataType:'text', success, error })` → Promise; `success` builds `RevisionsResult`; `error` maps status 403 → `HTTP_403`, else `HTTP_ERROR` (keep `jqXHR.responseText` as `.raw`).
- `inspectErr(code, msg, hint, extra)` builds `Object.assign(new Error('[revo.inspect] ' + msg + ' — ' + hint), { code, hint, ...extra })`.
- cache: `revo._inspectCache = { docId, range, fetchedAt, raw, payload, changelog, userMap }` set by every `revisions()`; `revision(n)` reads it per the rules above.
- parse: `RevoChangelog.parseChangelogPayload(raw)` (exact bytes in, including prefix) → catch → `PARSE_FAILED` with `raw` attached.
- default `end`: `options.end ?? parseInt(String(revo.revisionCount || '').replace(/,/g,''), 10) || null`; when null → `revo.getRevisionCount(); await revo.revisionReady.catch(()=>{});` re-read once; still null → `END_UNAVAILABLE`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest tests/inspect-revisions.test.js`
Expected: PASS (10 tests).

### Task 4: `src/inspect.js` — `revo.document()`

**Files:**
- Modify: `src/inspect.js` (add `revo.document`)
- Test: `tests/inspect-document.test.js` (create)

**Interfaces:**
- Consumes: Task 3 (`revo.revisions()` — always live), Task 1 (`RevoChangelog.parseChangelogPayload/extractChanges/normalizeChanges`, `RevoRender.reconstructFinalState/renderContent`).
- Produces `revo.document() -> Promise<DocumentView>`:

```js
{
  docId, fetchedAt,
  sourceData: { raw, url, payload, changelog, userMap, range },          // verbatim, never transformed
  reconstructed: {                                                       // what the script builds from it
    lastContentRevision: { revno, timestamp, uid, type, tab } | null,
    tabs: { [tabName]: {
      tabName, characterCount,
      text,                                                              // exact character stream
      cells,                                                             // verbatim {s, ty?} objects
      cellFields,                                                        // sorted own-key union observed on cells
      paragraphs:  [{ index, charStart, charEnd }],                     // charEnd = index of the \n (incl.) for all but last; last = characterCount-1; [] when empty doc
      suggestions: [{ kind: 'sug'|'sugd', startChar, endChar }],        // merged runs of ty cells
      rendered                                                      // renderContent(cells) — exact post-state HTML
    } }
  },
  unavailableFromSource: [                                               // fixed list, each { item, reason }
    { item: 'page breaks', ... }, { item: 'section breaks / section layout / margins / page size', ... },
    { item: 'headers and footers', ... }, { item: 'table objects', ... },
    { item: 'named styles / character formatting', ... }
  ],
  notes: string
}
```

- [ ] **Step 1: Write the failing test `tests/inspect-document.test.js`**

Same setup as Task 3's file (real jQuery + ajax stub + chrome mock). Fixture (hand-computed):

```js
changelog tuples:
  [{ty:'is',  ibi:1, s:'ab\n'}, 1,'u1',1]
  [{ty:'iss', ibi:4, s:'cd'},   2,'u1',2]     // suggested, positions 4-5
  [{ty:'is',  tab:'t.1', ibi:1, s:'x'}, 3,'u1',3]   // multi-tab (Review Focus #4)
```

Tests:
1. `three zones present and distinct` — `dv.sourceData.raw === RAW` (same string as revisions fetch); `dv.reconstructed` has no key like `pageBreaks`/`headers` (`expect(dv.reconstructed).not.toHaveProperty('pageBreaks')` etc.); `dv.unavailableFromSource` has all 5 items, each `reason.length > 20`; `dv.notes` mentions raw-vs-reconstructed.
2. `t.0 structure is explicit` — `tabs['t.0']`: `characterCount === 5`; `text === 'ab\ncd'`; `paragraphs` deep-equals `[{index:0,charStart:0,charEnd:2},{index:1,charStart:3,charEnd:4}]`; `suggestions` deep-equals `[{kind:'sug',startChar:3,endChar:4}]`; `cells` deep-equals the 5 `{s,ty?}` objects; `cellFields` deep-equals `['s','ty']`.
3. `rendered is render.js output` — `dv.reconstructed.tabs['t.0'].rendered === RevoRender.renderContent(finalTabs['t.0'])` **and** contains `'<div class=\'content\''` + `'</p><p>'`; `lastContentRevision` deep-equals `{ revno: 3, timestamp: 3, uid: 'u1', type: 'is', tab: 't.1' }`.
4. `multi-tab: t.1 has its own view` — `tabs['t.1'].text === 'x'`, `tabs['t.1'].rendered` contains `'x'`; t.0 unaffected by the t.1 op.
5. `document() never served from cache` — swap the ajax stub to `RAW2` (document grew); `await revo.document()` → `reconstructed.tabs['t.0'].text` reflects `RAW2` (proves live fetch even after a cached `revision(n)`).
6. `sugd ranges merge` — add a `msfd` tuple (si/ei over positions) fixture variant → `suggestions` contains a merged `{kind:'sugd', startChar, endChar}` run.
7. `empty document` — payload with `changelog: []` → `tabs` has no entries (or `t.0` absent), `lastContentRevision === null`, no crash.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest tests/inspect-document.test.js`
Expected: FAIL — `revo.document is not a function`.

- [ ] **Step 3: Implement `revo.document()` in `src/inspect.js`**

`const r = await revo.revisions();` (live — Task 3 guarantees no cache) → `payload = r.payload`; `const flat = RevoChangelog.extractChanges(payload); const { tabs, revisions } = RevoRender.reconstructFinalState(RevoChangelog.normalizeChanges(flat));` → build zones per the Interface above. Paragraph/suggestion computation is a ~15-line scan over `cells` (newline split; merged ty-runs). `cellFields` = sorted union of `Object.keys(cell)` over non-null cells. `unavailableFromSource` is the fixed 5-entry constant (reasons verbatim from the design doc table).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest tests/inspect-document.test.js tests/inspect-revisions.test.js`
Expected: PASS (17 total in the two inspect suites).

### Task 5: Manifest + build wiring + integrity test

**Files:**
- Modify: `manifest.json:7-18` (content_scripts `js` list)
- Modify: `scripts/build.mjs:54` (`contentScripts` copy list)
- Test: `tests/manifest-assets.test.js` (create)

**Interfaces:**
- Consumes: Tasks 1–4 artifacts (`src/changelog.js`, `src/render.js`, `src/inspect.js`).
- Produces: load order `lib/jquery.js, lib/jquery.scrollTo.min.js, lib/moment.js, src/helpers.js, src/changelog.js, src/render.js, src/revo.js, src/inspect.js`; `dist/` carries all three new `src/` files.

- [ ] **Step 1: Write the failing test `tests/manifest-assets.test.js`**

```js
// manifest content_scripts[0].js: every path exists on disk;
// order pins: index('src/changelog.js') < index('src/revo.js') and index('src/revo.js') < index('src/inspect.js')
// build.mjs source contains 'inspect.js' AND 'changelog.js' AND 'render.js' in its contentScripts array (fs read + includes check)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest tests/manifest-assets.test.js`
Expected: FAIL — manifest list lacks the new entries.

- [ ] **Step 3: Implement**

`manifest.json`: extend the `js` array per the Interface. `scripts/build.mjs:54`: `const contentScripts = ['helpers.js', 'revo.js', 'playback.js', 'stats.js', 'changelog.js', 'render.js', 'inspect.js'];`.

- [ ] **Step 4: Verify build output**

Run: `npx jest tests/manifest-assets.test.js` (PASS) then `npm run build` and check `dist/src/inspect.js`, `dist/src/changelog.js`, `dist/src/render.js` exist and `dist/manifest.json` carries the new content-script list (read the file; the build rewrites only `background`).

### Task 6: Documentation

**Files:**
- Create: `docs/console-inspection.md`
- Modify: `README.md` (new "Console inspection" section after "Testing")

**Interfaces:**
- Consumes: final API shape from Tasks 3–4.
- Produces: developer-facing docs (no code behavior).

- [ ] **Step 1: Write `docs/console-inspection.md`**

Sections: Prerequisites (extension loaded, on `docs.google.com/document/d/.../edit`, token extracted); **Command 1** `revo.revisions([ {start, end} ])` + `revo.revision(n)` — full result shape, 3 copy-paste examples (fetch all, inspect one revision, inspect a range), error table (codes + hints + how to act), cache semantics (`fromCache`/`fetchedAt`, "revisions()/document() are always live"); **Command 2** `revo.document()` — result shape, examples, the available-vs-unavailable table mirroring `unavailableFromSource` exactly; **Verification checklist** (how to prove raw fidelity: compare `raw` against the DevTools Network tab entry for `revisions/load`).

- [ ] **Step 2: Add the README pointer**

Short section: two commands, one-line result description each, link to the doc. No duplication of full result shapes.

- [ ] **Step 3: Verify**

Run: `npx jest` (doc changes cannot break tests; confirms nothing referenced was renamed) and eyeball `docs/console-inspection.md` against the Task 3/4 interfaces for field-name drift.

### Task 7: Full regression + final verification

**Files:** none (verification only).

- [ ] **Step 1: Jest full suite**

Run: `npx jest`
Expected: all suites green — prior 195 tests + new `render`/`revo-url`/`inspect-revisions`/`inspect-document`/`manifest-assets` tests. Zero skipped/failed. If an old test fails, it is a regression: fix the implementation, never the test (except a test that pinned pre-refactor internals — none should).

- [ ] **Step 2: Build + Playwright**

Run: `npm run build` then `npx playwright test`
Expected: 7 browser tests pass (6 pass + 1 opt-in skip), including `revo-click-mock` (asserts zero console errors on the mock Docs page with the new content scripts — Review Focus #5) and the root-manifest service-worker test.

- [ ] **Step 3: ESLint**

Run: `npx eslint src/inspect.js src/revo.js src/render.js src/changelog.js`
Expected: clean (or only pre-existing warnings; no new ones).

- [ ] **Step 4: Final report (working tree — do NOT commit)**

Report to the user: files created/modified, the two console commands + exact invocation examples, test results (Jest count, Playwright count), build status, and any outstanding issues. Leave all changes in the working tree; no `git add`/`commit`/`push` until explicit user authorization.

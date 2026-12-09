# REVO Console Inspection — Design (short)

**Date:** 2026-12-08 · **Status:** approved · **Size:** small change (one new module, small refactors, tests, docs)

## Intent

Give a developer inspecting a Google Doc in DevTools two console commands that run **in the page's content-script context**, reusing the extension's existing token, request, parsing, and reconstruction logic:

1. `revo.revisions()` / `revo.revision(n)` — retrieve the document's revision history **exactly as Google Docs returns it** (raw wire bytes, untouched `[op, timestamp, uid, revno]` tuples, `ibi`/`si`/`ei` offsets), with per-revision inspection.
2. `revo.document()` — expose the **current document exactly as the existing script sees it** (the `render.js` character-tab reconstruction), with explicit structure and an explicit list of what the source cannot provide.

## Approach (picked)

Extend the existing `window.revo` namespace with a new classic content script `src/inspect.js`, loaded in the manifest alongside `src/helpers.js`. The page reuses the *same* `src/changelog.js` and `src/render.js` code the background worker already runs, via a `helpers.js`-style conditional export guard. No CLI, no new pipeline, no duplicated request logic.

**Rejected alternatives:**
- Paste-into-DevTools snippet — cannot reuse `revo.js`'s token/URL logic; duplicates the pipeline.
- Background-side API — the token lives in the page's main world; "as the script sees it" is a page-context concept.
- Stored-data (IndexedDB) fallback — stored rows are a *normalized derivative* (`message-router` flattens tuples before saving); presenting them as "the script's view" would violate the no-invention rule.

## Explicit requirements (from approver, 2026-12-08)

1. **Preserve raw data.** `revo.revisions()` returns the exact response, **including the `)]}'` anti-XSSI prefix** (unlike `revo.getChangelog`, which strips it before forwarding). Tuples and offsets are never mutated; the parsed view is read-only over the same objects.
2. **Single source of truth.** Shared URL construction extracted from `revo.getChangelog`/`revo.getRevisionCount` — no duplicated request logic.
3. **Document accuracy.** `revo.document()` output separates three zones: `sourceData` (actual wire data), `reconstructed` (what `render.js` builds from it), and `unavailableFromSource` (structural information the source genuinely does not contain, each with a one-line reason). Nothing is invented or inferred.
4. **No silent fallbacks.** Missing token, invalidated extension context, HTTP 403, and parse failures each produce a clear, structured, actionable error (stable `code`, human `message`, `hint`, and — where relevant — the raw response kept attached so it can still be inspected).
5. **Explicit caching.** `revo.revisions()` **always fetches live** (never returns stale data). Only `revo.revision(n)` reuses the most recent fetch, and only when `n` falls inside the cached range; the result is tagged `fromCache: true` + `fetchedAt` so staleness is visible, never implicit. `revo.document()` always fetches live.
6. **Compatibility.** Existing extension behavior (button workflow, changelog pipeline, playback, stats) is unchanged; all 195 Jest tests and 7 Playwright tests keep passing. `changelog.js`/`render.js` gains only export guards (same behavior in Node/background bundle).

## Design

### New file: `src/inspect.js`

Browser-global script (classic, no `require` at runtime) that attaches to `window.revo`; also carries a conditional `module.exports` for Jest. Uses `globalThis.RevoChangelog` / `globalThis.RevoRender` (the guarded globals) — no re-implementation of parsing/rendering.

```js
revo.revisions([options])            // options: { start = 1, end = revo.revisionCount }
  -> Promise<RevisionsResult>

revo.revision(n)                     // inspects one revision; cache-aware
  -> Promise<RevisionSlice>

revo.document()                      // live fetch, never cached
  -> Promise<DocumentView>
```

**`RevisionsResult`** (all data read-only over the fetched objects; `Object.freeze`-wrapped where cheap):
```js
{
  docId, url,
  raw:          // exact response text, `)]}'` prefix preserved
  payload:      // JSON.parse of the stripped body — the exact wire object
  changelog:    // payload.changelog verbatim: [ [op, timestamp, uid, revno], ... ]
  userMap:      // payload.userMap || null
  revisionCount,// last tile `end` / max revno seen
  fetchedAt,
  revision(n)   // exact tuple(s) for one revno (grouped, unmutated)
}
```

**`RevisionSlice`** for `revo.revision(n)`:
```js
{
  revno, source: 'cache' | 'live', fetchedAt,
  tuples: [ [op, timestamp, uid, revno], ... ]   // exact, unmutated
}
```
Cache rule (requirement 5): cache holds `{ docId, start, end, fetchedAt, raw, payload, changelog }` from the last `revisions()` fetch. `revision(n)` serves from cache only when `docId` matches and `start <= n <= end`; otherwise it performs a live fetch whose range covers `n`. The result always carries `fetchedAt`, so "which moment is this" is never a guess.

**`DocumentView`** (requirement 3 — three explicit zones):
```js
{
  docId, fetchedAt,
  sourceData: {                      // ACTUAL source — verbatim, never transformed
    raw, url, payload, changelog, userMap, revisionCount
  },
  reconstructed: {                  // what the existing script builds from it
    lastContentRevision: { revno, timestamp, uid, type },
    tabs: { [tabName]: {
      tabName, characterCount,
      text,                          // exact character stream
      cells,                         // verbatim cell objects incl. any source fields
      paragraphs:  [{ index, charStart, charEnd }],        // from \n cells
      suggestions: [{ kind, startChar, endChar }]           // ty === 'sug' | 'sugd'
    } },
    rendered                         // exact HTML snapshot render.js produces
  },
  unavailableFromSource: [          // NOT inferable — explicit, never fabricated
    { item: 'page breaks',           reason: 'the changelog is character-level deltas; Docs computes pages at render time from content + page settings, which this pipeline never sees' },
    { item: 'section breaks / section layout / margins / page size', reason: 'layout settings are not part of the revisions/load content stream' },
    { item: 'headers and footers',   reason: 'separate content streams, not captured by this endpoint' },
    { item: 'table objects',         reason: 'tables are not encoded as objects in the character deltas' },
    { item: 'named styles / character formatting', reason: 'ops record content deltas (and suggestion state via cell ty), not style metadata' }
  ],
  notes: '...'
}
```

### Error handling (requirement 4)

All rejections are `Error` instances augmented with:
```js
{ code, message, hint, ...context }
```
| `code` | Trigger | `hint` |
|---|---|---|
| `TOKEN_MISSING` | `revo.token` unset (injected.js not run / no token in `_docs_flag_initialData`) | open the doc in the extension-enabled browser, or call after the page settled |
| `CONTEXT_INVALIDATED` | `revo.extensionContextValid()` false | reload the page to re-attach the content script |
| `HTTP_403` | 403 from `revisions/load` | doc likely not editable by your account; raw body kept on the error |
| `HTTP_ERROR` | other non-2xx | keep `status` + `raw` |
| `PARSE_FAILED` | body not parseable even by `changelog.js`'s last-line scan | keep `raw` so the exact bytes can be inspected |
| `NO_TOKEN_IN_BASE` / `BASE_URL_MISSING` | `meta[itemprop=url]` absent or unmatchable | open an actual Google Docs edit URL |

### Refactors (behavior-preserving)

- **`src/revo.js`**: extract `revo.getDocsBaseUrl()` (the `meta[itemprop=url]` match used by both `getRevisionCount` and `getChangelog`) and `revo.buildRevisionsUrl('load' | 'tiles', { docId, token, start, end })`. Both existing functions call these; `inspect.js` calls them too. No change to emitted URLs, headers, or control flow.
- **`src/changelog.js` / `src/render.js`**: replace bare `module.exports = {...}` with the `helpers.js` guard pattern — `module.exports` when in Node/CommonJS, plus `globalThis.RevoChangelog` / `globalThis.RevoRender` in browser contexts. Pure functions, no side effects; esbuild's CJS interop keeps the background bundle working.
- **`manifest.json`**: content-script `js` list becomes `lib/jquery.js, lib/jquery.scrollTo.min.js, lib/moment.js, src/helpers.js, src/changelog.js, src/render.js, src/revo.js, src/inspect.js`.
- **`scripts/build.mjs`**: add `changelog.js`, `render.js`, `inspect.js` to the `contentScripts` copy list so `dist/` carries them.

### Tests

- New `tests/inspect.test.js` (Jest/jsdom), reusing the wire-format fixture style of `tests/changelog-format.test.js` (`)]}'` prefix, real tuple shapes, `i.bi`/`i.s` nesting):
  - `revisions()` returns `raw` byte-identical to the mock response (prefix intact); `payload.changelog` deep-equals the original tuples; no mutation (`ibi`/`si`/`ei` intact, nested `i` objects intact).
  - URL/header construction matches `getChangelog`'s existing shape (regression: `getChangelog` still produces the identical URL).
  - Error codes: `TOKEN_MISSING`, `HTTP_403` (raw kept), `PARSE_FAILED` (raw kept).
  - Cache: `revision(n)` inside range → `fromCache`-equivalent tagging, zero extra fetches; outside range → live fetch; `revisions()` after document change is never served from cache.
  - `document()`: hand-computed paragraph/suggestion/position expectations from a known fixture; `rendered` equals `render.js`'s output; `unavailableFromSource` contains every required item with reasons; three zones present and distinct.
- Full regression: `npx jest` (195 tests) + `npx playwright test` (7 tests) must pass unmodified.

### Docs

- New `docs/console-inspection.md`: prerequisites (extension loaded, on a Docs edit URL), both commands, arguments, full result shapes, copy-paste examples, and the available-vs-unavailable table (the same content as `unavailableFromSource`, so a reader can verify claims against the source).
- `README.md`: short "Console inspection" section pointing at the doc.

## Non-goals

- No CLI, no new npm dependencies, no background-service-worker changes, no IndexedDB schema changes.
- No reconstruction of page/section/header/footer structure (explicitly unavailable — reported, not invented).

## What's left to the builder

- Exact test fixture choice (extend the existing `changelog-format` fixtures rather than inventing new wire shapes).
- Freezing strategy: freeze only result-shape wrappers where it costs nothing; never deep-freeze shared objects that the pipeline also uses.
- Keeping `inspect.js` readable with the same comment style as `revo.js` (why-comments at non-obvious spots).

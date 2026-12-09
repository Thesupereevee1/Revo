# Console Inspection

Two DevTools-console commands that inspect the document you are viewing,
built into the existing REVO content scripts. Nothing to install; no new
build step. They reuse the extension's existing authentication context
(the token the extension reads from the page into `revo.token` on
`window.revo`), the shared `revo.buildRevisionsUrl()` /
`revo.getDocsBaseUrl()` URL construction (also on `window.revo`), `src/changelog.js` parsing, and `src/render.js`
reconstruction. No request logic or rendering is duplicated.

## Prerequisites

1. Build + load the extension (`npm run build`, load `./dist`).
2. Open a Google Doc in **edit mode** (`https://docs.google.com/document/d/<id>/edit`)
   with the extension active.
3. Wait for the page (and token) to finish loading. In DevTools console:

```js
REVO.revisions();   // public API is `window.REVO`; `window.revo` is owned by the toolbar button
```

`REVO.revisions`, `REVO.revision`, `REVO.document` are all `async`;
they return **Promises**. `await` them (DevTools console lets you
`await` at top level; otherwise `.then(...)`).

> Failures reject with a structured error `{ code, hint, message, [raw], [status], [cause] }`
> — never silently empty results. See **Errors**.

---

## Command 1 — Exact revision retrieval

### `REVO.revisions([options])`

Fetch the document's complete revision history (or a range) **in the
original Google Docs wire format**. Always performs a live fetch;
never served from cache.

**Arguments**

| `options` key | Type | Default | Meaning |
|---|---|---|---|
| `start` | number | `1` | first revision to request (`revisions/load` `start`) |
| `end` | number | current revision count from `revo.revisionCount` / `revisions/tiles` | last revision to request (`revisions/load` `end`) |

No arguments = full history. If `end` is not known, REVO first uses its
existing revision-count mechanism (`revo.getRevisionCount()` →
`revisions/tiles`); if it still can't be known, you get
`END_UNAVAILABLE` — nothing is guessed. You can always pass
`{ end: n }`.

**Returns `Promise<RevisionsResult>`**

```js
{
  docId,                 // document id
  url,                   // exact revisions/load URL requested
  raw,                   // byte-exact response, INCLUDING the leading `)]}'` anti-XSSI prefix; nothing stripped/reformatted
  payload,               // parsed wire object (untouched)
  changelog,             // exact revision list, verbatim; NO normalization
  userMap,               // payload.userMap ?? null (uid -> { name, ... })
  range,                 // { start, end } actually requested
  fetchedAt,             // ISO timestamp of this fetch
  revision(n)            // -> exact tuple(s) for one revision; nothing mutated
}
```

**Revision format.** Google Docs `revisions/load` returns `changelog`
as an array of **`[op, timestamp, uid, revno]` tuples**. `op` keeps
every field Google sent; insertions use `ibi` + `s` (or `i.bi` /
`i.s`); deletions use `si` / `ei`; other ops (`iss`, `dss`, `msfd`,
`mlti`, `nm`, `ac`, `ucp`, `rplc`, `ds`, `is`, ...) pass through
untouched. Character-position offsets — `ibi`, `si`, `ei`, `i.bi` —
are preserved exactly. (The `render.js`/`message-router` pipeline that
feeds playback *normalizes* these tuples into a simpler internal form;
that derivative is separate. The commands here expose what Google
actually returned.)

**Per-revision inspection.** Two ways:

```js
const r = await REVO.revisions();
r.revision(42);              // exact tuple(s) for revision 42 (nothing transformed)

// or, without holding `r`:
await REVO.revision(42);     // -> { revno, fromCache, fetchedAt, tuples }
```

### `REVO.revision(n)`

Inspect one revision by revno. **Argument:** `n`, positive integer.

**Returns `Promise<RevisionSlice>`**

```js
{
  revno: n,
  fromCache: boolean,   // served from the last revisions() fetch?
  fetchedAt,            // when the underlying data was fetched (cache time, if fromCache)
  tuples: [ [op, timestamp, uid, revno], ... ]   // exact tuple(s) for revision n, verbatim
}
```

A revision can contain several tuples (one `revisions/load` range may
hold multiple ops per revision); `tuples` returns them all. Revisions
with no content-affecting ops (e.g. `nm`, `ac`, `ucp`, `msfd`-only)
return whichever tuples Google recorded for that revno.

### Cache semantics (explicit — nothing silently stale)

- `REVO.revisions()` **always fetches live**; it does not read or
  serve cache. If the document has changed, you get current data.
- `REVO.revision(n)` serves from `REVO._inspectCache`... i.e. the
  `REVO._inspectCache` recorded by your last `REVO.revisions()` call
  **only when** `docId` matches and `start <= n <= end`. Result:
  `fromCache: true`, `fetchedAt` = time of the original fetch.
  Anything else triggers a live fetch (`fromCache: false`).
- `REVO.document()` **always fetches live.**
- Nothing polls; run the command again to refresh.

### Compare two revisions

```js
const all = await REVO.revisions();

const a = all.revision(41);
const b = all.revision(42);

console.log(a);          // inspect
console.log(b);

// e.g. print inserted/deleted snippets
for (const [op, ts, uid, revno] of b.tuples) {
  if (op.ty === 'is' || op.ty === 'iss') { console.log(op.ibi, op.s); }
  if (op.ty === 'ds' || op.ty === 'dss') { console.log(op.si, op.ei); }
}
```

To diff two revisions, save `a`, `b` to JSON and diff them offline;
REVO itself diffs via playback, not this inspection command. Because
the tuples are exact, nothing in `a`/`b` has been rewritten by REVO.

### Copy raw response byte-exactly

```js
const r = await REVO.revisions();
r.raw;                       // string incl. `)]}'\n`
navigator.clipboard.writeText(r.raw);
```

To compare against Google itself, open DevTools → Network, find
`revisions/load`, right-click → Copy → Copy Response. `r.raw` should
match what was on the wire (modulo transport-level chunking).
```

---

## Command 2 — Current document inspection

### `REVO.document()`

Retrieve the **current document exactly as the existing script sees
it**: REVO's content pipeline reads the raw `revisions/load` changelog
for this document, and `src/render.js` replays it into a per-tab
**character cell array** plus per-revision rendered snapshots. The
document's current state = the final reconstructed tab(s). No
arguments.

**Returns `Promise<DocumentView>`** — three explicitly separated zones,
plus `notes`, `docId`, `fetchedAt`.

#### `sourceData` — actual source data (verbatim; never transformed)

```js
{
  raw,                 // byte-exact revisions/load response (incl. `)]}'`)
  url,                 // revisions/load URL fetched
  payload,             // parsed wire object
  changelog,           // exact [op, timestamp, uid, revno] tuples (or synthetic `changes`), unmutated
  userMap,             // author map ?? null
  range                // { start, end } requested
}
```

#### `reconstructed` — reconstructed output (what `render.js` builds; clearly *derived*, not source)

```js
{
  lastContentRevision: { revno, timestamp, uid, type, tab } | null,   // which op produced current state
  tabs: {
    [tabName]: {                    // e.g. 't.0', 't.1'; per-tab views
      tabName,
      characterCount,               // number of cells
      text,                         // exact character stream (one char per cell; '\n' = paragraph boundary)
      cells,                        // verbatim cells: { s: string, ty?: 'sug' | 'sugd' }
      cellFields,                   // own-keys actually observed on cells (nothing invented)
      paragraphs: [{                // explicit paragraph boundaries
        index,                      // paragraph number
        charStart,                  // first cell index in the paragraph
        charEnd,                    // `\n` boundary index, or last cell for trailing paragraph
        empty?                      // true when the paragraph has no cells
      }],
      suggestions: [{               // explicit suggestion spans (merged runs); `iss` -> sug; `msfd` -> sugd
        kind,                       // 'sug' (suggested insertion) | 'sugd' (suggested deletion)
        startChar,
        endChar
      }],
      rendered                      // EXACT HTML snapshot render.js produces for the current tab (`.progress` + `.content`)
    }
  }
}
```

Rendering conventions inherited verbatim from `src/render.js`: one
character per cell; `\n` cells render `</p><p>`; `sug` cells render a
suggested-insertion `<span>`; `sugd` cells render a
suggested-deletion `<span>`. Escaped `&`, `<`, `>`. Nothing is added.

#### `unavailableFromSource` — explicitly NOT invented or inferred

Required output. Each entry `{ item, reason }`. The following are
**not available from this source**, and REVO reports that fact instead
of fabricating structure:

| item | why it is unavailable |
|---|---|
| **page breaks** | the changelog is character-level deltas; Docs computes pages at render time from content + page settings, which this pipeline never sees |
| **section breaks / section layout / margins / page size** | section boundaries + layout settings are not part of the `revisions/load` content stream |
| **headers and footers** | separate content streams; not captured by this endpoint |
| **table objects** | tables are not encoded as objects in the character deltas |
| **named styles / character formatting** | `render.js` reconstructs content + suggestion state only; no named-style/formatting metadata reaches it. Any style fields in raw ops are preserved verbatim in `sourceData`; nothing is rendered or invented. |

Anything `render.js` *did* find in the source appears in `reconstructed`;
anything it couldn't appears here. Nothing else is inferred (no invented
page breaks, no synthesized section/header/footer structure, no guessed
tables, no fabricated styles).

#### `notes`

One-paragraph reminder of how to read `sourceData` vs `reconstructed`
vs `unavailableFromSource`.

### Examples

```js
// Inspect the current document (rendered + structure + provenance)
const dv = await REVO.document();

dv.reconstructed.tabs['t.0'].text;          // current character stream
dv.reconstructed.tabs['t.0'].paragraphs;    // paragraph boundaries
dv.reconstructed.tabs['t.0'].suggestions;   // suggestion spans
dv.reconstructed.tabs['t.0'].rendered;      // HTML snapshot the script renders

// which tabs exist
Object.keys(dv.reconstructed.tabs);

// what can't be known from this source
dv.unavailableFromSource;

// verify source vs reconstructed
dv.sourceData.changelog;                    // raw ops
dv.reconstructed.lastContentRevision;       // last op that changed content
```

---

## Errors (no silent fallbacks, no invented output)

Rejected `code` | Trigger | Actionable `hint`
--- | --- | ---
`DOC_ID_MISSING` | no document id in URL (and no `meta[itemprop=url]` fallback) | open `docs.google.com/document/d/<id>/edit`
`REVO_NAMESPACE_MISSING` | `revo.js`/`inspect.js` not injected, or missing `revo.buildRevisionsUrl` | ensure content scripts are loaded; reload the page
`TOKEN_MISSING` | `REVO.token` empty (token not extracted from `_docs_flag_initialData.info_params.token`) | wait for page load; re-open the doc; retry
`BASE_URL_MISSING` | `meta[itemprop=url]` missing / not a Google Docs URL | run on an open Google Docs edit page
`END_UNAVAILABLE` | revision count can't be known and `end` not passed | pass `{ end: n }`; or retry after `revisions/tiles` loads
`AJAX_UNAVAILABLE` | jQuery `$.ajax` unavailable | ensure jQuery loaded
`HTTP_401` | Google Docs returned 401 (`.raw`, `.status` kept) | your session **token is invalid or expired**; reload the document page; retry
`HTTP_403` | Google Docs returned 403 for `revisions/load` (`.raw`, `.status` kept) | you may not have **edit** access; check sharing; refresh; retry
`HTTP_ERROR` | other HTTP failure (`.status`, `.raw` kept) | check connection + session; refresh; retry
`PARSE_FAILED` | response empty or not parseable as the documented wire format (`.raw`, `.cause?` kept; **raw bytes are still attached**) | retry; inspect `e.raw`
`CHANGELOG_UNAVAILABLE` | `src/changelog.js` not loaded | check content-script order
`RENDER_UNAVAILABLE` | `src/render.js` not loaded | check content-script order
`INVALID_REVISION` | `n` not a positive integer | `REVO.revision(42)`

Nothing returns `null`/`[]` in place of an error; an empty document
rejects only on fetch/parse failure, otherwise returns `tabs: {}` /
`changelog: []` / `lastContentRevision: null` honestly.

## What stays untouched

- **Raw `revisions/load` bytes are not rewritten.** The pipeline's
  `REVO.getChangelog()` strips `)]}'` only when *forwarding to the
  playback renderer*; `REVO.revisions()` returns `raw` before any
  such processing.
- **Source tuples are never mutated.** `REVO.document()` reconstructs
  from `changelog.js`-*copied* entries; `render.js` does not mutate
  the caller's arrays. `REVO.revisions().changelog` is `JSON`-parse
  output you may inspect/copy; REVO does not re-shape `ibi` / `si` /
  `ei` / `i` / `revno` / `timestamp` / `uid`.
- **No new storage, no new network endpoints, no new permissions.**
  Same `revisions/load` request `REVO.getChangelog()` would make;
  same `x-same-domain` header; same token. Local only.
- **Existing commands are unchanged.** Button, playback, stats, and
  all previously working flows are untouched.

## How `REVO.*` reaches the DevTools console

Chrome content scripts run in an **isolated JS world**: properties set
on `window` there are invisible to the page's main world (where
DevTools console executes). The `<div id="revo">` toolbar button
(`src/revo.js`) also owns `window.revo` in the main world, so the
inspection namespace lives on `window.REVO` instead.

To bridge the two worlds, `src/inspect.js` injects
`src/revo-inspect-bridge.js` (a `web_accessible_resource`) as a
`<script>` tag into the page's main world. The bridge exposes
`window.REVO.revisions / REVO.revision / REVO.document` in the main
world, forwarding each call to the content script via shared-window
`CustomEvent`s (`REVO_INSPECT_REQUEST` → `REVO_INSPECT_RESPONSE`).
Only structured-clonable data crosses the boundary — no functions, no
`chrome.runtime`, no auth tokens.

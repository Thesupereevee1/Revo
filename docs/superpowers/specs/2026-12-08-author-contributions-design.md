# Design: Per-Author Contributions on the Stats Page

Date: 2026-12-08 — Status: Approved (approach 1: aggregate in background on request)

## Intent & Why

The stats page (`stats.html`) shows writing sessions as coarse per-session rows and
two time graphs with a single gray/uncolored point series. The user wants to see
**who wrote what, when, and where** — more detail than the session rollup — with
clear color coding and a legend. Sessions are aggregates that lose per-revision
detail, so the page should instead consume richer, freshly aggregated data.

Chosen approach: extend the existing `get-stats-data` message to also return
pre-computed per-author stats. Aggregation happens in the background worker
(service worker CommonJS bundle); the page never receives raw revisions.

## Goals

- Per-author contribution panel (compact rollup, not the full revision list).
- Both time graphs colored per author, with legends that name authors.
- Tooltips reveal the author at a point.
- Backward-compatible `get-stats-data` response (additive fields only).

## Non-Goals / Anti-Goals

- No schema changes (IndexedDB stores, versions, indexes untouched).
- No changelog pipeline changes (ingestion stays as-is).
- No third graph (no stacked activity-by-author chart).
- No unrelated refactoring of stats.js/message-router.
- Raw revisions are NOT sent to the page.

## Constraints

- Author names resolve through `authorMap` (in-memory `set-author-map` maps merged
  with the persisted `stats` row, as `get-stats-data` already does), falling back
  to the raw UID when a name is missing.
- Authors who appear only in `paste_events` (no revisions) must still appear.
- Overlapping session intervals for one author must not double-count active time.
- Zero-duration sessions and missing/invalid timestamps must degrade safely.
- Author colors must be stable and identical in the panel and both graphs.

## Backend Aggregation

New exported function in `src/computation.js`:

```
computeAuthorStats(revisions, sessions, pastes, authorMap) -> authorStats[]
```

- `revisions`: all revision rows for the doc (each carries `uid`, `timestamp`).
  Fetched in the handler via `dbService.getRevisions(docId, 0, Infinity)` —
  `getRevisions` already does the `docId` index `getAll`; passing `Infinity`
  simply skips the pagination slice. No new db-service method needed.
- `sessions`: `getSessions(docId)` rows (`uid`, `start_timestamp`,
  `end_timestamp`, `duration`).
- `pastes`: `getPasteEvents(docId)` rows (`uid`, `timestamp`).
- `authorMap`: may be `{}`.

Algorithm:

1. `uids` = union of `uid`s from revisions ∪ sessions ∪ pastes (skip null/undefined).
2. Per author:
   - `uid`, `name = (authorMap && authorMap[uid]) || uid`.
   - `revisions` = count of revision rows with that uid.
   - `pastes` = count of paste rows with that uid.
   - **Active time (overlap-safe):** take the author's session intervals
     `[start_timestamp, end_timestamp]`; drop rows where either bound is missing
     or not a finite number, or `end < start`; use `duration` when it is a
     finite number ≥ 0, otherwise `end - start`; then **merge overlapping/
     touching intervals** and sum the merged lengths. Zero-duration intervals
     contribute 0. (`computeSessions` already splits at a 10-minute gap, but
     merging makes the result safe against re-ingestion duplicates.)
   - `firstActive` / `lastActive` = min/max over the author's revision
     timestamps, valid session bounds, and paste timestamps; `null` when the
     author has none.
3. `totalActiveTime` = Σ per-author activeTime.
   `timeShare` = `totalActiveTime > 0 ? activeTime / totalActiveTime : 0`.
4. **Order (defines color stability):** sort by `activeTime` descending, then
   `uid` ascending (deterministic). This is the index the frontend uses to
   assign palette colors, so panel rows and graph series always agree.
5. All inputs empty/undefined → return `[]`.

Output shape (per author):

```
{ uid, name, revisions, pastes, activeTime, timeShare, firstActive, lastActive }
```

## API Response (`get-stats-data` in `src/message-router.js`)

Additive only — existing fields keep their names and semantics:

```
{
  sessions,            // unchanged
  authorMap,           // unchanged (merged in-memory + persisted)
  timeline,            // unchanged ({ timeline } or null)
  authorStats: [...]   // NEW, [] on the empty/DB-failure shapes too
}
```

- Success path: compute `authorStats` via `computeAuthorStats` and include it.
- Failure path (DB down): `{ sessions: [], authorMap: {}, timeline: null,
  authorStats: [], error }` — graceful, same as today's failure shape.
- The page's array guards (`Array.isArray`) make it safe either way.

## Author Contributions Panel (stats.html + src/stats.js)

New section after the "Writing sessions" table:

```
<h2>Author contributions</h2>
<table id="author_contributions">
  <thead><tr><th>Who</th><th>Revisions</th><th>Active time</th><th>Share</th><th>Pastes</th></tr></thead>
  <tbody></tbody>
</table>
```

- One row per `authorStats` entry, in order.
- Row 1 cell: a small color swatch (inline `background-color`) + name.
- "Active time" formatted with the existing `msToTime`.
- "Share" = percent + a thin bar (`<div class="share-bar"><div style="width:X%"></div></div>`),
  0% when `timeShare` is 0.
- Whole section hidden when `authorStats` is empty.
- Small styles go in `css/stats.css` (swatch, share bar) — no new files.

## Graph Color Coding

In `renderTimelineGraphs`, receive `authorStats` (and derive a `uid → {name, color}`
map) instead of rendering a single gray/uncolored series:

- Fixed palette (8 distinct colors) defined once in `src/stats.js`; color for
  author = `palette[index % palette.length]` where `index` is the author's
  position in `authorStats` order. Because the panel renders in the same order,
  swatch colors always match graph dot colors.
- **Positions graph ("position in doc"):** one scatter series per author
  (`data` = that author's points from the timeline, which already carries
  `uid`; `name` = author name; `color` = its palette color). Timeline points
  whose uid is not in `authorStats` (data drift) fall into a single gray
  "unknown" series so no dots are lost.
- **Mini timeline graph:** the red "activity" scatter is split the same way
  (per-author dot series, same colors); the "document length" blue area series
  is unchanged.

## Legend

Mechanism is unchanged (per-graph `Rickshaw.Graph.Legend`), but content improves
automatically because series names are now author names:

- `#timeline_legend` → each author's name (swatch = author color) + "document length".
- `#position_legend` → each author's name (+ "unknown" only when drift exists).

The legend is therefore the who-is-who key; the panel duplicates it with numbers.

## Tooltip Behavior

- **Mini graph** `HoverDetail`: x-axis value formatted as full date + time
  (existing behavior), series rows now show author names.
- **Positions graph**: add a `HoverDetail` whose `xFormatter` finds the nearest
  timeline point (binary/linear search over the timestamp-sorted timeline) and
  renders `author name — "doc length N, position M"`; falls back to plain
  date text when no point exists.

## Test Plan (TDD)

- `tests/author-stats.test.js` (new): `computeAuthorStats` — name resolution +
  UID fallback; paste-only author included; union of sources; overlapping
  sessions merged (no double count); zero-duration/invalid-session rows;
  `timeShare` when total is 0; deterministic order.
- `tests/message-router*.test.js` (extend): `get-stats-data` response includes
  `authorStats` computed from mocked db rows; failure shape includes
  `authorStats: []`; existing session/timeline fields unchanged (backward
  compat assertions).
- `tests/stats.test.js` (extend): exported helper(s) for the uid→color mapping
  and per-author series construction (so palette logic is unit-testable without
  a DOM/Rickshaw).
- Playwright: run existing suite; stats.html structural test updated if needed.
- Rebuild `dist/` (`node scripts/build.mjs`) so the bundled worker carries the
  new handler.

## Files Touched

- `src/computation.js` — add `computeAuthorStats` (+ export).
- `src/message-router.js` — `get-stats-data` adds `authorStats` to both paths.
- `src/stats.js` — panel rendering, per-author series, legend names, tooltip,
  palette helper (exported for tests).
- `stats.html` — new "Author contributions" section + table.
- `css/stats.css` — swatch + share-bar styles.
- `tests/author-stats.test.js` (new), `tests/message-router*.test.js`,
  `tests/stats.test.js` — coverage above.
- Docs: `MODERNIZATION_SUMMARY.md` recent-changes entry.

## Remaining Issues (accepted)

- `timeShare` measures *active time*, not keystrokes — paste-only authors can
  have a large revision count and 0% share; the panel shows both numbers so it
  stays honest.
- Colors are positional (by activity rank), so a new top contributor can shift
  others' colors between loads — acceptable; stability is within a load.

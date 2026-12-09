// ============================================================
// inspect.js — Console inspection commands for the current doc.
//
//   REVO.revisions([options])  -> exact revision history (raw +
//                                 untouched wire tuples); options:
//                                 { start?, end? }
//   REVO.revision(n)           -> exact tuple(s) for one revision;
//                                 cache-aware, individual inspection
//   REVO.document()            -> current document exactly as the
//                                 existing script sees it: three
//                                 explicit zones (sourceData /
//                                 reconstructed / unavailableFromSource)
//
// Reuses src/revo.js auth + URL construction, src/changelog.js
// parsing, src/render.js reconstruction. Nothing here re-implements
// request logic or mutates source data. All failures reject with a
// structured error { code, message, hint, [raw], [status], [cause] }.
//
// Cache (exclusive): REVO.revisions() + REVO.document() ALWAYS fetch
// live. REVO.revision(n) may serve from the last REVO.revisions()
// fetch iff same docId and start <= n <= end; results are tagged
// `fromCache` + `fetchedAt`. No silently stale data.
// ============================================================

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define(['jquery'], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('jquery'));
  } else {
    factory(jQuery);
  }
}(this, function ($) {
  'use strict';

  var repo = null;   // window.REVO namespace; attached at the bottom of this file

  // ----------------------------------------------------------------
  // Errors
  // ----------------------------------------------------------------
  function inspectError(code, message, hint, extra) {
    var err = new Error(message + (hint ? ' Hint: ' + hint : ''));
    err.code = code;
    err.hint = hint || null;
    err.inspect = true;
    if (extra) { Object.keys(extra).forEach(function (k) { err[k] = extra[k]; }); }
    return err;
  }

  // ----------------------------------------------------------------
  // Namespace + shared modules
  // ----------------------------------------------------------------
  // The inspection API commands (revisions / revision / document) live on
  // window.REVO — collision-free, never on window.revo. The toolbar button
  // <div id="revo"> owns that name in the page's main world.
  //
  // However, the *shared auth + URL functions* (getDocId, token,
  // buildRevisionsUrl, getDocsBaseUrl, revisionCount, revisionReady) live
  // on window.revo — set there by src/revo.js. requireRevo() reads them
  // from window.revo, while the commands themselves are exposed on
  // window.REVO. These are two different objects in the browser; both
  // namespaces coexist.
  //
  // Chrome content scripts run in an isolated JS world: JS properties set
  // here are NOT visible to the page's main world (where DevTools console
  // runs). A main-world bridge script (injected below) exposes REVO.* to
  // DevTools via shared-window CustomEvents, mirroring the existing
  // injected.js <-> revo.js tokenExtracted pattern. No auth tokens or
  // privileged extension functionality cross the boundary.
  function requireRevo() {
    var r = (typeof window !== 'undefined') ? window.revo : null;
    if (!r || typeof r.getDocId !== 'function') {
      throw inspectError('REVO_NAMESPACE_MISSING',
        '[REVO.inspect] src/revo.js has not loaded; window.revo is missing',
        'ensure the REVO content scripts are injected on this page and retry');
    }
    return r;
  }

  function changelogApi() {
    var c = (typeof globalThis !== 'undefined' && globalThis.RevoChangelog) ||
            (typeof window !== 'undefined' && window.RevoChangelog) || null;
    if (!c || typeof c.parseChangelogPayload !== 'function') {
      throw inspectError('CHANGELOG_UNAVAILABLE',
        '[REVO.inspect] src/changelog.js is not loaded',
        'ensure changelog.js is injected before inspect.js');
    }
    return c;
  }

  function renderApi() {
    var r = (typeof globalThis !== 'undefined' && globalThis.RevoRender) ||
            (typeof window !== 'undefined' && window.RevoRender) || null;
    if (!r || typeof r.reconstructFinalState !== 'function') {
      throw inspectError('RENDER_UNAVAILABLE',
        '[REVO.inspect] src/render.js is not loaded',
        'ensure render.js is injected before inspect.js');
    }
    return r;
  }

  // ----------------------------------------------------------------
  // Small utilities
  // ----------------------------------------------------------------
  function parseRevisionCount(value) {
    if (value === null || value === undefined || value === '') { return null; }
    var digits = ('' + value).replace(/,/g, '');
    var n = parseInt(digits, 10);
    return isNaN(n) ? null : n;
  }

  function stripAntiXssi(s) {
    return String(s === null || s === undefined ? '' : s).replace(/^\)\]\}'\s*/, '');
  }

  function isEmptyPayload(raw) { return !stripAntiXssi(raw).trim(); }

  // Exact tuple(s) for revision `n`, verbatim (no mutation, no
  // re-shaping). Supports Google `[op, timestamp, uid, revno]`
  // tuples and synthetic `{revno,...}` entries.
  function revisionTuples(list, n) {
    var wanted = Number(n);
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (t) {
      if (Array.isArray(t)) { if (Number(t[3]) === wanted) { out.push(t); } }
      else if (t && typeof t === 'object') { if (Number(t.revno) === wanted) { out.push(t); } }
    });
    return out;
  }

  // ----------------------------------------------------------------
  // Fetch (single request path; shared URL construction lives in
  // repo.buildRevisionsUrl — nothing is duplicated here)
  // ----------------------------------------------------------------
  function fetchRaw(url) {
    return new Promise(function (resolve, reject) {
      $.ajax({
        type: 'get',
        url: url,
        headers: { 'x-same-domain': 1 },
        // raw text; Google prefixes `)]}'\n`. We keep it byte-exact.
        dataType: 'text',
        success: function (responseText) {
          resolve(responseText === null || responseText === undefined ? '' : String(responseText));
        },
        error: function (jqXHR) {
          var status = (jqXHR && jqXHR.status) ? jqXHR.status : 0;
          var rawBody = (jqXHR && jqXHR.responseText) ? String(jqXHR.responseText) : '';
          if (status === 401) {
            reject(inspectError('HTTP_401',
              '[REVO.inspect] Google Docs returned HTTP 401 for revisions/load',
              'your session token is invalid or expired; reload the document page and retry',
              { status: status, raw: rawBody }));
          } else if (status === 403) {
            reject(inspectError('HTTP_403',
              '[REVO.inspect] Google Docs returned HTTP 403 for revisions/load',
              'this document may not be editable by your account; check access, refresh, and retry',
              { status: status, raw: rawBody }));
          } else {
            reject(inspectError('HTTP_ERROR',
              '[REVO.inspect] revisions/load failed with HTTP ' + status,
              'check your connection + session; refresh the page and retry',
              { status: status, raw: rawBody }));
          }
        }
      });
    });
  }

  // ----------------------------------------------------------------
  // revo.revisions([options])
  // ----------------------------------------------------------------
  async function revisions(options) {
    options = options || {};
    var repo = requireRevo();

    var docId = repo.getDocId();
    if (!docId) {
      throw inspectError('DOC_ID_MISSING',
        '[REVO.inspect] no document id found in this URL',
        'open a Google Doc at docs.google.com/document/d/<id>/edit');
    }

    if (!repo.token) {
      throw inspectError('TOKEN_MISSING',
        '[REVO.inspect] no Google Docs token (revo.token is empty)',
        'wait for the page to finish loading; the extension reads _docs_flag_initialData.info_params.token; then retry REVO.revisions()');
    }

    if (typeof repo.buildRevisionsUrl !== 'function' || typeof repo.getDocsBaseUrl !== 'function') {
      throw inspectError('REVO_NAMESPACE_MISSING',
        '[REVO.inspect] repo.buildRevisionsUrl / repo.getDocsBaseUrl are missing',
        'ensure src/revo.js (current version) is loaded before inspect.js');
    }

    if (!repo.getDocsBaseUrl()) {
      throw inspectError('BASE_URL_MISSING',
        "[REVO.inspect] meta[itemprop='url'] is missing or is not a Google Docs URL",
        'run this on an open Google Docs document page');
    }

    var start = (options.start === undefined || options.start === null) ? 1 : options.start;
    var end = (options.end === undefined || options.end === null)
      ? parseRevisionCount(repo.revisionCount)
      : options.end;

    if (end === null || end === undefined) {
      // Reuse the existing revision-count mechanism (revisions/tiles);
      // never guess. Await repo's already-known `revisionReady`.
      try { if (typeof repo.getRevisionCount === 'function') { repo.getRevisionCount(); } } catch (e) { /* leave unknown */ }
      try { await repo.revisionReady; } catch (e2) { /* leave unknown */ }
      end = parseRevisionCount(repo.revisionCount);
    }
    if (end === null || end === undefined) {
      throw inspectError('END_UNAVAILABLE',
        '[REVO.inspect] revision count is not known',
        'pass { end: <n> } explicitly, or retry after the revision count loads');
    }

    var url = repo.buildRevisionsUrl('load', docId, repo.token, start, end);
    if (!url) {
      throw inspectError('BASE_URL_MISSING',
        "[REVO.inspect] could not match Google Docs base URL from meta[itemprop='url']",
        'run this on an open Google Docs document page');
    }

    if (typeof $ !== 'function' || typeof $.ajax !== 'function') {
      throw inspectError('AJAX_UNAVAILABLE',
        '[REVO.inspect] jQuery $.ajax is unavailable',
        'ensure jQuery is loaded before inspect.js');
    }

    var raw = await fetchRaw(url);   // throws structured HTTP errors

    if (isEmptyPayload(raw)) {
      throw inspectError('PARSE_FAILED',
        '[REVO.inspect] revisions/load returned an empty response',
        'retry; verify your access to this document',
        { raw: raw });
    }

    var payload;
    try { payload = changelogApi().parseChangelogPayload(raw); }
    catch (e) {
      throw inspectError('PARSE_FAILED',
        '[REVO.inspect] could not parse revisions/load response: ' + (e && e.message ? e.message : e),
        'see `raw` on this error for the exact unparsed response',
        { raw: raw, cause: e });
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw inspectError('PARSE_FAILED',
        '[REVO.inspect] revisions/load response was not a JSON object',
        'see `raw` on this error for the exact unparsed response',
        { raw: raw });
    }

    var changelogList = Array.isArray(payload.changelog) ? payload.changelog
      : (Array.isArray(payload.changes) ? payload.changes : []);
    var userMap = payload.userMap || null;
    var fetchedAt = new Date().toISOString();
    var range = { start: start, end: end };

    var result = {
      docId: docId,
      url: url,
      raw: raw,                 // byte-exact; `)]}'` prefix preserved
      payload: payload,         // exact wire object
      changelog: changelogList, // exact tuple array, unmutated
      userMap: userMap,
      range: range,
      fetchedAt: fetchedAt,
      revision: function (n) { return revisionTuples(changelogList, Number(n)); }
    };

    repo._inspectCache = {
      docId: docId,
      range: range,
      fetchedAt: fetchedAt,
      raw: raw,
      payload: payload,
      changelog: changelogList,
      userMap: userMap
    };
    // Keep the cache on the public REVO namespace so revision(n) can read
    // it regardless of whether window.revo and window.REVO are the same
    // object (tests alias them; in the real browser they are distinct).
    if (typeof window !== 'undefined') {
      window.REVO._inspectCache = repo._inspectCache;
    }
    return result;
  }

  // ----------------------------------------------------------------
  // REVO.revision(n)
  // ----------------------------------------------------------------
  async function revision(n) {
    var repo = requireRevo();
    var num = (typeof n === 'string') ? parseInt(n, 10) : n;
    if (typeof num !== 'number' || isNaN(num) || num < 1 || num % 1 !== 0) {
      throw inspectError('INVALID_REVISION',
        '[REVO.inspect] revision number must be a positive integer',
        'e.g. REVO.revision(42)',
        { received: n });
    }

    var docId = repo.getDocId();
    var cached = (typeof window !== 'undefined' && window.REVO)
      ? window.REVO._inspectCache
      : repo._inspectCache;
    if (cached && cached.docId === docId && num >= cached.range.start && num <= cached.range.end) {
      return {
        revno: num,
        fromCache: true,
        fetchedAt: cached.fetchedAt,
        tuples: revisionTuples(cached.changelog, num)
      };
    }

    var r = await revisions({ start: num, end: num });
    return {
      revno: num,
      fromCache: false,
      fetchedAt: r.fetchedAt,
      tuples: r.revision(num)
    };
  }

  // ----------------------------------------------------------------
  // REVO.document()
  // ----------------------------------------------------------------
  var UNAVAILABLE_FROM_SOURCE = [
    { item: 'page breaks',
      reason: 'the changelog is character-level deltas; Docs computes pages at render time from content + page settings, which this pipeline never sees' },
    { item: 'section breaks / section layout / margins / page size',
      reason: 'section boundaries + layout settings are not part of the revisions/load content stream' },
    { item: 'headers and footers',
      reason: 'separate content streams, not captured by this endpoint' },
    { item: 'table objects',
      reason: 'tables are not encoded as objects in the character deltas' },
    { item: 'named styles / character formatting',
      reason: 'render.js reconstructs content + suggestion state only; no named-style/formatting metadata reaches it. ' +
        'Any style fields present in raw ops are preserved verbatim in sourceData; nothing is rendered or invented.' }
  ];

  // Scan one tab's verbatim cell array. Cells are `{s, ty?}`,
  // one character per cell; `s === '\n'` marks paragraph boundaries;
  // `ty === 'sug'` suggested insertion; `ty === 'sugd'` suggested deletion.
  function scanCells(rawCells, tabName, render) {
    var cells = Array.isArray(rawCells) ? rawCells : [];
    var len = cells.length;
    var text = '';
    var cellFields = {};
    var paragraphs = [];
    var suggestions = [];
    var i;

    for (i = 0; i < len; i++) {
      var cell = cells[i];
      if (!cell) { continue; }
      text += cell.s === undefined ? '' : String(cell.s);
      Object.keys(cell).forEach(function (k) { cellFields[k] = true; });
    }

    // Paragraph boundaries. Paragraph `charEnd` = index of the `\n`
    // boundary cell for terminated paragraphs; `len - 1` for a trailing
    // paragraph; `empty: true` when the paragraph has no cells.
    var paraStart = 0;
    for (i = 0; i < len; i++) {
      if (cells[i] && cells[i].s === '\n') {
        var p = { index: paragraphs.length, charStart: paraStart, charEnd: i };
        if (paraStart === i) { p.empty = true; }
        paragraphs.push(p);
        paraStart = i + 1;
      }
    }
    if (len > 0) {
      var trailing = { index: paragraphs.length, charStart: paraStart, charEnd: len - 1 };
      if (paraStart >= len) { trailing.empty = true; }
      paragraphs.push(trailing);
    }

    // Suggestion spans (merged runs of `sug` / `sugd` cells).
    var runKind = null; var runStart = -1;
    for (i = 0; i < len; i++) {
      var kind = cells[i] && cells[i].ty === 'sug' ? 'sug'
        : (cells[i] && cells[i].ty === 'sugd' ? 'sugd' : null);
      if (kind === runKind) { /* extend run */ }
      else {
        if (runKind) { suggestions.push({ kind: runKind, startChar: runStart, endChar: i - 1 }); }
        runKind = kind; runStart = i;
      }
    }
    if (runKind) { suggestions.push({ kind: runKind, startChar: runStart, endChar: len - 1 }); }

    return {
      tabName: tabName,
      characterCount: len,
      text: text,
      cells: cells,               // verbatim source cells
      cellFields: Object.keys(cellFields).sort(),
      paragraphs: paragraphs,
      suggestions: suggestions,
      rendered: render.renderContent(cells)
    };
  }

  async function documentCommand() {
    requireRevo();
    var r = await revisions();   // ALWAYS live; repo.revisions() never reads cache

    var ch = changelogApi();
    var render = renderApi();

    var rawChanges = ch.extractChanges(r.payload);
    var normalized = ch.normalizeChanges(rawChanges);
    var finalState = render.reconstructFinalState(normalized);
    var tabsIn = (finalState && finalState.tabs) || {};
    var revisionList = (finalState && finalState.revisions) || [];

    var tabs = {};
    Object.keys(tabsIn).forEach(function (name) { tabs[name] = scanCells(tabsIn[name], name, render); });

    var last = revisionList.length ? revisionList[revisionList.length - 1] : null;
    var lastContentRevision = last ? {
      revno: last.revno, timestamp: last.timestamp, uid: last.uid, type: last.type, tab: last.tab
    } : null;

    return {
      docId: r.docId,
      fetchedAt: r.fetchedAt,

      // 1. ACTUAL source data — verbatim from Google Docs, never transformed.
      sourceData: {
        raw: r.raw,
        url: r.url,
        payload: r.payload,
        changelog: r.changelog,
        userMap: r.userMap,
        range: r.range
      },

      // 2. RECONSTRUCTED output — what the existing script (render.js) builds.
      reconstructed: {
        lastContentRevision: lastContentRevision,
        tabs: tabs
      },

      // 3. NOT available from this source — reported, never invented.
      unavailableFromSource: UNAVAILABLE_FROM_SOURCE.map(function (u) {
        return { item: u.item, reason: u.reason };
      }),

      notes: 'sourceData is the exact Google Docs revisions/load response; reconstructed is render.js output ' +
        'rebuilt from that response; unavailableFromSource lists structure the source does not provide. ' +
        'No unavailable structure is inferred or fabricated.'
    };
  }

  // ----------------------------------------------------------------
  // Attach to the collision-free window.REVO namespace
  // ----------------------------------------------------------------
  if (typeof window !== 'undefined') {
    var namespace = window.REVO = window.REVO || {};
    namespace.revisions = revisions;
    namespace.revision = revision;
    namespace.document = documentCommand;
    namespace._inspectCache = namespace._inspectCache || null;
    repo = namespace;
  }

  // ----------------------------------------------------------------
  // Main-world bridge for DevTools console access.
  //
  // Chrome content scripts run in an isolated JS world: JS properties set
  // on window here are NOT visible to the page's main world (where DevTools
  // console runs). We inject a <script> tag (src = revo-inspect-bridge.js,
  // a web_accessible_resource) into the page's main world that exposes
  // REVO.revisions / REVO.revision / REVO.document there, and the two
  // worlds communicate via shared-window CustomEvents
  // ('REVO_INSPECT_REQUEST' / 'REVO_INSPECT_RESPONSE'), exactly like the
  // existing injected.js <-> revo.js tokenExtracted pattern. Only
  // structured-clonable data crosses the boundary — no functions, no
  // chrome.runtime, no auth tokens.
  // ----------------------------------------------------------------
  if (typeof window !== 'undefined' && window.document) {
    (function installMainWorldBridge() {
      if (document.querySelector('script[data-revo-inspect-bridge]')) { return; }
      var bridgeSrc = window.revo ? window.revo.safeGetURL('src/revo-inspect-bridge.js') : '';
      if (!bridgeSrc) { return; }
      var bridge = document.createElement('script');
      bridge.setAttribute('data-revo-inspect-bridge', '1');
      bridge.src = bridgeSrc;
      (document.body || document.documentElement).appendChild(bridge);
    })();

    // Content-script side: answer requests forwarded from the main world.
    window.addEventListener('REVO_INSPECT_REQUEST', function (event) {
      if (!event || !event.detail) { return; }
      var req = event.detail;
      var fn = repo && typeof repo[req.method] === 'function' ? repo[req.method] : null;
      if (!fn) {
        window.dispatchEvent(new CustomEvent('REVO_INSPECT_RESPONSE', {
          detail: {
            id: req.id,
            error: {
              code: 'REVO_NAMESPACE_MISSING',
              message: 'REVO.' + req.method + ' is not available',
              hint: 'ensure src/revo.js and src/inspect.js are loaded'
            }
          }
        }));
        return;
      }
      Promise.resolve().then(function () {
        return fn.apply(null, req.args || []);
      }).then(function (result) {
        window.dispatchEvent(new CustomEvent('REVO_INSPECT_RESPONSE', {
          detail: { id: req.id, data: result }
        }));
      }).catch(function (err) {
        var serr = {
          code: err.code || 'ERROR',
          message: err.message || String(err),
          hint: err.hint || null
        };
        if (err.status !== undefined) { serr.status = err.status; }
        if (err.raw !== undefined) { serr.raw = err.raw; }
        window.dispatchEvent(new CustomEvent('REVO_INSPECT_RESPONSE', {
          detail: { id: req.id, error: serr }
        }));
      });
    });
  }

  // Conditional export for Node.js/Jest testing (mirrors helpers.js).
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      revisions: revisions,
      revision: revision,
      documentCommand: documentCommand,
      revisionTuples: revisionTuples,
      parseRevisionCount: parseRevisionCount,
      scanCells: scanCells,
      inspectError: inspectError,
      UNAVAILABLE_FROM_SOURCE: UNAVAILABLE_FROM_SOURCE
    };
  }

  return repo;
}));

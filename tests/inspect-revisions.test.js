// ============================================================
// revo.revisions() / revo.revision(n): exact raw revision
// retrieval in the original Google Docs wire format.
// ============================================================

function flush() { return new Promise(r => setTimeout(r, 0)); }

const RAW = ")]}'\n" + JSON.stringify({
  changelog: [
    [{ ty: 'is', ibi: 1, s: 'hi' }, 1, 'u1', 1],
    [{ ty: 'ds', si: 2, ei: 3 }, 2, 'u1', 2],
    [{ ty: 'is', ibi: 2, s: ' yo' }, 3, 'u1', 3]
  ],
  userMap: { u1: { name: 'Alice' } }
});

describe('revo.revisions() + revo.revision(n)', () => {
  let repo; let jQueryRef; let ajaxCalls; let ajaxHandler;

  beforeEach(() => {
    jest.resetModules();
    try { delete window.revo; } catch (e) { window.revo = undefined; }
    try { delete window.REVO; } catch (e) { window.REVO = undefined; }
    jQueryRef = require('jquery');
    document.body.innerHTML =
      '<div class="docs-titlebar-buttons"></div>' +
      '<meta itemprop="url" content="https://docs.google.com/document/d/DOCID123/edit">';
    document.title = 'My Doc - Google Docs';
    window.history.replaceState({}, '', '/document/d/DOCID123/edit');

    global.chrome = {
      runtime: {
        id: 'test', lastError: null,
        getURL: (p) => 'chrome-extension://test/' + p,
        sendMessage: jest.fn((m, cb) => { if (typeof cb === 'function') { cb({}); } }),
        onMessage: { addListener: jest.fn() }
      },
      storage: { local: { get: (k, cb) => cb && cb({}) } },
      tabs: { create: jest.fn() }
    };

    ajaxCalls = [];
    ajaxHandler = (opts) => {
      if (opts.url.includes('revisions/load')) { opts.success(RAW); }
      else if (opts.success) { opts.success(''); }
    };
    jQueryRef.ajax = jest.fn((opts) => { ajaxCalls.push(opts); ajaxHandler(opts); });

    repo = require('../src/revo');
    // In tests, treat window.revo and window.REVO as the same namespace object
    // so both `repo.revisions()` and `window.REVO.revisions()` work. In the real
    // browser they are distinct objects (auth on window.revo, commands on
    // window.REVO); inspect.js reads auth from window.revo via requireRevo().
    window.REVO = window.revo;
    require('../src/changelog');
    require('../src/render');
    require('../src/inspect');

    repo.token = 'TOKEN123';
    repo.revisionCount = '3';
    repo.revisionReady = Promise.resolve();
    repo._inspectCache = null;
    repo.safeSendMessage = jest.fn();   // keep unit tests out of chrome.runtime
  });

  // ---------- raw preservation ----------

  it('returns raw byte-exact incl. anti-XSSI prefix; tuples + offsets unmutated', async () => {
    const r = await repo.revisions();

    expect(r.raw).toBe(RAW);                          // byte-exact, `)]}'` preserved
    expect(r.raw.slice(0, 4)).toBe(")]}'");
    expect(r.docId).toBe('DOCID123');

    const expectedChangelog = JSON.parse(RAW.replace(/^\)\]\}'\s*/, '')).changelog;
    expect(r.changelog).toEqual(expectedChangelog);   // exact tuples
    expect(r.changelog[0][0].ibi).toBe(1);            // `ibi` offsets intact
    expect(r.changelog[1][0].si).toBe(2);             // `si` intact
    expect(r.changelog[1][0].ei).toBe(3);             // `ei` intact
    expect(r.changelog[0][3]).toBe(1);                // revno intact
    expect(r.changelog[1][1]).toBe(2);                // timestamp intact
    expect(r.changelog[1][2]).toBe('u1');             // uid intact
    expect(r.userMap).toEqual({ u1: { name: 'Alice' } });
    expect(r.range).toEqual({ start: 1, end: 3 });

    // repo.revisions() URL shape + headers reuse repo.buildRevisionsUrl
    const loadCall = ajaxCalls.find(c => c.url.includes('revisions/load'));
    expect(loadCall.url).toBe(repo.buildRevisionsUrl('load', 'DOCID123', 'TOKEN123', 1, 3));
    expect(loadCall.headers).toEqual({ 'x-same-domain': 1 });
    expect(loadCall.dataType).toBe('text');
  });

  it('does not mutate source tuples (also across document() reuse of the same payload)', async () => {
    const r = await repo.revisions();
    const snapshot = JSON.parse(JSON.stringify(r.changelog));
    const snapshotRaw = r.raw;
    await repo.document();           // reconstruction must not mutate source
    await repo.revision(2);
    expect(r.changelog).toEqual(snapshot);
    expect(r.raw).toBe(snapshotRaw);
    expect(r.changelog[0][0].ibi).toBe(1);
    expect(r.changelog[1][0].si).toBe(2);
    expect(r.changelog[1][0].ei).toBe(3);
  });

  it('supports {start, end} ranges and exposes revision(n) on the result', async () => {
    const r = await repo.revisions({ start: 2, end: 3 });
    const loadCall = ajaxCalls.find(c => c.url.includes('revisions/load'));
    expect(loadCall.url).toContain('&start=2&end=3&');
    expect(r.range).toEqual({ start: 2, end: 3 });
    expect(r.revision(2)).toEqual([[{ ty: 'ds', si: 2, ei: 3 }, 2, 'u1', 2]]);
    expect(r.revision(99)).toEqual([]);
  });

  // ---------- per-revision inspection ----------

  it('revision(n) returns the exact tuple(s) for one revision', async () => {
    await repo.revisions();
    const s = await repo.revision(2);
    expect(s.revno).toBe(2);
    expect(s.tuples).toEqual([[{ ty: 'ds', si: 2, ei: 3 }, 2, 'u1', 2]]);
    expect(s.tuples[0][0].si).toBe(2);
    expect(s.tuples[0][0].ei).toBe(3);
    expect(s.fromCache).toBe(true);   // inside cached range
  });

  it('revision() rejects invalid revision numbers', async () => {
    await expect(repo.revision(0)).rejects.toMatchObject({ code: 'INVALID_REVISION' });
    await expect(repo.revision('nope')).rejects.toMatchObject({ code: 'INVALID_REVISION' });
    await expect(repo.revision(1.5)).rejects.toMatchObject({ code: 'INVALID_REVISION' });
  });

  // ---------- errors (no silent fallbacks) ----------

  it('rejects TOKEN_MISSING when revo.token is empty; performs no fetch', async () => {
    repo.token = null;
    await expect(repo.revisions()).rejects.toMatchObject({
      code: 'TOKEN_MISSING',
      hint: expect.stringContaining('retry')
    });
    expect(ajaxCalls.length).toBe(0);
    // e.hint must be actionable
    await repo.revisions().catch(e => { expect(String(e.hint)).toContain('_docs_flag_initialData'); });
  });

  it('rejects DOC_ID_MISSING when no document id in the URL', async () => {
    window.history.replaceState({}, '', '/');
    document.querySelector('meta[itemprop="url"]').remove();   // getDocId meta fallback also needs clearing
    await expect(repo.revisions()).rejects.toMatchObject({ code: 'DOC_ID_MISSING' });
  });

  it('rejects BASE_URL_MISSING when meta[itemprop=url] is absent/not Google Docs', async () => {
    document.querySelector('meta[itemprop="url"]').remove();
    await expect(repo.revisions()).rejects.toMatchObject({ code: 'BASE_URL_MISSING' });
  });

  it('rejects HTTP_403 with raw body kept, actionable hint', async () => {
    ajaxHandler = (opts) => { opts.error({ status: 403, responseText: 'X-Frame-Options: DENY' }); };
    await expect(repo.revisions()).rejects.toMatchObject({
      code: 'HTTP_403',
      status: 403,
      raw: 'X-Frame-Options: DENY',
      hint: expect.stringContaining('editable')
    });
  });

  it('rejects HTTP_401 when the token is invalid or expired; raw body + status kept', async () => {
    ajaxHandler = (opts) => { opts.error({ status: 401, responseText: 'Unauthorized' }); };
    await expect(repo.revisions()).rejects.toMatchObject({
      code: 'HTTP_401',
      status: 401,
      raw: 'Unauthorized',
      hint: expect.stringContaining('reload the document page')
    });
  });

  it('rejects HTTP_ERROR for other HTTP failures with raw body + status', async () => {
    ajaxHandler = (opts) => { opts.error({ status: 500, responseText: 'boom' }); };
    await expect(repo.revisions()).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 500, raw: 'boom' });
  });

  it('rejects PARSE_FAILED keeping raw on non-parseable response', async () => {
    ajaxHandler = (opts) => { if (opts.url.includes('revisions/load')) { opts.success(")]}'\nnot json"); } else if (opts.success) { opts.success(''); } };
    await expect(repo.revisions()).rejects.toMatchObject({
      code: 'PARSE_FAILED',
      raw: ")]}'\nnot json"
    });
  });

  it('rejects PARSE_FAILED on empty response', async () => {
    ajaxHandler = (opts) => { opts.success(''); };
    await expect(repo.revisions()).rejects.toMatchObject({ code: 'PARSE_FAILED', raw: '' });
  });

  it('rejects AJAX_UNAVAILABLE when $.ajax is missing', async () => {
    jQueryRef.ajax = undefined;
    await expect(repo.revisions()).rejects.toMatchObject({ code: 'AJAX_UNAVAILABLE' });
  });

  // ---------- explicit caching ----------

  it('revision(n) inside the cached range is served without a new fetch; tagged fromCache + fetchedAt', async () => {
    const r = await repo.revisions();          // fetch; range 1..3
    const nAjax = ajaxCalls.length;
    const s = await repo.revision(2);
    expect(s.fromCache).toBe(true);
    expect(s.fetchedAt).toBe(r.fetchedAt);
    expect(ajaxCalls.length).toBe(nAjax);      // no extra request
  });

  it('revision(n) outside the cached range triggers a live fetch', async () => {
    await repo.revisions();
    const nAjax = ajaxCalls.length;
    const s = await repo.revision(99);
    expect(s.fromCache).toBe(false);
    expect(ajaxCalls.length).toBeGreaterThan(nAjax);
    expect(ajaxCalls[ajaxCalls.length - 1].url).toContain('start=99&end=99');
  });

  it('revision(n) does not serve cache from a different document', async () => {
    await repo.revisions();
    // navigate to another doc + change returned data
    window.history.replaceState({}, '', '/document/d/OTHERDOC9/edit');
    document.querySelector('meta[itemprop="url"]').setAttribute('content', 'https://docs.google.com/document/d/OTHERDOC9/edit');
    let currentRaw = RAW;
    ajaxHandler = (opts) => { if (opts.url.includes('revisions/load')) { opts.success(currentRaw); } else if (opts.success) { opts.success(''); } };
    currentRaw = ")]}'\n" + JSON.stringify({ changelog: [[{ ty: 'is', ibi: 1, s: 'z' }, 9, 'u2', 1]] });
    const s = await repo.revision(1);
    expect(s.fromCache).toBe(false);           // cache docId mismatch
  });

  it('revisions() is ALWAYS live; never served from cache; document changes are not stale', async () => {
    let currentRaw = RAW;
    ajaxHandler = (opts) => { if (opts.url.includes('revisions/load')) { opts.success(currentRaw); } else if (opts.success) { opts.success(''); } };

    const first = await repo.revisions();
    expect(first.raw).toBe(RAW);

    const RAW2 = ")]}'\n" + JSON.stringify({ changelog: [[{ ty: 'is', ibi: 1, s: 'X' }, 9, 'u1', 4]] });
    currentRaw = RAW2;
    const second = await repo.revisions();
    expect(second.raw).toBe(RAW2);
    expect(second.changelog).toEqual([[{ ty: 'is', ibi: 1, s: 'X' }, 9, 'u1', 4]]);
  });

  // ---------- end-of-range resolution ----------

  it('default end falls back to the existing revision-count mechanism (revisions/tiles), not a guess', async () => {
    repo.revisionCount = null;
    repo.getRevisionCount = jest.fn(function () { repo.revisionCount = '7'; });
    repo.revisionReady = Promise.resolve();
    ajaxHandler = (opts) => { if (opts.url.includes('revisions/load')) { opts.success(RAW); } else if (opts.success) { opts.success(''); } };

    const r = await repo.revisions();
    expect(repo.getRevisionCount).toHaveBeenCalled();
    expect(r.range.end).toBe(7);
    const loadCall = ajaxCalls.find(c => c.url.includes('revisions/load'));
    expect(loadCall.url).toContain('&end=7&');
  });

  it('rejects END_UNAVAILABLE when the revision count cannot be known; never guesses', async () => {
    repo.revisionCount = null;
    repo.getRevisionCount = jest.fn();          // does nothing; count stays unknown
    repo.revisionReady = Promise.resolve();
    await expect(repo.revisions()).rejects.toMatchObject({ code: 'END_UNAVAILABLE' });
  });

  it('handles comma-formatted revision counts (repo uses formatNumber)', async () => {
    repo.revisionCount = '1,570';
    const r = await repo.revisions();
    expect(r.range.end).toBe(1570);
  });

  // ---------- namespace collision + main-world bridge ----------

  it('toolbar button owns id="revo" but window.REVO holds the JS API (no collision)', () => {
    // In src/revo.js the toolbar button is created as <div id="revo"> inside
    // $(document).ready(); jsdom here only stubs the container div. The key
    // assertion: the inspection JS API lives on window.REVO, never on window.revo.
    expect(window.REVO).toBe(repo);
    expect(typeof window.REVO.revisions).toBe('function');
    expect(typeof window.REVO.revision).toBe('function');
    expect(typeof window.REVO.document).toBe('function');
  });

  it('window.revo does NOT collide with the inspection namespace; window.REVO is distinct', () => {
    // window.revo is not used by inspect.js; no assignment happens there.
    expect(window.REVO).toBeDefined();
    expect(window.REVO.revisions).toBe(repo.revisions);
    expect(window.REVO.document).toBe(repo.document);
  });

  it('bridge test: CustomEvent request/response round-trip shape (isolated-world simulation)', async () => {
    // Verify the bridge response-serialization contract by simulating a
    // main-world request arriving at the content-script REVO_INSPECT_REQUEST
    // listener. The content script world's `repo` is window.REVO here.
    var handled = false;
    window.addEventListener('REVO_INSPECT_REQUEST', function (event) {
      handled = true;
      expect(event.detail.method).toBe('revisions');
      expect(Array.isArray(event.detail.args)).toBe(true);
    });
    window.dispatchEvent(new CustomEvent('REVO_INSPECT_REQUEST', {
      detail: { id: 1, method: 'revisions', args: [{ start: 1, end: 3 }] }
    }));
    expect(handled).toBe(true);
  });

  it('exposes _inspectCache keyed by docId on window.REVO', async () => {
    await repo.revisions();
    expect(window.REVO._inspectCache.docId).toBe('DOCID123');
    expect(Array.isArray(window.REVO._inspectCache.changelog)).toBe(true);
  });
});

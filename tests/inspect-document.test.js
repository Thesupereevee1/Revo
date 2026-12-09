// ============================================================
// revo.document(): current document exactly as the existing
// script sees it. Three explicit zones; structure made explicit;
// unavailable structure listed, never fabricated.
// ============================================================

const { renderContent } = require('../src/render');

const RAW = ")]}'\n" + JSON.stringify({
  changelog: [
    [{ ty: 'is', ibi: 1, s: 'ab\n' }, 1, 'u1', 1],
    [{ ty: 'iss', ibi: 4, s: 'cd' }, 2, 'u1', 2],     // suggested insertion 'cd' at 1-based 4
    [{ ty: 'is', tab: 't.1', ibi: 1, s: 'x' }, 3, 'u1', 3]   // second tab
  ],
  userMap: { u1: { name: 'Alice' } }
});

describe('revo.document()', () => {
  let repo; let jQueryRef; let ajaxCalls; let currentRaw;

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

    ajaxCalls = []; currentRaw = RAW;
    jQueryRef.ajax = jest.fn((opts) => {
      ajaxCalls.push(opts);
      if (opts.url.includes('revisions/load')) { opts.success(currentRaw); }
      else if (opts.success) { opts.success(''); }
    });

    repo = require('../src/revo');
    // In tests, treat window.revo and window.REVO as the same namespace object
    window.REVO = window.revo;
    require('../src/changelog');
    require('../src/render');
    require('../src/inspect');

    repo.token = 'TOKEN123';
    repo.revisionCount = '3';
    repo.revisionReady = Promise.resolve();
    repo._inspectCache = null;
    repo.safeSendMessage = jest.fn();
  });

  // ---------- three explicit zones ----------

  it('has three distinct zones: sourceData + reconstructed + unavailableFromSource (+notes); never conflates them', async () => {
    const dv = await repo.document();

    expect(Object.keys(dv).sort()).toEqual(
      ['docId', 'fetchedAt', 'notes', 'reconstructed', 'sourceData', 'unavailableFromSource'].sort());
    expect(dv.docId).toBe('DOCID123');

    // sourceData: verbatim
    expect(dv.sourceData.raw).toBe(RAW);                      // byte-exact incl. `)]}'`
    expect(dv.sourceData.changelog).toEqual(JSON.parse(RAW.replace(/^\)\]\}'\s*/, '')).changelog);
    expect(dv.sourceData.userMap).toEqual({ u1: { name: 'Alice' } });
    expect(dv.sourceData.url).toContain('revisions/load');

    // reconstructed
    expect(Object.keys(dv.reconstructed).sort()).toEqual(['lastContentRevision', 'tabs'].sort());
    expect(dv.reconstructed).not.toHaveProperty('pageBreaks');
    expect(dv.reconstructed).not.toHaveProperty('sectionLayout');
    expect(dv.reconstructed).not.toHaveProperty('headers');
    expect(dv.reconstructed).not.toHaveProperty('footers');

    expect(Array.isArray(dv.unavailableFromSource)).toBe(true);
  });

  // ---------- reconstructed structure ----------

  it('t.0: paragraphs, suggestions, cells, characterCount, text, rendered are explicit + correct', async () => {
    const dv = await repo.document();
    const t0 = dv.reconstructed.tabs['t.0'];

    // final cells: a(0) b(1) \n(2) c(3,sug) d(4,sug)
    expect(t0.characterCount).toBe(5);
    expect(t0.text).toBe('ab\ncd');
    expect(t0.cells).toEqual([
      { s: 'a' }, { s: 'b' }, { s: '\n' },
      { s: 'c', ty: 'sug' }, { s: 'd', ty: 'sug' }
    ]);
    expect(t0.cellFields).toEqual(['s', 'ty']);

    expect(t0.paragraphs).toEqual([
      { index: 0, charStart: 0, charEnd: 2 },   // charEnd = index of the \n boundary
      { index: 1, charStart: 3, charEnd: 4 }
    ]);

    expect(t0.suggestions).toEqual([
      { kind: 'sug', startChar: 3, endChar: 4 }
    ]);

    expect(t0.rendered).toContain("<div class='content'>");
    expect(t0.rendered).toContain('<p>ab</p><p>');   // paragraph boundary rendered
    expect(t0.rendered).toContain('#156226');        // suggestion span rendered
  });

  it('rendered output equals render.js output for the reconstructed cells', async () => {
    const dv = await repo.document();
    const t0 = dv.reconstructed.tabs['t.0'];
    expect(t0.rendered).toBe(renderContent(t0.cells));
  });

  it('lastContentRevision identifies which revision produced the current state', async () => {
    const dv = await repo.document();
    expect(dv.reconstructed.lastContentRevision).toEqual({
      revno: 3, timestamp: 3, uid: 'u1', type: 'is', tab: 't.1'
    });
  });

  // ---------- multi-tab ----------

  it('multi-tab documents: every tab gets its own view; t.1 does not affect t.0', async () => {
    const dv = await repo.document();
    const t1 = dv.reconstructed.tabs['t.1'];
    expect(t1).toBeTruthy();
    expect(t1.text).toBe('x');
    expect(t1.characterCount).toBe(1);
    expect(t1.rendered).toContain('x');
    expect(dv.reconstructed.tabs['t.0'].text).toBe('ab\ncd');   // unaffected
  });

  // ---------- suggestion kinds ----------

  it('sugd (suggested-deletion) ranges are surfaced, merged, with rendering', async () => {
    currentRaw = ")]}'\n" + JSON.stringify({
      changelog: [
        [{ ty: 'is', ibi: 1, s: 'abc' }, 1, 'u1', 1],
        [{ ty: 'msfd', si: 1, ei: 3 }, 2, 'u1', 2]
      ]
    });
    repo.revisionCount = '2';
    const dv = await repo.document();
    const t0 = dv.reconstructed.tabs['t.0'];
    expect(t0.cells).toEqual([{ s: 'a', ty: 'sugd' }, { s: 'b', ty: 'sugd' }, { s: 'c', ty: 'sugd' }]);
    expect(t0.suggestions).toEqual([{ kind: 'sugd', startChar: 0, endChar: 2 }]);
    expect(t0.rendered).toContain('line-through');
  });

  // ---------- empty document ----------

  it('empty document: no tabs, lastContentRevision null, no crash', async () => {
    currentRaw = ")]}'\n" + JSON.stringify({ changelog: [], userMap: {} });
    repo.revisionCount = '0';
    const dv = await repo.document();
    expect(dv.reconstructed.tabs).toEqual({});
    expect(dv.reconstructed.lastContentRevision).toBeNull();
    expect(dv.sourceData.changelog).toEqual([]);
    expect(dv.unavailableFromSource.length).toBe(5);
  });

  // ---------- always live ----------

  it('document() is never served from cache; reflects current document after changes', async () => {
    await repo.revision(1);      // primes cache
    const dv1 = await repo.document();
    expect(dv1.reconstructed.tabs['t.0'].text).toBe('ab\ncd');

    currentRaw = ")]}'\n" + JSON.stringify({ changelog: [[{ ty: 'is', ibi: 1, s: 'hello' }, 9, 'u1', 4]] });
    const dv2 = await repo.document();
    expect(dv2.reconstructed.tabs['t.0'].text).toBe('hello');
    expect(dv2.sourceData.raw).toBe(currentRaw);
  });

  // ---------- unavailable-from-source reporting ----------

  it('unavailableFromSource explicitly lists required unavailable structure, each with a reason', async () => {
    const dv = await repo.document();
    const items = dv.unavailableFromSource.map(u => u.item);
    const reasons = dv.unavailableFromSource.map(u => u.reason);

    const find = (re) => dv.unavailableFromSource.find(u => re.test(u.item));
    expect(find(/page breaks/i)).toBeTruthy();
    expect(find(/section/i)).toBeTruthy();
    expect(find(/headers? and footers/i)).toBeTruthy();
    expect(find(/table/i)).toBeTruthy();
    expect(find(/styles/i)).toBeTruthy();

    expect(items.length).toBe(5);
    reasons.forEach(r => { expect(typeof r).toBe('string'); expect(r.length).toBeGreaterThan(20); });

    // reasons must reference the actual source, not invented claims
    expect(String(find(/page breaks/i).reason)).toMatch(/render time|page breaks/i);
    expect(String(find(/headers? and footers/i).reason)).toMatch(/stream/i);
  });

  it('does not invent page breaks / section breaks / headers / footers anywhere in reconstructed output', async () => {
    const dv = await repo.document();
    const json = JSON.stringify(dv.reconstructed);
    expect(json).not.toContain('pageBreak');
    expect(json).not.toContain('sectionBreak');
    expect(json).not.toContain('header');
    expect(json).not.toContain('footer');
  });
});

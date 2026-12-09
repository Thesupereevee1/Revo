// ============================================================
// Shared URL construction: revo.getDocsBaseUrl + revo.buildRevisionsUrl
// (+ getChangelog regression: same URL bytes + stripped changelog message)
// ============================================================

function flush() { return new Promise(r => setTimeout(r, 0)); }

describe('revo.buildRevisionsUrl / revo.getDocsBaseUrl', () => {
  let revo; let jQueryRef;

  beforeEach(() => {
    jest.resetModules();
    // window.revo persists across tests in a file; reset so revo.js re-binds
    // its closure `$` to this test's fresh jQuery instance.
    try { delete window.revo; } catch (e) { window.revo = undefined; }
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
    revo = require('../src/revo');
  });

  it('getDocsBaseUrl extracts the Google Docs base URL', () => {
    expect(revo.getDocsBaseUrl()).toBe('https://docs.google.com/document/d/');
  });

  it('getDocsBaseUrl returns null when meta[itemprop=url] is missing or not Google Docs', () => {
    document.querySelector('meta[itemprop="url"]').setAttribute('content', 'https://example.com/');
    expect(revo.getDocsBaseUrl()).toBeNull();
    document.querySelector('meta[itemprop="url"]').remove();
    expect(revo.getDocsBaseUrl()).toBeNull();
  });

  it("buildRevisionsUrl('tiles') produces the revisions/tiles URL", () => {
    expect(revo.buildRevisionsUrl('tiles', 'DOCID123', 'T'))
      .toBe('https://docs.google.com/document/d/DOCID123/revisions/tiles?id=DOCID123&start=1&showDetailedRevisions=false&token=T');
  });

  it("buildRevisionsUrl('load') produces the revisions/load URL with start/end", () => {
    expect(revo.buildRevisionsUrl('load', 'DOCID123', 'T', 1, 2))
      .toBe('https://docs.google.com/document/d/DOCID123/revisions/load?id=DOCID123&start=1&end=2&token=T');
  });

  it('buildRevisionsUrl returns null when no Google Docs base can be found', () => {
    document.querySelector('meta[itemprop="url"]').remove();
    expect(revo.buildRevisionsUrl('load', 'D', 'T', 1, 1)).toBeNull();
    expect(revo.buildRevisionsUrl('tiles', 'D', 'T')).toBeNull();
  });

  it('getChangelog emits a byte-identical load URL + strips anti-XSSI prefix on the changelog message', async () => {
    const sent = []; let ajaxCalls = [];
    global.chrome.runtime.sendMessage = jest.fn((m) => { sent.push(m); });
    // restore a chrome.runtime.sendMessage stub shape revo uses
    jQueryRef.ajax = jest.fn((opts) => {
      ajaxCalls.push(opts);
      if (opts.url.includes('revisions/load')) {
        opts.success(")]}'\n" + JSON.stringify({ changelog: [[{ ty: 'is', ibi: 1, s: 'x' }, 1, 'u', 1]] }) + '\n');
      } else if (opts.success) { opts.success(''); }
    });

    revo.token = 'TOKEN123';
    revo.revisionCount = '3';
    revo.revisionReady = Promise.resolve();
    // revo.extensionContextValid requires sendMessage function on live context; it is.
    await revo.getChangelog();

    const loadCall = ajaxCalls.find(c => c.url.includes('revisions/load'));
    expect(loadCall).toBeTruthy();
    expect(loadCall.url).toBe(revo.buildRevisionsUrl('load', 'DOCID123', 'TOKEN123', 1, 3));
    expect(loadCall.headers).toEqual({ 'x-same-domain': 1 });
    expect(loadCall.dataType).toBe('text');

    const changelogMsg = sent.find(m => m.msg === 'changelog');
    expect(changelogMsg).toBeTruthy();
    expect(String(changelogMsg.changelog)).not.toContain(")]}'");
    expect(JSON.parse(changelogMsg.changelog).changelog[0][0].ibi).toBe(1);
  });
});

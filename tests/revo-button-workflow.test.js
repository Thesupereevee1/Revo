// ============================================================
// Integration: Revo button click -> changelog pipeline trigger.
// Verifies the CRITICAL workflow wiring end-to-end at the content
// script boundary: button created, click handler, clear-killed,
// get-last-revision, token, revisions/load fetch, and `changelog`
// message dispatch to background. (Background persistence/playback
// covered separately in message-router + db-service tests.)
// ============================================================


function flush() { return new Promise(r => setTimeout(r, 0)); }

describe('Revo button click triggers changelog processing', () => {
  let sent; let ajaxCalls; let chromeMock; let jQueryRef;

  beforeEach(() => {
    jest.resetModules();
    jQueryRef = require("jquery");
    sent = [];
    ajaxCalls = [];
    document.body.innerHTML =
      '<div class="docs-titlebar-buttons"></div>' +
      '<meta itemprop="url" content="https://docs.google.com/document/d/DOCID123/edit">';
    document.title = 'My Doc - Google Docs';
    window.history.replaceState({}, '', '/document/d/DOCID123/edit');

    chromeMock = {
      runtime: {
        id: 'test',
        lastError: null,
        getURL: (p) => 'chrome-extension://test/' + p,
        sendMessage: jest.fn((message, callback) => {
          sent.push(message);
          if (message.msg === 'get-last-revision') {
            if (typeof callback === 'function') { callback({ seq: 0, timestamp: null, content: null }); }
            return;
          }
          if (typeof callback === 'function') { callback({}); }
        }),
        onMessage: { addListener: jest.fn() }
      },
      storage: { local: { get: (k, cb) => cb && cb({}) } },
      tabs: { create: jest.fn() }
    };
    global.chrome = chromeMock;

    // Stub $.ajax: revisions/tiles + revisions/load in Google Docs wire format.
    jQueryRef.ajax = jest.fn((opts) => {
      ajaxCalls.push(opts.url); 
      if (opts.url.includes('revisions/load')) {
        opts.success(")]}'\n" + JSON.stringify({ changelog: [[{ ty: 'is', ibi: 1, s: 'hi' }, 1, 'u1', 1]] }));
      } else if (opts.url.includes('revisions/tiles')) {
        opts.success(")]}'\n" + JSON.stringify({ tileInfo: [{ end: 1 }], userMap: { u1: { name: 'Alice' } } }));
      } else if (opts.success) { opts.success(''); }
    });
  });

  it('clicking #revo sends clear-killed, get-last-revision, then changelog with real changelog payload', async () => {
    const revo = require('../src/revo');
    await flush(); // document ready + injected ordering

    // token extraction event (injected.js -> tokenExtracted -> revo.setToken)
    window.revo.setToken('T');
    window.dispatchEvent(new window.CustomEvent('tokenExtracted', { detail: { token: 'T', email: 'e' } }));
    await flush();

    const revoBtn = document.getElementById('revo');
    expect(revoBtn).toBeTruthy(); // button created

    revoBtn.click(); // trigger pipeline
    await flush(); await flush(); await flush();

    const msgs = sent.map(m => m.msg);
    expect(msgs).toContain('clear-killed');
    expect(msgs).toContain('get-last-revision');

    // eslint-disable-next-line no-console
    // revisions/load fetched
    expect(ajaxCalls.some(u => u.includes('revisions/load'))).toBe(true);

    // changelog dispatched with raw Google Docs payload (normalization in background)
    const changelogMsg = sent.find(m => m.msg === 'changelog');
    expect(changelogMsg).toBeTruthy();
    expect(changelogMsg.docId).toBe('DOCID123');
    expect(String(changelogMsg.changelog)).toContain('changelog');
    expect(String(changelogMsg.changelog)).not.toContain(")]}'"); // anti-XSSI stripped

    // revision count rendered
    expect(document.getElementById('revision-count')).toBeTruthy();

    // repeated clicks don't throw
    revoBtn.click();
    await flush();
  });

  it('when the extension context is invalidated, clicking #revo does NOT fetch the changelog and prompts a refresh instead', async () => {
    const revo = require('../src/revo');
    await flush();
    window.revo.setToken('T');
    window.dispatchEvent(new window.CustomEvent('tokenExtracted', { detail: { token: 'T', email: 'e' } }));
    await flush();

    const revoBtn = document.getElementById('revo');
    expect(revoBtn).toBeTruthy();

    // Simulate an invalidated extension context (extension reloaded while the
    // page stayed open): with sendMessage no longer a function,
    // revo.extensionContextValid() returns false, so safeSendMessage never
    // reaches the background and the get-last-revision callback gets undefined.
    chromeMock.runtime.sendMessage = undefined;

    revoBtn.click();
    await flush(); await flush(); await flush();

    // No changelog fetch and no changelog message dispatched.
    const msgs = sent.map(m => m.msg);
    expect(msgs).not.toContain('changelog');
    expect(ajaxCalls.some(u => u.includes('revisions/load'))).toBe(false);

    // The reconnect prompt is shown instead of a stuck "Processing changelog...".
    const messageEl = document.getElementById('revo-message');
    expect(messageEl).toBeTruthy();
    expect(messageEl.style.display).not.toBe('none');
    expect(messageEl.textContent).toContain('refresh this page to reconnect');
  });
});

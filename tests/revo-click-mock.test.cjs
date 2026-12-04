// ============================================================
// Regression: a REAL click on #revo on a mock Google Docs page
// fetches revisions/tiles + revisions/load, stores revisions, and
// allows a SECOND real click to show #revo-box. Previously the
// full-screen #modal-overlay stayed visible after `progress` and
// swallowed every subsequent click (button appeared to do nothing).
// Also verifies root manifest loads the bundled service worker.
// ============================================================
const { test, expect, chromium } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const repoRoot = path.resolve(__dirname, '..');
const extensionPath = fs.existsSync(path.join(repoRoot, 'dist', 'manifest.json'))
  ? path.join(repoRoot, 'dist') : repoRoot;
const DOC_ID = 'TESTDOC' + Date.now();
const DOC_URL = `https://docs.google.com/document/d/${DOC_ID}/edit`;
const HTML = `<!doctype html><html><head>
<meta itemprop="url" content="${DOC_URL}">
<script>window._docs_flag_initialData={info_params:{token:'TOKEN123'},'docs-hue':'a@b.com'};<\/script>
</head><body><div class="docs-titlebar-buttons"></div><div id="doc"></div></body></html>`;

test('Revo button click triggers changelog and re-click shows stored revisions', async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`]
  });
  try {
    const requests = [];
    await context.route('https://docs.google.com/document/**', (route) => {
      const url = route.request().url();
      requests.push(url);
      if (url.includes('revisions/tiles')) {
        return route.fulfill({ status: 200, contentType: 'text/plain',
          body: ")]}'\n" + JSON.stringify({ tileInfo: [{ end: 2 }], userMap: {} }) });
      }
      if (url.includes('revisions/load')) {
        return route.fulfill({ status: 200, contentType: 'text/plain',
          body: ")]}'\n" + JSON.stringify({ changelog: [
            [{ ty: 'is', ibi: 1, s: 'hi' }, 1, 'u', 1],
            [{ ty: 'is', ibi: 3, s: ' there' }, 2, 'u', 2]
          ] }) });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: HTML });
    });

    let [sw] = context.serviceWorkers();
    if (!sw) { sw = await context.waitForEvent('serviceworker', { timeout: 10000 }); }
    await sw.evaluate(() => {
      self.__revoUnhandled = [];
      self.addEventListener('unhandledrejection', (event) => {
        self.__revoUnhandled.push(String((event.reason && event.reason.message) || event.reason));
        event.preventDefault();
      });
    });

    const page = await context.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); } });
    page.on('pageerror', e => errors.push(String(e)));
    // CSS must use extension-absolute image URLs, never docs-relative ones.
    await page.route('https://docs.google.com/document/**/images/**', r => {
      requests.push('BAD-IMAGE-' + r.request().url());
      return r.fulfill({ status: 404, body: '' });
    });

    await page.goto(DOC_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#revo', { timeout: 15000 });
    await expect(page.locator('#revision-count')).toHaveText('2');

    // First click: no stored revisions yet -> fetch + process changelog.
    await page.click('#revo');
    await expect.poll(() => requests.some(u => u.includes('revisions/tiles')), { timeout: 10000 }).toBe(true);
    await expect.poll(() => requests.some(u => u.includes('revisions/load')), { timeout: 10000 }).toBe(true);

    // The FIRST click must end with an actionable UI (no "nothing pops up").
    await page.waitForTimeout(2000); // allow cleared -> get-last-revision roundtrip
    await expect(page.locator('#revo-message')).toBeHidden();
    await expect(page.locator('#revo-box')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#existing-revisions-count')).toHaveText('2');

    // Completed progress modal with the "View" link must stay open (0.01 parity).
    await expect(page.locator('#progress')).toBeVisible();
    await expect(page.locator('#progress a.dest')).toHaveText('View');

    // 404 regression: no sprite should be requested from the docs URL.
    expect(requests.filter(u => u.startsWith('BAD-IMAGE-'))).toEqual([]);

    // Clicking View opens playback and dismisses the modal.
    const playbackPromise = context.waitForEvent('page', { timeout: 10000 });
    await page.click('#progress a.dest');
    const playback = await playbackPromise;
    expect(playback.url()).toContain('/playback.html');
    await expect(page.locator('#progress')).toBeHidden();

    // Regression: overlay must NOT block a second real click.
    await page.click('#revo', { timeout: 5000 });
    // The second click reaches the button and toggles the now-visible box.
    await expect(page.locator('#revo-box')).toBeHidden();
    await expect(page.locator('#existing-revisions-count')).toHaveText('2');
    expect(errors).toEqual([]);
    // MV3 sendMessage must not leave unhandled "no receiving end" rejections.
    expect(await sw.evaluate(() => self.__revoUnhandled || [])).toEqual([]);
  } finally {
    await context.close();
  }
});

test('root manifest loads bundled service worker (no require is not defined)', async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${repoRoot}`, `--load-extension=${repoRoot}`]
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) { sw = await context.waitForEvent('serviceworker', { timeout: 10000 }); }
    expect(sw.url()).toContain('/dist/background.js');

    const extId = new URL(sw.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extId}/playback.html`, { waitUntil: 'domcontentloaded' });
    const response = await page.evaluate(() => new Promise((resolve) => {
      chrome.runtime.sendMessage({ msg: 'get-last-revision', docId: 'x' }, resolve);
    }));
    expect(response).toEqual(expect.objectContaining({ seq: 0 }));
  } finally {
    await context.close();
  }
});

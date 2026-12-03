// ============================================================
// extension-playwright.test.cjs
// Launches Chromium with --load-extension=<repo root>.
// - verifies service worker loads (module system works)
// - verifies injected.js is web-accessible and dispatches tokenExtracted
// - verifies no console/runtime errors on extension pages
// - Google Doc test is opt-in via REVO_GOOGLE_DOC_URL + REVO_EXTENSION_E2E=1
// ============================================================
const { test, expect, chromium } = require('@playwright/test');
const path = require('path');

const extensionPath = path.resolve(__dirname, '..');

async function launchExtension() {
  // Use a persistent profile for signed-in Google Docs when provided.
  // Set REVO_USER_DATA_DIR to a Chromium profile dir that is already signed in.
  const userDataDir = process.env.REVO_USER_DATA_DIR || '';
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`
    ]
  });
  return context;
}

function collectErrors(context) {
  const errors = [];
  context.on('page', (page) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));
  });
  return errors;
}

test('REVO extension loads in Chromium with no console/runtime errors', async () => {
  const context = await launchExtension();
  const errors = collectErrors(context);
  try {
    // Wait for service worker
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
    const extensionId = new URL(sw.url()).host;
    expect(extensionId).toBeTruthy();

    const page = await context.newPage();
    // Open an extension page; verify no console/runtime errors
    await page.goto(`chrome-extension://${extensionId}/playback.html`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();

    // injected.js must be web-accessible
    const injectedUrl = `chrome-extension://${extensionId}/injected.js`;
    const injected = await page.evaluate(async (url) => {
      const r = await fetch(url);
      return { ok: r.ok, status: r.status, text: await r.text() };
    }, injectedUrl);
    expect(injected.ok).toBe(true);
    expect(injected.text).toContain('tokenExtracted');
    expect(injected.text).toContain('_docs_flag_initialData');

    // Filter out Google-origin noise; assert no extension-originated errors
    const extensionErrors = errors.filter(
      (e) => !e.includes('chrome-extension://invalid') && !e.includes('docs.google.com')
    );
    expect(extensionErrors).toEqual([]);
  } finally {
    await context.close();
  }
});

// Opt-in real Google Doc test. Requires a signed-in Google Doc URL.
// Run: REVO_EXTENSION_E2E=1 REVO_GOOGLE_DOC_URL=https://docs.google.com/document/d/.../edit npx playwright test tests/extension-playwright.test.cjs
test('Google Doc: injected.js loads, no console errors, revo.getRevisionCount exists', async () => {
  test.skip(
    process.env.REVO_EXTENSION_E2E !== '1' || !process.env.REVO_GOOGLE_DOC_URL,
    'Set REVO_EXTENSION_E2E=1 and REVO_GOOGLE_DOC_URL to a signed-in Google Doc'
  );

  const context = await launchExtension();
  const errors = collectErrors(context);
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10000 });

    const page = await context.newPage();
    await page.goto(process.env.REVO_GOOGLE_DOC_URL, { waitUntil: 'domcontentloaded' });
    // wait for content script to attach
    await page.waitForFunction(() => !!(window.revo && typeof window.revo.getRevisionCount === 'function'), null, { timeout: 10000 });

    const hasGetRevisionCount = await page.evaluate(() => typeof window.revo?.getRevisionCount === 'function');
    const hasGetChangelog = await page.evaluate(() => typeof window.revo?.getChangelog === 'function');
    expect(hasGetRevisionCount).toBe(true);
    expect(hasGetChangelog).toBe(true);

    // injected.js dispatches tokenExtracted; listen
    const tokenReceived = await page.evaluate(() => new Promise((resolve) => {
      const to = setTimeout(() => resolve(false), 5000);
      window.addEventListener('tokenExtracted', () => { clearTimeout(to); resolve(true); }, { once: true });
    }));
    expect(tokenReceived).toBe(true);

    const extensionErrors = errors.filter((e) => !e.includes('chrome-extension://invalid'));
    expect(extensionErrors).toEqual([]);
  } finally {
    await context.close();
  }
});

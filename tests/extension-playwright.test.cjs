// ============================================================
// extension-playwright.test.cjs
// Launches Chromium with --load-extension=<repo root>.
// - verifies service worker loads (module system works)
// - verifies injected.js is web-accessible and dispatches tokenExtracted
// - verifies no console/runtime errors on extension pages
// - Google Doc test is opt-in via REVO_GOOGLE_DOC_URL + REVO_EXTENSION_E2E=1
// ============================================================
const { test, expect, chromium } = require("@playwright/test");
const path = require("path");
const fs = require("fs");

// Load the BUILT extension (`npm run build` -> dist). repo-root src/background.js
// is CommonJS and NOT loadable by Chrome MV3; dist/background.js is esbuild-
// bundled classic worker. Fall back to repo root if dist not built.
const repoRoot = path.resolve(__dirname, "..");
const distPath = path.join(repoRoot, "dist");
const extensionPath =
  fs.existsSync(path.join(distPath, "manifest.json")) ? distPath : repoRoot;

async function launchExtension() {
  // Use a persistent profile for signed-in Google Docs when provided.
  // Set REVO_USER_DATA_DIR to a Chromium profile dir that is already signed in.
  const userDataDir = process.env.REVO_USER_DATA_DIR || "";
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });
  return context;
}

function collectErrors(context) {
  const errors = [];
  context.on("page", (page) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(String(err)));
  });
  return errors;
}

test("REVO extension loads in Chromium with no console/runtime errors", async () => {
  const context = await launchExtension();
  const errors = collectErrors(context);
  try {
    // Wait for service worker
    let [sw] = context.serviceWorkers();
    if (!sw)
      sw = await context.waitForEvent("serviceworker", { timeout: 10000 });
    const extensionId = new URL(sw.url()).host;
    expect(extensionId).toBeTruthy();

    const page = await context.newPage();
    // Open an extension page; verify no console/runtime errors
    await page.goto(`chrome-extension://${extensionId}/playback.html`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("body")).toBeVisible();

    // injected.js must be web-accessible
    const injectedUrl = `chrome-extension://${extensionId}/injected.js`;
    const injected = await page.evaluate(async (url) => {
      const r = await fetch(url);
      return { ok: r.ok, status: r.status, text: await r.text() };
    }, injectedUrl);
    expect(injected.ok).toBe(true);
    expect(injected.text).toContain("tokenExtracted");
    expect(injected.text).toContain("_docs_flag_initialData");

    // Filter out Google-origin noise; assert no extension-originated errors
    const extensionErrors = errors.filter(
      (e) =>
        !e.includes("chrome-extension://invalid") &&
        !e.includes("docs.google.com"),
    );
    expect(extensionErrors).toEqual([]);
  } finally {
    await context.close();
  }
});

// Opt-in real Google Doc test. Requires a signed-in Google Doc URL.
// Run: REVO_EXTENSION_E2E=1 REVO_GOOGLE_DOC_URL=https://docs.google.com/document/d/.../edit npx playwright test tests/extension-playwright.test.cjs
//
// NOTE: `src/revo.js` runs in Chrome's *isolated* content-script world, so
// `window.revo` / `window.revo.getRevisionCount` are NOT visible to
// page.evaluate/page.waitForFunction (main world). We verify observable
// side effects instead:
//   - `injected.js` is appended to <body> and executes in the main world
//   - `tokenExtracted` is dispatched on `window` (main world) by `injected.js`
//   - `revo.setToken()` (isolated) triggers `getRevisionCount()` ->
//       GET .../revisions/tiles?...
//   - `getChangelog()` -> POST .../revisions/load
// and that no extension-originated console/runtime errors occur.
test("Google Doc: injected.js loads, tokenExtracted fires, no console errors, revisions/tiles + revisions/load", async () => {
  test.skip(
    process.env.REVO_EXTENSION_E2E !== "1" || !process.env.REVO_GOOGLE_DOC_URL,
    "Set REVO_EXTENSION_E2E=1 and REVO_GOOGLE_DOC_URL to a signed-in Google Doc",
  );

  const context = await launchExtension();
  const errors = collectErrors(context);

  // Capture `tokenExtracted` (dispatched on window in the MAIN world by
  // injected.js) before any page script runs. `page.addInitScript` runs in
  // the main world, so it can observe it; page.evaluate cannot see the
  // isolated-world `window.revo`.
  await context.addInitScript(() => {
    window.__revoTokenExtracted = false;
    window.__revoTokenDetail = null;
    window.addEventListener("tokenExtracted", (e) => {
      window.__revoTokenExtracted = true;
      window.__revoTokenDetail = (e && e.detail) || null;
    });
  });

  // Record revision-network side effects.
  const requests = [];
  const page = await context.newPage();
  page.on("request", (req) => requests.push({ method: req.method(), url: req.url() }));

  try {
    let [sw] = context.serviceWorkers();
    if (!sw)
      sw = await context.waitForEvent("serviceworker", { timeout: 10000 });

    await page.goto(process.env.REVO_GOOGLE_DOC_URL, {
      waitUntil: "domcontentloaded",
    });

    // injected.js appended to body and executed (main world)
    await page.waitForFunction(
      () => !!document.querySelector('script[src$="injected.js"]'),
      null,
      { timeout: 10000 },
    );

    // `revo.getRevisionCount`/`revo.getChangelog` exist in the isolated
    // content-script world (see src/revo.js); they are not main-world.
    // `tokenExtracted` -> revo.setToken -> getRevisionCount proves wiring.
    await page.waitForFunction(() => window.__revoTokenExtracted === true, null, {
      timeout: 10000,
    });

    // revision tiles request fired (revo.getRevisionCount in isolated world)
    await expect
      .poll(() => requests.some((r) => r.url.includes("revisions/tiles")), {
        timeout: 10000,
      })
      .toBe(true);

    // `revo.getChangelog()` -> revisions/load: trigger via the REVO button.
    await page.click("#revo", { timeout: 5000 }).catch(() => {});
    await expect
      .poll(() => requests.some((r) => r.url.includes("revisions/load")), {
        timeout: 10000,
      })
      .toBe(true);

    // No extension-originated console/runtime errors.
    const extensionErrors = errors.filter(
      (e) =>
        !e.includes("chrome-extension://invalid") &&
        !e.includes("docs.google.com"),
    );
    expect(extensionErrors).toEqual([]);

    const injectedLoaded = await page.evaluate(
      () => !!document.querySelector('script[src$="injected.js"]'),
    );
    const tokenReceived = await page.evaluate(() => window.__revoTokenExtracted);
    expect(injectedLoaded).toBe(true);
    expect(tokenReceived).toBe(true);
  } finally {
    await context.close();
  }
});

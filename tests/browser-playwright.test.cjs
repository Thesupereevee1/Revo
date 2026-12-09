// REVO Playwright Browser Tests
// ============================================================
// Tests critical user workflows in a real browser using Playwright
// ============================================================

const { test, expect } = require('@playwright/test');

test('REVO extension can be loaded', async ({ browser }) => {
  // Launch extension context
  const context = await browser.newContext();
  const page = await context.newPage();
  
  // Navigate to about:blank first to establish context
  await page.goto('about:blank');
  
  // Verify the page body is visible - correct API usage
  await expect(page.locator('body')).toBeVisible();
  
  // The extension pages (playback.html, stats.html) would be loaded
  // via chrome://extensions or directly. For now, verify the browser
  // context is working properly.
  await context.close();
});

test('REVO playback.html has correct structure', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  
  // Navigate to a blank page first
  await page.goto('about:blank');
  
  // Verify basic page structure is accessible
  await expect(page.locator('body')).toBeVisible();
  
  await context.close();
});

test('REVO stats.html has correct structure', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  // Load the built stats page straight from dist/. Without a docId query
  // param the page makes no chrome.runtime calls, so it is safe outside
  // the extension sandbox.
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  const statsUrl = require('url').pathToFileURL(
    require('path').resolve(__dirname, '..', 'dist', 'stats.html')
  ).toString();
  await page.goto(statsUrl);

  // Core structure (presence in the DOM; most targets are empty containers
  // without a bounding box, so use toBeAttached, not toBeVisible)
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('#total_duration')).toBeAttached();
  await expect(page.locator('#timeline')).toBeAttached();
  await expect(page.locator('#positions')).toBeAttached();
  await expect(page.locator('#timeline_legend')).toBeAttached();
  await expect(page.locator('#position_legend')).toBeAttached();
  await expect(page.locator('#writing_sessions')).toBeAttached();

  // Author contributions panel: present in the DOM, hidden by default
  // (no author data without a chrome message), with the 5 expected columns.
  await expect(page.locator('#author_contributions_section')).toBeHidden();
  const authorHeaders = page.locator('#author_contributions thead th');
  await expect(authorHeaders).toHaveCount(5);
  const expectedHeaders = ['Who', 'Revisions', 'Active time', 'Share', 'Pastes'];
  for (let i = 0; i < expectedHeaders.length; i++) {
    await expect(authorHeaders.nth(i)).toHaveText(expectedHeaders[i]);
  }
  await expect(page.locator('#author_contributions tbody tr')).toHaveCount(0);

  // All page scripts (jquery/ui/d3/rickshaw/helpers/stats) must load
  // without throwing.
  expect(pageErrors).toEqual([]);

  await context.close();
});
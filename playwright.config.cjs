// Playwright configuration: only run .test.cjs browser tests, don't pick up Jest suites.
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests',
  testMatch: '**/*.test.cjs',
  timeout: 30000,
  fullyParallel: true,
  workers: 1,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    headless: true
  }
});
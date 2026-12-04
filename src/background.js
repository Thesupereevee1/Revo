// ============================================================
// background.js — Service worker for REVO Chrome Extension
// Modular implementation using indexedDB service and computation
// ============================================================

const { openDatabase } = require('./db-service.js');
const { handleMessage, messageHandlers } = require('./message-router.js');
/**
 * Global state
 */
self.revoKills = {};
self.revoAuthorMaps = {};
self.revoPendingRevisions = {};

/**
 * Initialize IndexedDB connection
 */
async function initDatabase() {
  try {
    await openDatabase();
    /* eslint-disable-next-line no-console */
  console.log('IndexedDB initialized successfully');
  } catch (error) {
    /* eslint-disable-next-line no-console */
  console.error('Failed to initialize IndexedDB:', error);
  }
}

initDatabase();

/**
 * Check if processing should be killed
 */
function shouldKill(docId) {
  const kills = self.revoKills || {};
  return !!kills[docId] && delete kills[docId];
}

/**
 * Send progress update to content script
 */
function sendProgress(docId, soFar, outOf) {
  const payload = { msg: 'progress', docId, so_far: soFar, out_of: outOf };
  // Original sends to matching docs tabs; runtime fallback for extension pages.
  try { chrome.runtime.sendMessage(payload); } catch (e) { /* no listener */ }
  try {
    if (chrome.tabs && typeof chrome.tabs.query === 'function') {
      chrome.tabs.query({ url: `*://docs.google.com/*${docId}*` }, (tabs) => {
        (tabs || []).forEach(tab => { if (tab && tab.id !== undefined) { chrome.tabs.sendMessage(tab.id, payload); } });
      });
    }
  } catch (e) { /* tabs unavailable */ }
}

/**
 * Process changelog data received from content script
 */
async function processChangelog(message) {
  // Unified changelog pipeline. The wired 'changelog' message handler in
  // ./message-router is the single source of truth; this keeps the
  // historical processChangelog entry point working (original buildRevisions
  // parity: kill, clearing/progress/cleared, rendered, per-doc clearing,
  // timeline/sessions/paste/author-map persistence).
  const noop = () => {};
  return messageHandlers['changelog'](message, {}, noop);
}

/**
 * Set up message listener
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // async handleMessage calls sendResponse AFTER await; must keep the port open.
  Promise.resolve(handleMessage(message, sender, sendResponse)).catch((error) => {
    /* eslint-disable-next-line no-console */
    console.error('[REVO background] handleMessage failed', message && message.msg, error);
    try { sendResponse({ error: error && error.message }); } catch (e) { /* port closed */ }
  });
  return true; // REQUIRED for async sendResponse; otherwise "message port closed before a response was received"
});

// Export for testing (CommonJS service worker)
module.exports = {
  processChangelog,
  shouldKill,
  sendProgress
};

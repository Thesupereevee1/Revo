// ============================================================
// background.js — Service worker for REVO Chrome Extension
// Modular implementation using indexedDB service and computation
// ============================================================

const { openDatabase } = require('./db-service.js');
const { handleMessage } = require('./message-router.js');
const { computeSessions, detectPasteEvents } = require('./computation.js');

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
  chrome.runtime.sendMessage({
    msg: 'progress',
    docId,
    so_far: soFar,
    out_of: outOf
  });
}

/**
 * Process changelog data received from content script
 */
async function processChangelog(message) {
  const { docId, changelog } = message;
  
  if (shouldKill(docId)) {
    chrome.runtime.sendMessage({ msg: 'cleared', docId });
    return;
  }
  
  try {
    // Parse changelog data. Google Docs prefixes `)]}'` anti-XSSI; revo strips
    // it, but harden anyway. Never let malformed payload crash processChangelog.
    const data = JSON.parse(String(changelog === null || changelog === undefined ? '' : changelog).replace(/^\)\]\}'\s*/, ''));
    const changes = data.changes || [];
    
    if (shouldKill(docId)) {
      chrome.runtime.sendMessage({ msg: 'cleared', docId });
      return;
    }
    
    // Extract author map
    const authorMap = {};
    if (data.userMap) {
      Object.entries(data.userMap).forEach(([id, user]) => {
        authorMap[id] = user.name;
      });
    }
    self.revoAuthorMaps[docId] = authorMap;
    
    // Store revisions
    let processed = 0;
    const total = changes.length;
    
    for (const entry of changes) {
      if (shouldKill(docId)) {
        chrome.runtime.sendMessage({ msg: 'cleared', docId });
        return;
      }
      
      // Skip non-content edits for playback
      if (['nm', 'mlti', 'rplc'].includes(entry.type)) {continue;}
      
      const revision = {
        revno: entry.revno,
        docId,
        timestamp: entry.timestamp,
        uid: entry.uid,
        type: entry.type,
        tab: entry.nmr ? entry.nmr[1] : null
      };
      
      // Handle different edit types
      switch (entry.type) {
        case 'is':
          revision.content = entry.i?.s || '';
          revision.character_count = (entry.i?.s || '').length;
          revision.start_i = entry.i?.bi || 0;
          break;
        case 'ds':
          revision.content = '[deleted]';
          revision.character_count = 0;
          break;
        case 'iss':
          revision.content = entry.i?.s || '';
          revision.character_count = (entry.i?.s || '').length;
          break;
        case 'dss':
          revision.content = '[inline deletion]';
          revision.character_count = 0;
          break;
        default:
          revision.content = JSON.stringify(entry);
      }
      
      // Save to IndexedDB
      await import('./db-service.js').then(m => m.saveRevision(revision));
      
      processed++;
      if (processed % 50 === 0) {
        sendProgress(docId, processed, total);
      }
    }
    
    // Compute and store timeline
    const allRevisions = await import('./db-service.js').then(m => m.getRevisions(docId));
    const timeline = await import('./computation.js').then(m => m.computeTimeline(allRevisions));
    await import('./db-service.js').then(m => m.saveTimeline(timeline));
    
    // Compute and store sessions
    const sessions = computeSessions(allRevisions, self.revoAuthorMaps[docId]);
    for (const session of sessions) {
      session.docId = docId;
      await import('./db-service.js').then(m => m.saveSession(session));
    }
    
    // Detect paste events
    const pastes = detectPasteEvents(allRevisions);
    if (pastes.length > 0) {
      await import('./db-service.js').then(m => m.savePasteEvents(pastes.map(p => ({ ...p, docId }))));
    }
    
    // Store author map in stats
    await import('./db-service.js').then(m => m.saveStats({
      docId,
      authorMap: self.revoAuthorMaps[docId],
      processedAt: Date.now()
    }));
    
    sendProgress(docId, total, total);
    chrome.runtime.sendMessage({ msg: 'cleared', docId });
    
  } catch (error) {
    /* eslint-disable-next-line no-console */
    console.error('Error processing changelog:', error);
    chrome.runtime.sendMessage({ msg: 'cleared', docId });
  }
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

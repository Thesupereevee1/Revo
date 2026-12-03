// ============================================================
// message-router.js — Handles all Chrome extension messages
// CommonJS format for Node.js test compatibility
// ============================================================

const dbService = require('./db-service');
const { computeTimeline, computeSessions, detectPasteEvents } = require('./computation');

/**
 * Map of message handlers
 */
function stripJsonPrefix(s) {
  // Google Docs anti-XSSI prefix `)]}'` (and optional whitespace/newline).
  return String(s === null || s === undefined ? '' : s).replace(/^\)\]\}'\s*/, '');
}

const messageHandlers = {
  /** Get last revision for a document */
  'get-last-revision': async (message, sender, sendResponse) => {
    try {
      const result = await dbService.getLastRevision(message.docId);
      sendResponse(result || { seq: 0, timestamp: null, content: null });
    } catch (error) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO message-router] get-last-revision failed', error);
      sendResponse({ seq: 0, timestamp: null, content: null, error: error.message });
    }
  },
  
  /** Get revisions with pagination */
  'get-revisions': async (message, sender, sendResponse) => {
    const revisions = await dbService.getRevisions(message.docId, message.offset, message.limit);
    sendResponse(revisions);
  },
  
  /** Get paste events */
  'get-paste-events': async (message, sender, sendResponse) => {
    const events = await dbService.getPasteEvents(message.docId);
    sendResponse(events);
  },
  
  /** Get stats data */
  'get-stats-data': async (message, sender, sendResponse) => {
    const stats = await dbService.getStats(message.docId);
    if (!stats) {
      sendResponse(null);
      return;
    }
    
    const sessions = await dbService.getSessions(message.docId);
    const timeline = await dbService.getTimeline(message.docId);
    
    sendResponse({
      sessions,
      authorMap: stats.authorMap || {},
      timeline: timeline && timeline.length > 0 ? { timeline } : null
    });
  },
  
  /** Preview/playback revision */
  'preview': async (message, sender, sendResponse) => {
    const revision = await dbService.getLastRevision(message.docId);
    if (revision && revision.seq > 0) {
      // Open playback page
      const playbackUrl = chrome.runtime.getURL(`playback.html?docId=${message.docId}`);
      chrome.tabs.create({ url: playbackUrl });
      sendResponse({ success: true });
    } else {
      sendResponse({ error: 'No revisions available' });
    }
  },
  
  /** Clear killed flag */
  'clear-killed': (message, sender, sendResponse) => {
    self.revoKills = self.revoKills || {};
    delete self.revoKills[message.docId];
    sendResponse({ success: true });
  },
  
  /** Kill processing */
  'kill': (message, sender, sendResponse) => {
    self.revoKills = self.revoKills || {};
    self.revoKills[message.docId] = true;
    sendResponse({ success: true });
  },
  
  /** Delete all revisions */
  'delete': async (message, sender, sendResponse) => {
    try {
      await dbService.deleteDocumentData(message.docId);
      sendResponse({ success: true });
    } catch (error) {
      sendResponse({ error: error.message });
    }
  },
  
  /** Sign-in callback */
  'sign-in': async (message, sender, sendResponse) => {
    // Always grant entitlement in this build
    sendResponse({ entitled: true });
  },
  
  /** Manual sign-in callback */
  'sign-in-manually': async (message, sender, sendResponse) => {
    // Always grant entitlement
    sendResponse({ entitled: true });
  },
  
  /** Process changelog from content script */
  'changelog': async (message, sender, sendResponse) => {
    try {
      const parsedData = JSON.parse(stripJsonPrefix(message.changelog));
      const changes = parsedData.changes || [];
      
      // Store revisions
      for (const entry of changes) {
        const revision = {
          revno: entry.revno,
          docId: message.docId,
          timestamp: entry.timestamp,
          uid: entry.uid,
          type: entry.type,
          tab: entry.nmr ? entry.nmr[1] : null,
          character_count: entry.i?.s?.length || 0,
          start_i: entry.i?.bi || 0
        };
        await dbService.saveRevision(revision);
      }
      
      // Store author map
      const authorMap = {};
      if (parsedData.userMap) {
        Object.entries(parsedData.userMap).forEach(([id, user]) => {
          authorMap[id] = user.name;
        });
        await dbService.saveStats({
          docId: message.docId,
          authorMap,
          processedAt: Date.now()
        });
      }
      
      // Compute and store timeline
      const allRevisions = await dbService.getRevisions(message.docId);
      const timeline = computeTimeline(allRevisions);
      await dbService.saveTimeline(timeline);
      
      // Compute and store sessions
      const sessions = computeSessions(allRevisions, authorMap);
      for (const session of sessions) {
        session.docId = message.docId;
        await dbService.saveSession(session);
      }
      
      // Detect paste events
      const pastes = detectPasteEvents(allRevisions);
      if (pastes.length > 0) {
        await dbService.savePasteEvents(pastes.map(p => ({ ...p, docId: message.docId })));
      }
      
      sendResponse({ success: true, revisionsCount: changes.length });
      // Original src/background.js processChangelog sends 'cleared' so the
      // content script hides `#revo-message` ("Processing changelog...").
      try { chrome.runtime.sendMessage({ msg: 'cleared', docId: message.docId }); } catch (e) { /* no content listener */ }
    } catch (error) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO message-router] Error processing changelog', error);
      sendResponse({ error: error.message });
      // Always clear "Processing changelog..." even on failure.
      try { chrome.runtime.sendMessage({ msg: 'cleared', docId: message.docId }); } catch (e) { /* no content listener */ }
    }
  },
  
  /** Set author map */
  'set-author-map': (message, sender, sendResponse) => {
    self.revoAuthorMaps = self.revoAuthorMaps || {};
    self.revoAuthorMaps[message.docId] = message.authorMap;
    sendResponse({ success: true });
  },
  
  /** Navigate to stats page */
  'stats': async (message, sender, sendResponse) => {
    const statsPage = `stats.html?docId=${encodeURIComponent(message.docId)}`;
    const fullUrl = chrome.runtime.getURL(statsPage);
    chrome.tabs.create({ url: fullUrl });
    sendResponse({ success: true });
  }
};

/**
 * Handle incoming messages from content scripts or pages
 */
async function handleMessage(message, sender, sendResponse) {
  const handler = messageHandlers[message.msg];
  if (handler) {
    try {
      await handler(message, sender, sendResponse);
    } catch (error) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO message-router] Error handling message', message && message.msg, error);
      sendResponse({ error: error.message });
    }
  } else {
    /* eslint-disable-next-line no-console */
    console.warn('[REVO message-router] Unknown message', message && message.msg);
    sendResponse({ error: `Unknown message: ${message.msg}` });
  }
}

module.exports = { handleMessage, messageHandlers };

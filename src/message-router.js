// ============================================================
// message-router.js — Handles all Chrome extension messages
// CommonJS format for Node.js test compatibility
// ============================================================

const dbService = require('./db-service');
const { precomputeStats, detectPasteEvents } = require('./computation');
const {
  parseChangelogPayload,
  extractChanges,
  normalizeChanges,
  extractAuthorMap
} = require('./changelog');
const { reconstructRevisions, flattenForRender } = require('./render');
const CONTENT_TYPES = ['is', 'ds', 'iss', 'dss', 'msfd'];
// 0.01 keeps these non-rendering ops too: `nm` renames, `ac`/`ucp` tab names.
const METADATA_TYPES = ['nm', 'ac', 'ucp'];

/**
 * Map of message handlers
 */
// (Google Docs anti-XSSI `)]}'` handling + payload normalization live in ./changelog.)

// ---- Broadcast helpers (original chrome.tabs.query + tabs.sendMessage) ----
// Background->content messages must target the doc's tab; chrome.runtime
// .sendMessage from a service worker does NOT reach content scripts.
function docUrlPattern(docId) { return '*://docs.google.com/*' + docId + '*'; }

function notifyDoc(docId, payload) {
  const message = { docId, ...payload };
  // runtime fallback for extension pages/tests. MV3 returns a Promise; when
  // no extension page listens it rejects with "Receiving end does not exist".
  // Always consume it to avoid an unhandled rejection / console error.
  try {
    const result = chrome.runtime.sendMessage(message, () => { void chrome.runtime.lastError; });
    if (result && typeof result.catch === 'function') { result.catch(() => {}); }
  } catch (e) { /* no listener */ }
  try {
    if (chrome.tabs && typeof chrome.tabs.query === 'function') {
      chrome.tabs.query({ url: docUrlPattern(docId) }, (tabs) => {
        (tabs || []).forEach(tab => {
          if (tab && tab.id !== undefined) {
            try {
              const sent = chrome.tabs.sendMessage(tab.id, message, () => { void chrome.runtime.lastError; });
              if (sent && typeof sent.catch === 'function') { sent.catch(() => {}); }
            } catch (e) { /* no content listener */ }
          }
        });
      });
    }
  } catch (e) { /* tabs unavailable */ }
}

function shouldKill(docId) {
  self.revoKills = self.revoKills || {};
  return !!self.revoKills[docId] && (delete self.revoKills[docId], true);
}

// 0-based start index (original ibi-1 / si-1).
function startIndexOf(entry) {
  const t = entry.type || entry.ty;
  if (t === 'ds' || t === 'dss') { return Math.max(0, (entry.si !== undefined ? entry.si : 1) - 1); }
  const ibi = entry.ibi !== undefined ? entry.ibi : (entry.bi !== undefined ? entry.bi : (entry.i && entry.i.bi !== undefined ? entry.i.bi : undefined));
  if (t === 'is' || t === 'iss') { return ibi !== undefined ? Math.max(0, ibi - 1) : 0; }
  return ibi !== undefined ? Math.max(0, ibi - 1) : 0;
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
      notifyDoc(message.docId, { msg: 'clearing' });
      await dbService.deleteDocumentData(message.docId);
      notifyDoc(message.docId, { msg: 'cleared' }); // original msg:'cleared'
      sendResponse({ success: true });
    } catch (error) {
      notifyDoc(message.docId, { msg: 'cleared' });
      sendResponse({ error: error.message });
    }
  },
  
  /** Entitlement check (original; always-grant in this build).
   *  Original reads userEmail + userChromeUUID, returns
   *  {entitlementStatus:{has_active_subscription:true}, client_reference_id}. */
  'check-entitlement': async (message, sender, sendResponse) => {
    let email = message.userEmail || '';
    try {
      const stored = await new Promise((resolve) => {
        if (chrome.storage && chrome.storage.local) { chrome.storage.local.get(['userEmail'], resolve); }
        else { resolve({}); }
      });
      email = message.userEmail || stored.userEmail || email;
    } catch (e) { /* storage unavailable */ }
    sendResponse({ entitlementStatus: { has_active_subscription: true }, client_reference_id: email });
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
      // Robustly parse Google Docs' real `revisions/load` payload:
      // anti-XSSI `)]}'` prefix, JSON on the last line, change list in
      // `changelog` (array-of-tuples, `ty`) OR synthetic `changes`.
      const parsedData = parseChangelogPayload(message.changelog);
      const rawChanges = normalizeChanges(extractChanges(parsedData));
      // Persist only content-affecting ops, flattened (original buildRevisions:
      // mlti->mts, nm->nmc, rplc->snapshot; CONTENT_TYPES is/ds/iss/dss/msfd).
      const changes = flattenForRender(rawChanges).filter(e => CONTENT_TYPES.includes(e.type || e.ty));
      
      // Rebuild rendered `content` snapshots for playback (original `rendered`).
      const renderedContentByRevno = new Map(
        reconstructRevisions(changes).map(r => [String(r.revno), r])
      );

      // Store revisions
      let autoRevno = 0;
      for (const entry of changes) {
        const inserted = typeof entry.s === 'string' ? entry.s
          : (entry.i && typeof entry.i.s === 'string' ? entry.i.s : '');
        const revision = {
          revno: (entry.revno !== undefined && entry.revno !== null) ? entry.revno : (autoRevno++),
          docId: message.docId,
          timestamp: entry.timestamp,
          uid: entry.uid,
          type: entry.type || entry.ty,
          tab: entry.tab !== undefined ? entry.tab : (entry.nmr ? entry.nmr[1] : null),
          character_count: inserted.length || 0,
          start_i: startIndexOf(entry),
          s: inserted,
          deleted_text: (renderedContentByRevno.get(String(entry.revno)) || {}).deleted_text,
          document_length: (renderedContentByRevno.get(String(entry.revno)) || {}).character_count,
          content: (renderedContentByRevno.get(String(entry.revno)) || {}).content || null
        };
        await dbService.saveRevision(revision);
      }

      // Persist non-rendering metadata ops (original stores these too).
      let metaIndex = 0;
      for (const entry of rawChanges) {
        const type = entry.type || entry.ty;
        if (!METADATA_TYPES.includes(type)) {continue;}
        await dbService.saveRevision({
          revno: (entry.revno !== undefined && entry.revno !== null) ? entry.revno : ('meta-' + metaIndex++),
          docId: message.docId,
          timestamp: entry.timestamp,
          uid: entry.uid,
          type,
          tab: entry.tab !== undefined ? entry.tab : (entry.nmr ? entry.nmr[1] : null),
          nmr: entry.nmr,
          nmc: entry.nmc,
          d: entry.d,
          character_count: 0,
          start_i: 0,
          content: null
        });
      }
      
      // Store author map
      const authorMap = extractAuthorMap(parsedData);
      if (Object.keys(authorMap).length > 0) {
        await dbService.saveStats({
          docId: message.docId,
          authorMap,
          processedAt: Date.now()
        });
      }
      
      // Kill/abort parity (original shouldKill + msg:'clearing').
      notifyDoc(message.docId, { msg: 'clearing' });
      if (shouldKill(message.docId)) {
        notifyDoc(message.docId, { msg: 'cleared' });
        sendResponse({ success: true, killed: true, revisionsCount: 0 });
        return;
      }

      // Compute and store timeline + sessions over ALL revisions for this doc.
      // Original precomputeStats + per-doc clearing.
      const allRevisions = await dbService.getRevisions(message.docId, 0, Number.MAX_SAFE_INTEGER);
      const { timeline, sessions, tabNames } = precomputeStats(allRevisions, authorMap);
      await dbService.saveTimeline(timeline);

      // persist author + tabNames (original stats); per-doc clear sessions.
      try {
        const existing = (typeof dbService.getStats === 'function') ? await dbService.getStats(message.docId) : null;
        await dbService.saveStats({ ...(existing || {}), docId: message.docId, authorMap, tabNames, processedAt: Date.now() });
      } catch (e) { /* keep */ }

      if (typeof dbService.clearSessions === 'function') { await dbService.clearSessions(message.docId); }
      for (const session of sessions) {
        session.docId = message.docId;
        await dbService.saveSession(session);
      }
      
      // Detect paste events. Always call (empty list clears stale pastes
      // for this doc; per-doc clear, no global wipe).
      const pastes = detectPasteEvents(allRevisions);
      await dbService.savePasteEvents(pastes.map(p => ({ ...p, docId: message.docId })));
      
      // Original sends `clearing` before clearing, `progress` per revision,
      // and `cleared` to hide `#revo-message`. Broadcast to the doc's tab.
      // Original 0.01 sends `cleared` before the final progress, so the
      // completed modal (with its View link) remains visible at the end.
      notifyDoc(message.docId, { msg: 'cleared' });
      notifyDoc(message.docId, { msg: 'progress', so_far: changes.length, out_of: changes.length });
      sendResponse({ success: true, revisionsCount: changes.length });
    } catch (error) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO message-router] Error processing changelog', error);
      sendResponse({ error: error.message });
      // Always clear "Processing changelog..." even on failure.
      notifyDoc(message.docId, { msg: 'cleared' });
    }
  },
  
  /** Set author map */
  'set-author-map': async (message, sender, sendResponse) => {
    self.revoAuthorMaps = self.revoAuthorMaps || {};
    self.revoAuthorMaps[message.docId] = message.authorMap;
    // Persist so get-stats-data reads it (original e.authorMaps + stats parity).
    try {
      const existing = (typeof dbService.getStats === 'function') ? await dbService.getStats(message.docId) : null;
      await dbService.saveStats({ ...(existing || {}), docId: message.docId, authorMap: message.authorMap, processedAt: Date.now() });
    } catch (e) { /* keep in-memory */ }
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

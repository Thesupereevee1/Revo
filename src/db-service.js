// ============================================================
// IndexedDB service — handles all database operations
// CommonJS format for Node.js test compatibility
// ============================================================

const DB_NAME = 'revo';
const DB_VERSION = 2;
const REVISIONS_STORE = 'revisions';
const SESSIONS_STORE = 'sessions';
const PASTE_EVENTS_STORE = 'paste_events';
const STATS_STORE = 'stats';
const TIMELINE_STORE = 'timeline';

let db = null;

/**
 * Open or connect to IndexedDB
 */
function openDatabase() {
  if (db) {return Promise.resolve(db);}
  
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      db = request.result;
      resolve(db);
    };
    
    request.onupgradeneeded = async (event) => {
      const database = event.target.result;
      const oldVersion = event.oldVersion || 0;

      // Revisions store - keyed by [docId, revno] so separate documents
      // never overwrite each other, and re-processing a revision updates
      // it in place. v1 keyed by `revno` alone; on upgrade rebuild it and
      // PRESERVE the existing rows (deliberate: unlike 0.01, whose v8
      // rebuild dropped/recreated the timeline store and its data on every
      // schema bump, this migration keeps all previously-stored rows).
      if (database.objectStoreNames.contains(REVISIONS_STORE) && oldVersion < 2) {
        const oldStore = event.target.transaction.objectStore(REVISIONS_STORE);
        // Read the legacy rows to completion BEFORE deleting the store:
        // dropping a store that still has an in-flight request aborts the
        // upgrade transaction (strict implementations, incl. the test shim).
        const legacyRows = await new Promise((resolve) => {
          const req = oldStore.getAll();
          req.onsuccess = () => {resolve(req.result || []);};
          req.onerror = () => {resolve([]);}
        });
        rebuildRevisionsStore(database, legacyRows);
      } else if (!database.objectStoreNames.contains(REVISIONS_STORE)) {
        rebuildRevisionsStore(database, []);
      }
      
      // Sessions store
      if (!database.objectStoreNames.contains(SESSIONS_STORE)) {
        database.createObjectStore(SESSIONS_STORE, { keyPath: 'id', autoIncrement: true });
      }
      
      // Paste events store
      if (!database.objectStoreNames.contains(PASTE_EVENTS_STORE)) {
        const pasteStore = database.createObjectStore(PASTE_EVENTS_STORE, { keyPath: 'id', autoIncrement: true });
        pasteStore.createIndex('docId', 'docId', { unique: false });
        pasteStore.createIndex('seq', 'seq', { unique: false });
      }
      
      // Stats store
      if (!database.objectStoreNames.contains(STATS_STORE)) {
        database.createObjectStore(STATS_STORE, { keyPath: 'docId' });
      }
      
      // Timeline store
      if (!database.objectStoreNames.contains(TIMELINE_STORE)) {
        const timelineStore = database.createObjectStore(TIMELINE_STORE, { keyPath: 'id', autoIncrement: true });
        timelineStore.createIndex('docId', 'docId', { unique: false });
      }
    };
  });
}

/**
 * Rebuild the revisions store with the v2 compound key, copying any legacy
 * (v1, revno-keyed) rows across so an upgrade never loses user data.
 *
 * `null`/`undefined` are not valid IndexedDB keys, so legacy rows that
 * predate the `docId` field are stored under this sentinel docId to keep
 * them intact and queryable.
 */
const UNKNOWN_DOC_ID = '(undocumented)';

function rebuildRevisionsStore(database, legacyRows) {
  if (database.objectStoreNames.contains(REVISIONS_STORE)) {
    database.deleteObjectStore(REVISIONS_STORE);
  }
  const revisionsStore = database.createObjectStore(REVISIONS_STORE, { keyPath: ['docId', 'revno'] });
  revisionsStore.createIndex('docId', 'docId', { unique: false });
  revisionsStore.createIndex('timestamp', 'timestamp', { unique: false });
  legacyRows.forEach((row) => {
    const docId = (row.docId !== undefined && row.docId !== null) ? row.docId : UNKNOWN_DOC_ID;
    revisionsStore.put({ ...row, docId });
  });
}

/**
 * Get a transaction for an object store
 */
function getTransaction(storeName, mode = 'readonly') {
  if (!db) {throw new Error('Database not initialized. Call openDatabase() first.');}
  
  const transaction = db.transaction([storeName], mode);
  return transaction.objectStore(storeName);
}

/**
 * Save a revision
 */
function saveRevision(revision) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(REVISIONS_STORE, 'readwrite');
    const request = store.put(revision);
    
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Numeric ordering key for a revision number.
 * Google Docs uses integers; nested edits use `"revno-index"` strings.
 */
function revisionOrder(r) {
  const n = parseInt(r && r.revno, 10);
  return Number.isFinite(n) ? n : 0;
}

/** Sort revisions in document order (revno, then timestamp). */
function compareRevisions(a, b) {
  return (revisionOrder(a) - revisionOrder(b)) || ((a.timestamp || 0) - (b.timestamp || 0));
}

/**
 * Get revisions for a document with pagination.
 * Filters to `docId`, orders in document order, then paginates.
 * (IndexedDB keys here are strings; an `IDBKeyRange.lowerBound(offset)`
 * number range must NOT be applied to the `docId` index.)
 */
function getRevisions(docId, offset = 0, limit = 50) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(REVISIONS_STORE);
    const index = store.index('docId');

    const request = index.getAll(IDBKeyRange.only(docId));

    request.onsuccess = () => {
      const rows = (request.result || [])
        .filter((data) => data.docId === docId)
        .sort(compareRevisions);
      resolve(rows.slice(offset, offset + limit));
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Get last revision for a document
 */
async function getLastRevision(docId) {
  // Ensure DB is open (service worker may receive a message before
  // initDatabase()/openDatabase() finishes); never throw on not-initialized.
  if (!db) {
    try { await openDatabase(); } catch (e) { return { seq: 0, timestamp: null, content: null }; }
  }
  return new Promise((resolve, reject) => {
    let store;
    try { store = getTransaction(REVISIONS_STORE); } catch (e) { resolve({ seq: 0, timestamp: null, content: null }); return; }
    const index = store.index('docId');
    
    const request = index.getAll(IDBKeyRange.only(docId));

    request.onsuccess = () => {
      const revisions = (request.result || []).filter((r) => r.docId === docId).sort(compareRevisions);
      if (revisions.length > 0) {
        const last = revisions[revisions.length - 1];
        resolve({ seq: last.revno, revno: last.revno, timestamp: last.timestamp, content: last.content, rendered: last.content, docId: last.docId, tab: last.tab });
      } else {
        resolve({ seq: 0, timestamp: null, content: null });
      }
    };
    
    request.onerror = () => reject(request.error);
  });
}

/**
 * Save a session
 */
function saveSession(session) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(SESSIONS_STORE, 'readwrite');
    const request = store.add(session);
    
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Get all sessions for a document
 */
function getSessions(docId) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(SESSIONS_STORE);
    const request = store.getAll();
    
    request.onsuccess = () => {
      const sessions = request.result.filter(s => s.docId === docId);
      resolve(sessions);
    };
    
    request.onerror = () => reject(request.error);
  });
}

/**
 * Clear all sessions for a document (original clearAllSessionsByDocId).
 */
function clearSessions(docId) {
  return new Promise((resolve, reject) => {
    if (!db) { resolve(); return; }
    const txn = db.transaction([SESSIONS_STORE], 'readwrite');
    const store = txn.objectStore(SESSIONS_STORE);
    txn.oncomplete = () => resolve();
    txn.onabort = () => reject(txn.error);
    txn.onerror = () => reject(txn.error);
    const req = store.openCursor();
    req.onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) { return; }
      if (cursor.value && cursor.value.docId === docId) { store.delete(cursor.primaryKey); }
      cursor.continue();
    };
  });
}

/**
 * Save paste events. Per-document clear-then-add, awaiting transaction
 * completion so `savePasteEvents` resolves only after all `add`s commit.
 * (Original per-doc `clearAllPastesByDocId`, no global wipe.)
 */
function savePasteEvents(events) {
  return new Promise((resolve, reject) => {
    if (!db) { reject(new Error('Database not initialized')); return; }
    const list = Array.isArray(events) ? events : [];
    const docIds = [...new Set(list.map(e => e && e.docId).filter(Boolean))];

    const clearedDocs = new Set(docIds);

    // single readwrite txn: delete matching docs, then add; resolve on oncomplete
    const txn = db.transaction([PASTE_EVENTS_STORE], 'readwrite');
    const store = txn.objectStore(PASTE_EVENTS_STORE);
    txn.oncomplete = () => resolve(list.length);
    txn.onabort = () => reject(txn.error || new Error('paste events transaction aborted'));
    txn.onerror = () => reject(txn.error);

    const allReq = store.getAll();
    allReq.onsuccess = () => {
      const existing = allReq.result || [];
      existing.forEach(rec => { if (rec && rec.id !== undefined && clearedDocs.has(rec.docId)) { store.delete(rec.id); } });
      list.forEach(e => store.add(e));
    };
    allReq.onerror = () => reject(allReq.error);
  });
}

/**
 * Get paste events for a document
 */
function getPasteEvents(docId) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(PASTE_EVENTS_STORE);
    const index = store.index('docId');
    const request = index.getAll(docId);
    
    request.onsuccess = () => resolve(request.result.sort((a, b) => a.seq - b.seq));
    request.onerror = () => reject(request.error);
  });
}

/**
 * Save stats data
 */
function saveStats(statsData) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(STATS_STORE, 'readwrite');
    const request = store.put(statsData);
    
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Get stats data for a document
 */
function getStats(docId) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(STATS_STORE);
    const request = store.get(docId);
    
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Save timeline data. Per-document clear-then-add, awaiting transaction
 * completion. (Original `timeline` keyed by docId `put`; no global wipe.)
 */
function saveTimeline(timeline) {
  return new Promise((resolve, reject) => {
    if (!db) { reject(new Error('Database not initialized')); return; }
    const list = Array.isArray(timeline) ? timeline : [];
    // NOTE: must be a Set; .has() below is used to delete stale rows.
    const docIds = new Set(list.map(t => t && t.docId).filter(Boolean));

    const txn = db.transaction([TIMELINE_STORE], 'readwrite');
    const store = txn.objectStore(TIMELINE_STORE);
    txn.oncomplete = () => resolve(list.length);
    txn.onabort = () => reject(txn.error || new Error('timeline transaction aborted'));
    txn.onerror = () => reject(txn.error);

    const allReq = store.getAll();
    allReq.onsuccess = () => {
      const existing = allReq.result || [];
      existing.forEach(rec => { if (rec && rec.id !== undefined && docIds.has(rec.docId)) { store.delete(rec.id); } });
      list.forEach(t => { const { id, ...row } = t; void id; store.add(row); });
    };
    allReq.onerror = () => reject(allReq.error);
  });
}

/**
 * Get timeline data for a document
 */
function getTimeline(docId) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(TIMELINE_STORE);
    const index = store.index('docId');
    const request = index.getAll(docId);
    
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Delete all data for a document (per-doc; original clearAllRevisionsByDocId).
 */
function deleteDocumentData(docId) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error('Database not initialized'));
      return;
    }
    
    const stores = [REVISIONS_STORE, SESSIONS_STORE, PASTE_EVENTS_STORE, STATS_STORE, TIMELINE_STORE];
    const transaction = db.transaction(stores, 'readwrite');

    // Per-document delete (not global clear). docId-keyed stores use key; others scan.
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('delete transaction aborted'));
    transaction.onerror = () => reject(transaction.error);

    stores.forEach(storeName => {
      const store = transaction.objectStore(storeName);
      const hasDocId = store.indexNames.contains('docId');

      if (storeName === STATS_STORE) { store.delete(docId); return; }
      if (storeName === REVISIONS_STORE) { /* compound key [docId, revno]; scan below */ }

      const req = hasDocId ? store.index('docId').openCursor(IDBKeyRange.only(docId)) : store.openCursor();
      req.onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor) { return; }
        if (hasDocId || (cursor.value && cursor.value.docId === docId)) { store.delete(cursor.primaryKey); }
        cursor.continue();
      };
    });
  });
}

module.exports = {
  UNKNOWN_DOC_ID,
  openDatabase,
  saveRevision,
  getRevisions,
  getLastRevision,
  saveSession,
  getSessions,
  clearSessions,
  savePasteEvents,
  getPasteEvents,
  saveStats,
  getStats,
  saveTimeline,
  getTimeline,
  deleteDocumentData
};

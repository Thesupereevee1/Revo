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
    
    request.onupgradeneeded = (event) => {
      const database = event.target.result;
      const oldVersion = event.oldVersion || 0;

      // Revisions store - keyed by [docId, revno] so separate documents
      // never overwrite each other, and re-processing a revision updates
      // it in place. (v1 keyed by `revno` alone; recreate on upgrade.)
      if (database.objectStoreNames.contains(REVISIONS_STORE) && oldVersion < 2) {
        database.deleteObjectStore(REVISIONS_STORE);
      }
      if (!database.objectStoreNames.contains(REVISIONS_STORE)) {
        const revisionsStore = database.createObjectStore(REVISIONS_STORE, { keyPath: ['docId', 'revno'] });
        revisionsStore.createIndex('docId', 'docId', { unique: false });
        revisionsStore.createIndex('timestamp', 'timestamp', { unique: false });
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
        resolve({ seq: last.revno, timestamp: last.timestamp, content: last.content });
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
    const store = getTransaction(SESSIONS_STORE, 'readwrite');
    const request = store.getAll();
    
    request.onsuccess = () => {
      const sessions = request.result.filter(s => s.docId === docId);
      resolve(sessions);
    };
    
    request.onerror = () => reject(request.error);
  });
}

/**
 * Save paste events
 */
function savePasteEvents(events) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(PASTE_EVENTS_STORE, 'readwrite');
    const request = store.clear();
    
    request.onsuccess = () => {
      const promises = events.map(e => store.add(e));
      Promise.all(promises).then(resolve).catch(reject);
    };
    
    request.onerror = () => reject(request.error);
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
 * Save timeline data
 */
function saveTimeline(timeline) {
  return new Promise((resolve, reject) => {
    const store = getTransaction(TIMELINE_STORE, 'readwrite');
    const request = store.clear();
    
    request.onsuccess = () => {
      const promises = timeline.map(t => store.add(t));
      Promise.all(promises).then(resolve).catch(reject);
    };
    
    request.onerror = () => reject(request.error);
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
 * Delete all data for a document
 */
function deleteDocumentData(_docId) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error('Database not initialized'));
      return;
    }
    
    const stores = [REVISIONS_STORE, SESSIONS_STORE, PASTE_EVENTS_STORE, STATS_STORE, TIMELINE_STORE];
    const transaction = db.transaction(stores, 'readwrite');
    
    let completed = 0;
    const total = stores.length;
    
    function checkComplete() {
      completed++;
      if (completed === total) {resolve();}
    }
    
    stores.forEach(storeName => {
      const store = transaction.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = checkComplete;
      req.onerror = () => reject(req.error);
    });
  });
}

module.exports = {
  openDatabase,
  saveRevision,
  getRevisions,
  getLastRevision,
  saveSession,
  getSessions,
  savePasteEvents,
  getPasteEvents,
  saveStats,
  getStats,
  saveTimeline,
  getTimeline,
  deleteDocumentData
};

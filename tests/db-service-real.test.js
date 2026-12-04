// ============================================================
// Real IndexedDB tests for db-service (fake-indexeddb shim).
// Regression coverage for getRevisions pagination/filtering/order
// and getLastRevision, which were previously untested against a
// real IndexedDB implementation.
// ============================================================

const { IDBFactory } = require('fake-indexeddb');

// Fresh in-memory IndexedDB per test file.
global.indexedDB = new IDBFactory();
global.IDBKeyRange = require('fake-indexeddb').IDBKeyRange;
if (typeof global.structuredClone !== 'function') {
  global.structuredClone = (v) => JSON.parse(JSON.stringify(v));
}

const dbService = require('../src/db-service');

async function reset() {
  // reset module-internal db handle + fresh factory
  jest.resetModules();
}

describe('db-service against real IndexedDB', () => {
  let service;

  beforeEach(async () => {
    global.indexedDB = new IDBFactory();
    jest.resetModules();
    service = require('../src/db-service');
    await service.openDatabase();
  });

  it('getRevisions returns only this doc, ordered, paginated', async () => {
    // two docs sharing revno values; insert out of order
    await service.saveRevision({ revno: 2, docId: 'A', timestamp: 200, uid: 'u' });
    await service.saveRevision({ revno: 1, docId: 'B', timestamp: 50, uid: 'u' });
    await service.saveRevision({ revno: 1, docId: 'A', timestamp: 100, uid: 'u' });
    await service.saveRevision({ revno: 3, docId: 'A', timestamp: 300, uid: 'u' });

    const all = await service.getRevisions('A', 0, 1000);
    expect(all.map(r => r.revno)).toEqual([1, 2, 3]);
    expect(all.every(r => r.docId === 'A')).toBe(true);

    const page = await service.getRevisions('A', 1, 1);
    expect(page).toHaveLength(1);
    expect(page[0].revno).toBe(2);
  });

  it('revisions for different docs do not overwrite each other', async () => {
    await service.saveRevision({ revno: 1, docId: 'A', timestamp: 100, uid: 'u' });
    await service.saveRevision({ revno: 1, docId: 'B', timestamp: 100, uid: 'u' });

    const a = await service.getRevisions('A', 0, 1000);
    const b = await service.getRevisions('B', 0, 1000);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0].docId).toBe('A');
    expect(b[0].docId).toBe('B');
  });

  it('saveTimeline does not throw and replaces only this doc rows', async () => {
    await service.saveTimeline([{ docId: 'A', timestamp: 1, character_count: 1, start_i: 0 }]);
    await service.saveTimeline([{ docId: 'A', timestamp: 2, character_count: 2, start_i: 1 }]);
    const rows = await service.getTimeline('A');
    expect(rows).toHaveLength(1);
    expect(rows[0].timestamp).toBe(2);
  });

  it('saveTimeline isolates docs when explicit ids collide and clears only that doc', async () => {
    await service.saveTimeline([{ id: 1, docId: 'B', timestamp: 1 }]);
    await expect(service.saveTimeline([{ id: 1, docId: 'A', timestamp: 2 }])).resolves.toBe(1);
    expect(await service.getTimeline('A')).toHaveLength(1);
    expect(await service.getTimeline('B')).toHaveLength(1);

    await service.saveTimeline([{ docId: 'A', timestamp: 3 }]);
    expect((await service.getTimeline('A')).map(r => r.timestamp)).toEqual([3]);
    expect(await service.getTimeline('B')).toHaveLength(1);
  });

  it('v1 -> v2 upgrade preserves legacy revisions (no data loss)', async () => {
    // Seed a v1 database: revisions keyed by `revno` alone (pre-docId).
    const factory = new IDBFactory();
    global.indexedDB = factory;
    await new Promise((resolve, reject) => {
      const req = factory.open('revo', 1);
      req.onupgradeneeded = (event) => {
        event.target.result.createObjectStore('revisions', { keyPath: 'revno' });
      };
      req.onsuccess = () => {
        const v1db = req.result;
        const txn = v1db.transaction('revisions', 'readwrite');
        const store = txn.objectStore('revisions');
        store.put({ revno: 1, docId: 'A', timestamp: 100, uid: 'u' });
        // Oldest v1 rows may not have had docId at all.
        store.put({ revno: 2, timestamp: 200, uid: 'u' });
        txn.oncomplete = () => { v1db.close(); resolve(); };
        txn.onerror = () => reject(txn.error);
      };
      req.onerror = () => reject(req.error);
    });

    jest.resetModules();
    const service = require('../src/db-service');
    const { UNKNOWN_DOC_ID } = service;
    await service.openDatabase(); // opens v2 over the v1 database

    // docId-keyed rows survive the schema rebuild.
    const a = await service.getRevisions('A', 0, 1000);
    expect(a.map(r => r.revno)).toEqual([1]);
    expect(a[0].timestamp).toBe(100);

    // Rows without a legacy docId are preserved under the sentinel docId
    // (null/undefined are not valid IndexedDB keys).
    const orphans = await service.getRevisions(UNKNOWN_DOC_ID, 0, 1000);
    expect(orphans.map(r => r.revno)).toEqual([2]);
  });

  it('getLastRevision returns the last revision for the doc', async () => {
    await service.saveRevision({ revno: 1, docId: 'A', timestamp: 100, uid: 'u' });
    await service.saveRevision({ revno: 2, docId: 'A', timestamp: 200, uid: 'u' });
    await service.saveRevision({ revno: 1, docId: 'B', timestamp: 999, uid: 'u' });

    const last = await service.getLastRevision('A');
    expect(last.seq).toBe(2);

    const none = await service.getLastRevision('ZZZ');
    expect(none.seq).toBe(0);
  });
});

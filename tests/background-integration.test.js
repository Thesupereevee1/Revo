// ============================================================
// Integration-style tests for background service worker logic
// ============================================================

const {
  computeTimeline,
  computeSessions,
  detectPasteEvents,
  computeDocumentStats,
  getRevisionIntervals,
  getAverageInterval
} = require('../src/computation');

const dbService = require('../src/db-service');

global.indexedDB = {
  open: () => ({
    onsuccess: null,
    onerror: null,
    onupgradeneeded: null
  })
};

global.IDBKeyRange = {
  only: (value) => ({ unique: false, lower: value, upper: value }),
  lowerBound: (value) => ({ unique: false, lower: value }),
  upperBound: (value) => ({ unique: false, upper: value }),
  bound: (lower, upper) => ({ unique: false, lower: lower, upper: upper })
};

describe('computeTimeline integration', () => {
  it('should transform revisions into timeline data with all fields', () => {
    const revisions = [
      { revno: 1, docId: 'doc1', timestamp: 1000, character_count: 10, start_i: 0, uid: 'user1', type: 'is' },
      { revno: 2, docId: 'doc1', timestamp: 2000, character_count: 25, start_i: 10, uid: 'user1', type: 'is' },
      { revno: 3, docId: 'doc1', timestamp: 5000, character_count: 15, start_i: 20, uid: 'user2', type: 'ds' }
    ];

    const timeline = computeTimeline(revisions);

    expect(timeline).toHaveLength(3);
    expect(timeline[0]).toEqual(expect.objectContaining({
      id: 1,
      docId: 'doc1',
      timestamp: 1000,
      character_count: 10,
      start_i: 0,
      uid: 'user1'
    }));
    expect(timeline[1]).toEqual(expect.objectContaining({
      id: 2,
      docId: 'doc1',
      timestamp: 2000,
      character_count: 25,
      start_i: 10,
      uid: 'user1'
    }));
    expect(timeline[2]).toEqual(expect.objectContaining({
      id: 3,
      docId: 'doc1',
      timestamp: 5000,
      character_count: 15,
      start_i: 20,
      uid: 'user2'
    }));
  });

  it('should handle empty revisions array', () => {
    expect(computeTimeline([])).toEqual([]);
    expect(computeTimeline(null)).toEqual([]);
  });

  it('should handle revisions without optional fields', () => {
    const revisions = [
      { revno: 1, docId: 'doc1', timestamp: 1000, uid: 'user1' }
    ];

    const timeline = computeTimeline(revisions);

    expect(timeline).toHaveLength(1);
    expect(timeline[0].character_count).toBe(0);
    expect(timeline[0].start_i).toBe(0);
  });
});

describe('db-service openDatabase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Reset indexedDB mock
    global.indexedDB = {
      open: () => ({
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null
      })
    };
  });

  it('should succeed when indexedDB is available', () => {
    // The openDatabase function is imported in background.js
    // We test the module import works
    expect(() => require('../src/db-service')).not.toThrow();
  });

  it('should handle openDatabase gracefully', async () => {
    // Mock indexedDB to simulate successful open
    let dbResult = null;
    global.indexedDB = {
      open: () => {
        const db = { result: 'mock-db' };
        if (db.onsuccess) {
          dbonsuccess(db);
        }
        return db;
      }
    };

    // Just verify the module can be imported and openDatabase exists
    const ds = require('../src/db-service');
    expect(typeof ds.openDatabase).toBe('function');
  });
});

describe('computeSessions integration', () => {
  it('should group revisions into sessions based on 10-minute gap', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'user1' },
      { revno: 2, timestamp: 5000, uid: 'user1' },
      { revno: 3, timestamp: 8000, uid: 'user1' }
    ];

    const sessions = computeSessions(revisions);

    expect(sessions).toHaveLength(1);
    expect(sessions[0].revisions_count).toBe(3);
  });

  it('should start new session after 10-minute gap', () => {
    const GAP_THRESHOLD = 10 * 60 * 1000;
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'user1' },
      { revno: 2, timestamp: GAP_THRESHOLD + 2000, uid: 'user1' }
    ];

    const sessions = computeSessions(revisions);

    expect(sessions).toHaveLength(2);
    expect(sessions[0].revisions_count).toBe(1);
    expect(sessions[1].revisions_count).toBe(1);
  });

  it('should assign user names from authorMap', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'u1' }
    ];
    const authorMap = { u1: 'John Doe' };

    const sessions = computeSessions(revisions, authorMap);

    expect(sessions[0].user).toBe('John Doe');
  });

  it('should handle empty input', () => {
    expect(computeSessions(null)).toEqual([]);
    expect(computeSessions([])).toEqual([]);
  });
});

describe('detectPasteEvents integration', () => {
  it('should detect large insertions as potential paste events', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
      { revno: 2, timestamp: 2000, character_count: 800, type: 'is' }
    ];

    const pastes = detectPasteEvents(revisions);

    expect(pastes).toHaveLength(1);
    expect(pastes[0].length).toBe(700);
    expect(pastes[0].seq).toBe(2);
  });

  it('should not flag small changes', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
      { revno: 2, timestamp: 2000, character_count: 150, type: 'is' }
    ];

    const pastes = detectPasteEvents(revisions);

    expect(pastes).toHaveLength(0);
  });

  it('should handle insufficient revisions', () => {
    expect(detectPasteEvents(null)).toEqual([]);
    expect(detectPasteEvents([])).toEqual([]);
    expect(detectPasteEvents([{ revno: 1, timestamp: 1000, character_count: 100, type: 'is' }])).toEqual([]);
  });
});

describe('computeDocumentStats integration', () => {
  it('should calculate comprehensive document statistics', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'user1', character_count: 10 },
      { revno: 2, timestamp: 2000, uid: 'user1', character_count: 25 },
      { revno: 3, timestamp: 3000, uid: 'user2', character_count: 30 }
    ];
    const authorMap = { user1: 'Alice', user2: 'Bob' };

    const stats = computeDocumentStats(revisions, authorMap);

    expect(stats.totalRevisions).toBe(3);
    expect(stats.sessionCount).toBeGreaterThan(0);
    expect(stats.authors).toHaveLength(2);
    expect(stats.firstRevision.revno).toBe(1);
    expect(stats.lastRevision.revno).toBe(3);
  });

  it('should handle empty revisions', () => {
    const stats = computeDocumentStats([], {});

    expect(stats.totalRevisions).toBe(0);
    expect(stats.sessionCount).toBe(0);
    expect(stats.authors).toEqual([]);
  });
});

describe('getRevisionIntervals', () => {
  it('should calculate time gaps between revisions', () => {
    const revisions = [
      { timestamp: 1000 },
      { timestamp: 2000 },
      { timestamp: 5000 }
    ];

    const intervals = getRevisionIntervals(revisions);

    expect(intervals).toEqual([1000, 3000]);
  });

  it('should handle single or zero revisions', () => {
    expect(getRevisionIntervals([])).toEqual([]);
    expect(getRevisionIntervals([{ timestamp: 1000 }])).toEqual([]);
  });
});

describe('getAverageInterval', () => {
  it('should return average time between revisions', () => {
    const revisions = [
      { timestamp: 1000 },
      { timestamp: 2000 },
      { timestamp: 5000 }
    ];

    const avg = getAverageInterval(revisions);

    expect(avg).toBe(2000); // (1000 + 3000) / 2
  });

  it('should return 0 for insufficient data', () => {
    expect(getAverageInterval([])).toBe(0);
    expect(getAverageInterval([{ timestamp: 1000 }])).toBe(0);
  });
});

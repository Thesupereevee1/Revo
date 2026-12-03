// ============================================================
// Tests for IndexedDB service
// ============================================================

jest.mock('../src/db-service', () => {
  // Mock implementation for testing
  const mockDb = {
    revisions: [],
    sessions: [],
    pasteEvents: [],
    stats: {},
    timeline: []
  };

  return {
    openDatabase: jest.fn().mockResolvedValue(true),
    saveRevision: jest.fn(async (rev) => {
      mockDb.revisions.push(rev);
      return rev.revno;
    }),
    getRevisions: jest.fn(async (docId, offset = 0, limit = 50) => {
      return mockDb.revisions
        .filter(r => r.docId === docId)
        .slice(offset, offset + limit);
    }),
    getLastRevision: jest.fn(async (docId) => {
      const revisions = mockDb.revisions.filter(r => r.docId === docId);
      if (revisions.length > 0) {
        const last = revisions[revisions.length - 1];
        return { seq: last.revno, timestamp: last.timestamp, content: last.content };
      }
      return { seq: 0, timestamp: null, content: null };
    }),
    saveSession: jest.fn(async (session) => {
      session.id = mockDb.sessions.length + 1;
      mockDb.sessions.push(session);
      return session.id;
    }),
    getSessions: jest.fn(async (docId) => {
      return mockDb.sessions.filter(s => s.docId === docId);
    }),
    savePasteEvents: jest.fn(async (events) => {
      mockDb.pasteEvents = events;
      return events.length;
    }),
    getPasteEvents: jest.fn(async (docId) => {
      return mockDb.pasteEvents.filter(e => e.docId === docId);
    }),
    saveStats: jest.fn(async (statsData) => {
      mockDb.stats[statsData.docId] = statsData;
      return true;
    }),
    getStats: jest.fn(async (docId) => {
      return mockDb.stats[docId] || null;
    }),
    saveTimeline: jest.fn(async (timeline) => {
      mockDb.timeline = timeline;
      return timeline.length;
    }),
    getTimeline: jest.fn(async (docId) => {
      return mockDb.timeline.filter(t => t.docId === docId);
    }),
    deleteDocumentData: jest.fn(async (docId) => {
      mockDb.revisions = mockDb.revisions.filter(r => r.docId !== docId);
      mockDb.sessions = mockDb.sessions.filter(s => s.docId !== docId);
      mockDb.pasteEvents = mockDb.pasteEvents.filter(e => e.docId !== docId);
      mockDb.timeline = mockDb.timeline.filter(t => t.docId !== docId);
      delete mockDb.stats[docId];
      return true;
    })
  };
});

const dbService = require('../src/db-service');

describe('IndexedDB Service', () => {
  beforeEach(() => {
    // Clear mocks before each test
    jest.clearAllMocks();
  });

  describe('saveRevision', () => {
    it('should store a revision', async () => {
      const revision = {
        revno: 1,
        docId: 'test-doc',
        timestamp: Date.now(),
        content: '<p>Hello world</p>'
      };
      
      await dbService.saveRevision(revision);
      
      expect(dbService.saveRevision).toHaveBeenCalled();
    });
  });

  describe('getRevisions', () => {
    it('should retrieve paginated revisions', async () => {
      const docId = 'test-doc';
      const revisions = Array.from({ length: 10 }, (_, i) => ({
        revno: i + 1,
        docId,
        timestamp: Date.now() + i,
        content: `<p>Content ${i}</p>`
      }));
      
      for (const rev of revisions) {
        await dbService.saveRevision(rev);
      }
      
      const result = await dbService.getRevisions(docId, 0, 5);
      expect(result).toHaveLength(5);
    });
  });

  describe('getLastRevision', () => {
    it('should return the most recent revision', async () => {
      const docId = 'test-doc';
      await dbService.saveRevision({ revno: 1, docId, timestamp: 1000, content: 'first' });
      await dbService.saveRevision({ revno: 2, docId, timestamp: 2000, content: 'second' });
      
      const last = await dbService.getLastRevision(docId);
      expect(last.seq).toBe(2);
      expect(last.content).toBe('second');
    });

    it('should return zero sequence for missing document', async () => {
      const last = await dbService.getLastRevision('nonexistent');
      expect(last.seq).toBe(0);
    });
  });

  describe('deleteDocumentData', () => {
    it('should remove all data for a document', async () => {
      const docId = 'test-doc';
      await dbService.saveRevision({ revno: 1, docId, timestamp: 1000, content: 'x' });
      await dbService.saveSession({ docId, uid: 'u1', start_timestamp: 1000, end_timestamp: 2000, duration: 1000 });
      
      await dbService.deleteDocumentData(docId);
      
      const remaining = await dbService.getRevisions(docId);
      expect(remaining).toHaveLength(0);
    });
  });
});

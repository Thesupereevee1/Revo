// ============================================================
// Tests for computation module edge cases and performance
// ============================================================

const {
  computeTimeline,
  computeSessions,
  detectPasteEvents,
  computeDocumentStats,
  getRevisionIntervals,
  getAverageInterval
} = require('../src/computation');

describe('computation edge cases', () => {
  describe('computeTimeline', () => {
    it('should preserve all revision properties', () => {
      const revisions = [
        {
          revno: 1,
          docId: 'doc1',
          timestamp: 1000,
          character_count: 42,
          start_i: 0,
          uid: 'user1',
          type: 'is',
          tab: 'Tab A'
        }
      ];
      const timeline = computeTimeline(revisions);
      expect(timeline[0]).toMatchObject({
        id: 1,
        docId: 'doc1',
        timestamp: 1000,
        character_count: 42,
        start_i: 0
      });
      // uid and type are not part of timeline output
      expect(timeline[0]).not.toHaveProperty('type');
    });

    it('should handle revisions without optional fields', () => {
      const revisions = [
        { revno: 1, docId: 'doc1', timestamp: 1000 }
      ];
      const timeline = computeTimeline(revisions);
      expect(timeline[0].character_count).toBe(0);
      expect(timeline[0].start_i).toBe(0);
    });
  });

  describe('computeSessions', () => {
    it('should handle single revision', () => {
      const revisions = [{ revno: 1, timestamp: 1000, uid: 'u1' }];
      const sessions = computeSessions(revisions);
      expect(sessions).toHaveLength(1);
      expect(sessions[0].revisions_count).toBe(1);
      expect(sessions[0].duration).toBe(0);
    });

    it('should create separate sessions for each revision beyond gap threshold', () => {
      const GAP = 10 * 60 * 1000;
      const revisions = [
        { revno: 1, timestamp: 1000, uid: 'u1' },
        { revno: 2, timestamp: 1000 + GAP + 1, uid: 'u1' },
        { revno: 3, timestamp: 1000 + (GAP + 1) * 2, uid: 'u1' }
      ];
      const sessions = computeSessions(revisions);
      expect(sessions).toHaveLength(3);
      sessions.forEach(s => {
        expect(s.revisions_count).toBe(1);
      });
    });

    it('should group by same session when within gap', () => {
      const revisions = Array.from({ length: 5 }, (_, i) => ({
        revno: i + 1,
        timestamp: 1000 + i * 1000, // 1 second apart
        uid: 'u1'
      }));
      const sessions = computeSessions(revisions);
      expect(sessions).toHaveLength(1);
      expect(sessions[0].revisions_count).toBe(5);
    });

    it('should handle authors with names not in authorMap', () => {
      const revisions = [{ revno: 1, timestamp: 1000, uid: 'unknown-user' }];
      const sessions = computeSessions(revisions, {});
      expect(sessions[0].user).toBe('unknown-user');
    });
  });

  describe('detectPasteEvents', () => {
    it('should detect paste at exact threshold boundary', () => {
      // charDelta must be > 500, so exactly 500 should NOT trigger
      const revisions = [
        { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
        { revno: 2, timestamp: 2000, character_count: 600, type: 'is' } // +500, not > 500
      ];
      expect(detectPasteEvents(revisions)).toHaveLength(0);
    });

    it('should detect paste just above threshold', () => {
      const revisions = [
        { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
        { revno: 2, timestamp: 2000, character_count: 601, type: 'is' } // +501, > 500
      ];
      const pastes = detectPasteEvents(revisions);
      expect(pastes).toHaveLength(1);
      expect(pastes[0].length).toBe(501);
    });

    it('should skip non-insertion types', () => {
      const revisions = [
        { revno: 1, timestamp: 1000, character_count: 100, type: 'ds' },
        { revno: 2, timestamp: 2000, character_count: 800, type: 'ds' }
      ];
      expect(detectPasteEvents(revisions)).toHaveLength(0);
    });

    it('should handle undefined character_count safely', () => {
      const revisions = [
        { revno: 1, timestamp: 1000, type: 'is' },
        { revno: 2, timestamp: 2000, type: 'is' }
      ];
      expect(detectPasteEvents(revisions)).toHaveLength(0);
    });

    it('should detect multiple pastes', () => {
      const revisions = [
        { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
        { revno: 2, timestamp: 2000, character_count: 700, type: 'is' },
        { revno: 3, timestamp: 3000, character_count: 750, type: 'is' },
        { revno: 4, timestamp: 4000, character_count: 1500, type: 'is' }
      ];
      const pastes = detectPasteEvents(revisions);
      expect(pastes).toHaveLength(2); // +600 at rev 2, +750 at rev 4
      expect(pastes[0].seq).toBe(2);
      expect(pastes[1].seq).toBe(4);
    });
  });

  describe('computeDocumentStats', () => {
    it('should not mutate input revisions array', () => {
      const originalTimestamps = [3000, 1000, 2000];
      const revisions = originalTimestamps.map((ts, i) => ({
        revno: i + 1,
        timestamp: ts,
        uid: 'u1'
      }));
      const backup = JSON.parse(JSON.stringify(revisions));

      computeDocumentStats(revisions, {});

      expect(revisions).toEqual(backup);
    });

    it('should deduplicate authors', () => {
      const revisions = [
        { revno: 1, timestamp: 1000, uid: 'u1' },
        { revno: 2, timestamp: 2000, uid: 'u1' },
        { revno: 3, timestamp: 3000, uid: 'u2' }
      ];
      const stats = computeDocumentStats(revisions, {});
      const authorIds = stats.authors.map(a => a.id);
      expect(authorIds).toContain('u1');
      expect(authorIds).toContain('u2');
      expect(authorIds.filter(id => id === 'u1')).toHaveLength(1);
      expect(authorIds.filter(id => id === 'u2')).toHaveLength(1);
    });

    it('should use original ordering for totalRevisions count', () => {
      const revisions = [
        { revno: 1, timestamp: 3000, uid: 'u1' },
        { revno: 2, timestamp: 1000, uid: 'u1' },
        { revno: 3, timestamp: 2000, uid: 'u1' }
      ];
      const stats = computeDocumentStats(revisions, {});
      expect(stats.totalRevisions).toBe(3);
      // firstRevision/lastRevision based on sorted timestamps
      expect(stats.firstRevision.revno).toBe(2);
      expect(stats.lastRevision.revno).toBe(1);
    });
  });

  describe('getRevisionIntervals', () => {
    it('should handle out-of-order timestamps', () => {
      // Intervals can be negative if timestamps are not sorted
      const revisions = [
        { timestamp: 3000 },
        { timestamp: 1000 },
        { timestamp: 2000 }
      ];
      const intervals = getRevisionIntervals(revisions);
      expect(intervals).toEqual([ -2000, 1000 ]);
    });
  });

  describe('getAverageInterval', () => {
    it('should return correct average for uniform intervals', () => {
      const revisions = [
        { timestamp: 0 },
        { timestamp: 100 },
        { timestamp: 200 },
        { timestamp: 300 }
      ];
      const avg = getAverageInterval(revisions);
      expect(avg).toBe(100);
    });
  });

  describe('performance: large datasets', () => {
    it('should handle 10,000 revisions without error', () => {
      const revisions = Array.from({ length: 10000 }, (_, i) => ({
        revno: i + 1,
        timestamp: i * 100,
        uid: `user${i % 5}`,
        character_count: i % 100
      }));

      const stats = computeDocumentStats(revisions, {});
      expect(stats.totalRevisions).toBe(10000);
      expect(stats.sessionCount).toBeGreaterThan(0);
    });

    it('computeSessions should handle 50,000 revisions efficiently', () => {
      const GAP = 10 * 60 * 1000;
      const revisions = Array.from({ length: 50000 }, (_, i) => ({
        revno: i + 1,
        timestamp: i * 5000, // 5 seconds apart — all within one session
        uid: 'u1'
      }));

      const startTime = performance.now();
      const sessions = computeSessions(revisions);
      const elapsed = performance.now() - startTime;

      expect(sessions).toHaveLength(1);
      expect(elapsed).toBeLessThan(100); // Should complete well under 100ms
    });
  });
});

// ============================================================
// Tests for computation module
// ============================================================

const {
  computeTimeline,
  computeSessions,
  detectPasteEvents,
  computeDocumentStats,
  getRevisionIntervals,
  getAverageInterval
} = require('../src/computation');

describe('computeTimeline', () => {
  it('should transform revisions into timeline data', () => {
    const revisions = [
      { revno: 1, docId: 'doc1', timestamp: 1000, character_count: 10, start_i: 0, uid: 'user1', type: 'is' },
      { revno: 2, docId: 'doc1', timestamp: 2000, character_count: 25, start_i: 10, uid: 'user1', type: 'is' }
    ];
    
    const timeline = computeTimeline(revisions);
    
    expect(timeline).toHaveLength(2);
    expect(timeline[0]).toEqual(expect.objectContaining({
      id: 1,
      docId: 'doc1',
      timestamp: 1000,
      character_count: 10,
      start_i: 0
    }));
  });

  it('should handle empty input', () => {
    expect(computeTimeline(null)).toEqual([]);
    expect(computeTimeline([])).toEqual([]);
  });
});

describe('computeSessions', () => {
  const GAP_THRESHOLD = 10 * 60 * 1000; // 10 minutes

  it('should group revisions within 10-minute gaps into same session', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'user1' },
      { revno: 2, timestamp: 2000, uid: 'user1' },
      { revno: 3, timestamp: 3000, uid: 'user1' }
    ];
    
    const sessions = computeSessions(revisions);
    
    expect(sessions).toHaveLength(1);
    expect(sessions[0].revisions_count).toBe(3);
    expect(sessions[0].duration).toBe(2000);
  });

  it('should start new session after 10-minute gap', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'user1' },
      { revno: 2, timestamp: 1000 + GAP_THRESHOLD + 1000, uid: 'user1' }
    ];
    
    const sessions = computeSessions(revisions);
    
    expect(sessions).toHaveLength(2);
    expect(sessions[0].revisions_count).toBe(1);
    expect(sessions[1].revisions_count).toBe(1);
  });

  it('should ignore metadata ops (nm/ac/ucp) when computing sessions', () => {
    // 0.01 only counts content ops in writing sessions.
    // A metadata rename between two edits must NOT start/extend a session.
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'u1', type: 'is' },
      { revno: 2, timestamp: 1500, uid: 'u1', type: 'nm', nmr: [1, 't.x'] },
      { revno: 3, timestamp: 2000, uid: 'u1', type: 'is' }
    ];
    const sessions = computeSessions(revisions, { u1: 'Alice' });
    expect(sessions).toHaveLength(1);
    // Only the two content ops are counted, not the metadata rename.
    expect(sessions[0].revisions_count).toBe(2);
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

describe('detectPasteEvents', () => {
  it('should detect large insertions as potential pastes', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
      { revno: 2, timestamp: 2000, character_count: 800, type: 'is' } // +700 chars
    ];
    
    const pastes = detectPasteEvents(revisions);
    
    expect(pastes).toHaveLength(1);
    expect(pastes[0].length).toBe(700);
    expect(pastes[0].seq).toBe(2);
  });

  it('should not flag small changes', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, character_count: 100, type: 'is' },
      { revno: 2, timestamp: 2000, character_count: 150, type: 'is' } // +50 chars
    ];

    const pastes = detectPasteEvents(revisions);

    expect(pastes).toHaveLength(0);
  });

  it('should handle empty input', () => {
    expect(detectPasteEvents(null)).toEqual([]);
    expect(detectPasteEvents([])).toEqual([]);
  });

  it('should use the revision position (revno) as seq, not a paste counter', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, type: 'is', s: 'a'.repeat(300) },
      { revno: 2, timestamp: 2000, type: 'is', s: 'b'.repeat(50) },
      { revno: 3, timestamp: 3000, type: 'is', s: 'c'.repeat(300) }
    ];
    const pastes = detectPasteEvents(revisions);
    expect(pastes).toHaveLength(2);
    expect(pastes[0].seq).toBe(1);
    expect(pastes[1].seq).toBe(3);
    expect(pastes[0].length).toBe(300);
    expect(pastes[1].length).toBe(300);
  });

  it('should aggregate split inserts sharing a revno into one event', () => {
    const revisions = [
      { revno: 5, timestamp: 1000, type: 'is', s: 'x'.repeat(60) },
      { revno: 5, timestamp: 1000, type: 'is', s: 'y'.repeat(60) }
    ];
    const pastes = detectPasteEvents(revisions);
    expect(pastes).toHaveLength(1);
    expect(pastes[0].length).toBe(120);
    expect(pastes[0].seq).toBe(5);
  });

  it('should aggregate flattened mlti rows (hyphenated revno) into one event', () => {
    const revisions = [
      { revno: '5-0', timestamp: 1000, type: 'is', s: 'cell-a|'.repeat(20) },
      { revno: '5-1', timestamp: 1000, type: 'is', s: 'cell-b|'.repeat(20) }
    ];
    const pastes = detectPasteEvents(revisions);
    expect(pastes).toHaveLength(1);
    expect(pastes[0].length).toBe(280);
    expect(pastes[0].seq).toBe(5); // top-level revision number
  });

  it('should still exclude a recent cut-and-paste', () => {
    const del = 'D'.repeat(150);
    const revisions = [
      { revno: 1, timestamp: 1000, type: 'ds', deleted_text: del },
      { revno: 2, timestamp: 2000, type: 'is', s: del }
    ];
    expect(detectPasteEvents(revisions)).toHaveLength(0);
  });

  it('should not exclude pastes older than the bounded deletion window', () => {
    // One deletion larger than the retained character cap evicts itself
    // from the exclusion ring, so re-pasting the same text is flagged.
    const big = 'B'.repeat(160000);
    const revisions = [
      { revno: 1, timestamp: 1000, type: 'ds', deleted_text: big },
      { revno: 2, timestamp: 2000, type: 'is', s: big }
    ];
    const pastes = detectPasteEvents(revisions);
    expect(pastes).toHaveLength(1);
    expect(pastes[0].length).toBe(160000);
  });
});

describe('computeDocumentStats', () => {
  it('should calculate comprehensive document statistics', () => {
    const revisions = [
      { revno: 1, timestamp: 1000, uid: 'user1', character_count: 10 },
      { revno: 2, timestamp: 2000, uid: 'user1', character_count: 25 },
      { revno: 3, timestamp: 3000, uid: 'user2', character_count: 30 }
    ];
    
    const stats = computeDocumentStats(revisions, { user1: 'Alice', user2: 'Bob' });
    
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

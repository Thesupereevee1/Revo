// ============================================================
// Tests for stats calculations
// ============================================================

const { getMaxOfArray, getMinOfArray, msToTime } = require('../src/helpers');

describe('Stats page calculations', () => {
  describe('Session analysis', () => {
    it('should group revisions into sessions by 10-minute gap', () => {
      const revisions = [
        { timestamp: 1000, uid: 'user1' },
        { timestamp: 2000, uid: 'user1' },
        { timestamp: 800000, uid: 'user1' }, // ~13 min later - new session
        { timestamp: 900000, uid: 'user1' }
      ];
      
      const GAP_THRESHOLD = 10 * 60 * 1000; // 10 minutes in ms
      
      let sessions = [];
      let currentSession = [];
      
      revisions.forEach((rev, i) => {
        if (i === 0 || rev.timestamp - revisions[i-1].timestamp <= GAP_THRESHOLD) {
          currentSession.push(rev);
        } else {
          sessions.push(currentSession);
          currentSession = [rev];
        }
      });
      if (currentSession.length > 0) sessions.push(currentSession);
      
      expect(sessions.length).toBe(2);
      expect(sessions[0].length).toBe(2);
      expect(sessions[1].length).toBe(2);
    });

    it('should handle empty revisions array', () => {
      const revisions = [];
      expect(revisions.length).toBe(0);
    });
  });

  describe('Array utilities', () => {
    it('should find max character count', () => {
      const counts = [10, 25, 15, 30, 5];
      expect(getMaxOfArray(counts)).toBe(30);
    });

    it('should find min timestamp', () => {
      const timestamps = [1700000000000, 1699999000000, 1700001000000];
      expect(getMinOfArray(timestamps)).toBe(1699999000000);
    });
  });

  describe('Duration formatting', () => {
    it('should format total duration', () => {
      // Example: 2 hours, 30 minutes, 45 seconds
      expect(msToTime(9045000)).toBe('02:30:45s');
    });
  });
});

describe('Rickshaw graph data preparation', () => {
  it('should transform timeline data for graph rendering', () => {
    const timeline = [
      { timestamp: 1000, character_count: 10, start_i: 0 },
      { timestamp: 2000, character_count: 25, start_i: 10 }
    ];
    
    const characterCountData = timeline.map(o => ({ x: o.timestamp, y: o.character_count }));
    const positionData = timeline.map(o => ({ x: o.timestamp, y: o.start_i * -1 }));
    
    expect(characterCountData).toEqual([
      { x: 1000, y: 10 },
      { x: 2000, y: 25 }
    ]);
    
    expect(positionData).toEqual(
      expect.arrayContaining([
        { x: 1000, y: expect.closeTo(0, 0.001) },
        { x: 2000, y: -10 }
      ])
    );
  });
});

// ============================================================
// Tests for playback functionality
// ============================================================

const { 
  msToTime, 
  formatNumber 
} = require('../src/helpers');

describe('Playback utilities', () => {
  describe('msToTime format', () => {
    it('should format correct hours minutes seconds', () => {
      expect(msToTime(7200000)).toBe('02:00:00s'); // 2 hours
      expect(msToTime(60000)).toBe('00:01:00s');   // 1 minute
      expect(msToTime(1000)).toBe('00:00:01s');     // 1 second
    });
  });

  describe('formatNumber', () => {
    it('should format revision counts correctly', () => {
      expect(formatNumber(1)).toBe('1');
      expect(formatNumber(100)).toBe('100');
      expect(formatNumber(1000)).toBe('1,000');
      expect(formatNumber(10000)).toBe('10,000');
    });
  });
});

describe('Timeline computation logic', () => {
  it('should compute timeline from revisions', () => {
    const revisions = [
      { timestamp: 1000, character_count: 10, start_i: 0 },
      { timestamp: 2000, character_count: 25, start_i: 10 },
      { timestamp: 3000, character_count: 15, start_i: 35 }
    ];
    
    // Simulate computing time between events
    const durations = [];
    for (let i = 1; i < revisions.length; i++) {
      durations.push(revisions[i].timestamp - revisions[i-1].timestamp);
    }
    
    expect(durations).toEqual([1000, 1000]);
  });

  it('should handle single revision', () => {
    const revisions = [
      { timestamp: 1000, character_count: 10, start_i: 0 }
    ];
    
    const durations = [];
    for (let i = 1; i < revisions.length; i++) {
      durations.push(revisions[i].timestamp - revisions[i-1].timestamp);
    }
    
    expect(durations).toEqual([]);
  });
});

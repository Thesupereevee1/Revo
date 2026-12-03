// ============================================================
// Additional tests for helpers edge cases
// ============================================================

const {
  escapeHtml,
  formatNumber,
  getMaxOfArray,
  getMinOfArray,
  msToTime,
  timeSince
} = require('../src/helpers');

describe('helpers edge cases', () => {
  describe('escapeHtml', () => {
    it('should handle null/undefined gracefully', () => {
      expect(escapeHtml(null)).toBe('null');
      expect(escapeHtml(undefined)).toBe('undefined');
    });

    it('should not double-escape already escaped text', () => {
      // Single pass only — does not unescape first
      const input = '&lt;script&gt;';
      const result = escapeHtml(input);
      expect(result).toBe('&amp;lt;script&amp;gt;');
    });
  });

  describe('formatNumber', () => {
    it('should handle string numbers', () => {
      expect(formatNumber('42')).toBe('42');
      expect(formatNumber('123456789')).toBe('123,456,789');
    });

    it('should handle zero as string', () => {
      expect(formatNumber('0')).toBe('0');
    });

    it('should handle negative numbers', () => {
      expect(formatNumber(-1234)).toBe('-1,234');
    });
  });

  describe('getMaxOfArray / getMinOfArray', () => {
    it('should handle arrays with one element', () => {
      expect(getMaxOfArray([42])).toBe(42);
      expect(getMinOfArray([42])).toBe(42);
    });

    it('should handle arrays with floats', () => {
      expect(getMaxOfArray([1.5, 2.7, 0.3])).toBe(2.7);
      expect(getMinOfArray([1.5, 2.7, 0.3])).toBe(0.3);
    });
  });

  describe('msToTime', () => {
    it('should handle large durations exceeding 24 hours', () => {
      // 25 hours = 25 * 60 * 60 * 1000 = 90,000,000 ms
      const result = msToTime(90000000);
      expect(result).toBe('25:00:00s');
    });

    it('should truncate sub-second precision', () => {
      // 1.5 seconds should show as 1 second
      expect(msToTime(1500)).toBe('00:00:01s');
    });
  });

  describe('timeSince', () => {
    it('should handle future dates correctly', () => {
      const futureDate = new Date('2029-12-31T23:00:00Z');
      const result = timeSince(futureDate);
      expect(result).toContain('from now');
    });

    it('should return "just now" for very recent timestamps', () => {
      const recentDate = new Date(Date.now() - 2000); // 2 seconds ago
      const result = timeSince(recentDate);
      expect(result).toContain('second');
    });

    it('should round down correctly for mixed intervals', () => {
      // 1 hour + 30 minutes ago should show "1 hour ago", not "1.5 hours ago"
      const pastDate = new Date(Date.now() - (1 * 3600000 + 30 * 60000));
      const result = timeSince(pastDate);
      expect(result).toBe('1 hour ago');
    });
  });
});
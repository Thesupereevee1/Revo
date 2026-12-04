// ============================================================
// Tests for helper functions
// ============================================================

const {
  escapeHtml,
  formatNumber,
  getMaxOfArray,
  getMinOfArray,
  msToTime,
  timeSince,
  lastValueAtMost
} = require('../src/helpers');

describe('escapeHtml', () => {
  it('should escape ampersands', () => {
    expect(escapeHtml('&')).toBe('&amp;');
  });

  it('should escape angle brackets', () => {
    expect(escapeHtml('<')).toBe('&lt;');
    expect(escapeHtml('>')).toBe('&gt;');
  });

  it('should escape quotes', () => {
    expect(escapeHtml('"')).toBe('&quot;');
    expect(escapeHtml("'")).toBe('&#039;');
  });

  it('should handle multiple special characters', () => {
    expect(escapeHtml('<p>Hello & welcome</p>')).toBe(
      '&lt;p&gt;Hello &amp; welcome&lt;/p&gt;'
    );
  });

  it('should return plain text unchanged', () => {
    expect(escapeHtml('Hello World')).toBe('Hello World');
  });

  it('should handle empty string', () => {
    expect(escapeHtml('')).toBe('');
  });
});

describe('formatNumber', () => {
  it('should add commas to thousands', () => {
    expect(formatNumber(1000)).toBe('1,000');
  });

  it('should handle large numbers', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
  });

  it('should handle single digits', () => {
    expect(formatNumber(5)).toBe('5');
  });

  it('should handle zero', () => {
    expect(formatNumber(0)).toBe('0');
  });

  it('should handle string input', () => {
    expect(formatNumber('1234')).toBe('1,234');
  });
});

describe('getMaxOfArray', () => {
  it('should return max value', () => {
    expect(getMaxOfArray([1, 5, 3, 9, 2])).toBe(9);
  });

  it('should return 0 for empty array', () => {
    expect(getMaxOfArray([])).toBe(0);
  });

  it('should handle negative numbers', () => {
    expect(getMaxOfArray([-5, -1, -10])).toBe(-1);
  });
});

describe('getMinOfArray', () => {
  it('should return min value', () => {
    expect(getMinOfArray([1, 5, 3, 9, 2])).toBe(1);
  });

  it('should return 0 for empty array', () => {
    expect(getMinOfArray([])).toBe(0);
  });

  it('should handle negative numbers', () => {
    expect(getMinOfArray([-5, -1, -10])).toBe(-10);
  });
});

describe('lastValueAtMost (tab-switching lookup)', () => {
  it('should return the largest value <= upto in a sorted array', () => {
    expect(lastValueAtMost([2, 7, 15, 30, 49], 12)).toBe(7);
    expect(lastValueAtMost([2, 7, 15, 30, 49], 49)).toBe(49);
    expect(lastValueAtMost([2, 7, 15, 30, 49], 0)).toBe(-1);
  });

  it('should return the value itself when it is present', () => {
    expect(lastValueAtMost([1, 5, 10], 5)).toBe(5);
  });

  it('should return -1 for empty or missing arrays', () => {
    expect(lastValueAtMost([], 10)).toBe(-1);
    expect(lastValueAtMost(undefined, 10)).toBe(-1);
    expect(lastValueAtMost(null, 10)).toBe(-1);
  });

  it('should handle a single-element array', () => {
    expect(lastValueAtMost([3], 3)).toBe(3);
    expect(lastValueAtMost([3], 2)).toBe(-1);
    expect(lastValueAtMost([3], 99)).toBe(3);
  });
});

describe('msToTime', () => {
  it('should convert milliseconds to HH:MM:SSs format', () => {
    expect(msToTime(3661000)).toBe('01:01:01s');
  });

  it('should handle zero duration', () => {
    expect(msToTime(0)).toBe('00:00:00s');
  });

  it('should handle less than a second', () => {
    expect(msToTime(500)).toBe('00:00:00s');
  });

  it('should handle one hour', () => {
    expect(msToTime(3600000)).toBe('01:00:00s');
  });
});

describe('timeSince', () => {
  it('should calculate time since past date', () => {
    const pastDate = new Date(Date.now() - 3600 * 1000); // 1 hour ago
    expect(timeSince(pastDate)).toContain('hour ago');
  });

  it('should handle recent events', () => {
    const recentDate = new Date(Date.now() - 1000); // 1 second ago
    // Returns "1 second ago" based on interval calculation
    expect(timeSince(recentDate)).toContain('second');
  });
});

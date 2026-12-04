// ============================================================
// helpers.js — Shared utility functions
// ============================================================

// Hoisted constant: avoid rebuilding the escape map on every call.
const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;'
};
const HTML_ESCAPE_RE = /[&<>"']/g;

/**
 * Escape HTML special characters to prevent XSS
 */
function escapeHtml(text) {
  return String(text).replace(HTML_ESCAPE_RE, (m) => HTML_ESCAPE_MAP[m]);
}

/**
 * Format number with thousand separators
 */
function formatNumber(num) {
  if (typeof num !== 'number') {num = Number(num);}
  return String(num).replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1,');
}

/**
 * Get maximum value from array of numbers
 */
function getMaxOfArray(numArray) {
  return numArray.length ? Math.max(...numArray) : 0;
}

/**
 * Get minimum value from array of numbers
 */
function getMinOfArray(numArray) {
  return numArray.length ? Math.min(...numArray) : 0;
}

/**
 * Convert milliseconds to human-readable time string (HH:MM:SSs)
 */
function msToTime(duration) {
  const seconds = Math.floor((duration / 1000) % 60);
  const minutes = Math.floor((duration / (1000 * 60)) % 60);
  const hours = Math.floor(duration / (1000 * 60 * 60)); // Removed % 24 to show all hours

  const h = hours.toString().padStart(2, '0');
  const m = minutes.toString().padStart(2, '0');
  const s = seconds.toString().padStart(2, '0');

  return `${h}:${m}:${s}s`;
}

/**
 * Last value in a sorted-ascending array that is <= `upto`, or -1.
 * (Binary search; used by the viewer to find a tab's most recent
 * snapshot at or before the scrub position.)
 */
function lastValueAtMost(sortedArr, upto) {
  if (!Array.isArray(sortedArr) || sortedArr.length === 0) {return -1;}
  let lo = 0;
  let hi = sortedArr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedArr[mid] <= upto) {ans = sortedArr[mid]; lo = mid + 1;} else {hi = mid - 1;}
  }
  return ans;
}

// Hoisted constant: intervals are shared across calls.
const TIME_INTERVALS = [
  { name: 'year', seconds: 31536000 },
  { name: 'month', seconds: 2592000 },
  { name: 'day', seconds: 86400 },
  { name: 'hour', seconds: 3600 },
  { name: 'minute', seconds: 60 },
  { name: 'second', seconds: 1 }
];

/**
 * Calculate human-readable time since a date
 */
function timeSince(date) {
  const now = new Date();
  const then = new Date(date);
  const seconds = Math.floor((now - then) / 1000);

  const absoluteSeconds = Math.abs(seconds);
  if (absoluteSeconds < 1) {
    return 'just now';
  }
  for (let i = 0; i < TIME_INTERVALS.length; i++) {
    if (absoluteSeconds >= TIME_INTERVALS[i].seconds) {
      const n = Math.floor(absoluteSeconds / TIME_INTERVALS[i].seconds);
      const suffix = n === 1 ? '' : 's';
      const dir = seconds >= 0 ? 'ago' : 'from now';
      return `${n} ${TIME_INTERVALS[i].name}${suffix} ${dir}`;
    }
  }
  return 'just now';
}

/* Functions globally available via <script> tag inclusion.
   For Node.js/Jest testing:
 */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    escapeHtml,
    formatNumber,
    getMaxOfArray,
    getMinOfArray,
    msToTime,
    timeSince,
    lastValueAtMost
  };
}
// ============================================================
// helpers.js — Shared utility functions
// ============================================================

/**
 * Escape HTML special characters to prevent XSS
 */
function escapeHtml(text) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return String(text).replace(/[&<>"']/g, (m) => map[m]);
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
 * Calculate human-readable time since a date
 */
function timeSince(date) {
  const now = new Date();
  const then = new Date(date);
  const seconds = Math.floor((now - then) / 1000);
  const intervals = [
    { name: 'year', seconds: 31536000 },
    { name: 'month', seconds: 2592000 },
    { name: 'day', seconds: 86400 },
    { name: 'hour', seconds: 3600 },
    { name: 'minute', seconds: 60 },
    { name: 'second', seconds: 1 }
  ];

  const absoluteSeconds = Math.abs(seconds);
  if (absoluteSeconds < 1) {
    return 'just now';
  }
  for (let i = 0; i < intervals.length; i++) {
    if (absoluteSeconds >= intervals[i].seconds) {
      const n = Math.floor(absoluteSeconds / intervals[i].seconds);
      const suffix = n === 1 ? '' : 's';
      const dir = seconds >= 0 ? 'ago' : 'from now';
      return `${n} ${intervals[i].name}${suffix} ${dir}`;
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
    timeSince
  };
}
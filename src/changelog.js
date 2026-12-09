// ============================================================
// changelog.js — Normalize Google Docs `revisions/load` payloads.
//
// The working original (0.01) consumes Google Docs' real wire
// format: the response may carry an anti-XSSI `)]}'` prefix and
// trailing newlines, the JSON lives on the last non-empty line,
// and the change list is `payload.changelog` — an array of
// `[op, timestamp, uid, revno]` tuples where `op.ty` is the type
// (`is`, `ds`, `iss`, `dss`, `msfd`, `mlti`, `nm`, `rplc`, ...)
// and insertions carry `ibi`/`s`.
//
// The modernized pipeline also accepts a simpler synthetic shape:
// `payload.changes` — an array of objects with `type`, `revno`,
// `timestamp`, `uid`, and insertion data in `i.bi`/`i.s`.
// Both are normalized to one revision shape here.
// ============================================================

// Wrapped in an IIFE so this file can be loaded as a classic
// browser content script (shared scope) as well as a CommonJS module.
(function () {

const ANTI_XSSI_RE = /^\)\]\}'\s*/;

/** Strip Google Docs anti-XSSI prefix and surrounding whitespace. */
function stripJsonPrefix(s) {
  return String(s === null || s === undefined ? '' : s).replace(ANTI_XSSI_RE, '');
}

/**
 * Parse a raw `revisions/load` response body into a payload object.
 * Robust to the `)]}'` prefix and to JSON on the last non-empty line.
 */
function parseChangelogPayload(raw) {
  const text = stripJsonPrefix(raw).trim();
  if (!text) {return {};}

  try {
    return JSON.parse(text);
  } catch (e) {
    // Fall back to the last non-empty line (original split("\n").pop()).
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(stripJsonPrefix(lines[i]));
      } catch (e2) { /* keep scanning upward */ }
    }
    throw e;
  }
}

/**
 * Extract the raw change list from a parsed payload.
 * Supports `changelog` (original Google Docs) and `changes` (synthetic).
 */
function extractChanges(parsedData) {
  if (!parsedData || typeof parsedData !== 'object') {return [];}
  const list = parsedData.changes !== undefined ? parsedData.changes : parsedData.changelog;
  return Array.isArray(list) ? list : [];
}

/**
 * Normalize one change entry. Accepts:
 *  - `[op, timestamp, uid, revno]` tuples (original Google Docs)
 *  - plain objects
 *  - `ty` (original) or `type` (synthetic)
 *  - insertion fields `ibi`/`s` or `i.bi`/`i.s`
 */
function normalizeEntry(raw) {
  let op;
  let timestamp;
  let uid;
  let revno;

  if (Array.isArray(raw)) {
    op = raw[0] && typeof raw[0] === 'object' ? raw[0] : {};
    timestamp = raw[1];
    uid = raw[2];
    revno = raw[3];
  } else {
    op = raw && typeof raw === 'object' ? raw : {};
  }

  const merged = { ...op };

  if (timestamp === undefined) {timestamp = merged.timestamp;}
  if (uid === undefined) {uid = merged.uid;}
  if (revno === undefined) {revno = merged.revno;}

  merged.timestamp = timestamp !== undefined ? timestamp : merged.timestamp;
  merged.uid = uid !== undefined ? uid : merged.uid;
  merged.revno = revno !== undefined ? revno : merged.revno;
  merged.type = merged.type !== undefined ? merged.type : merged.ty;

  // Insertion data: `i: { bi, s }` (Google Docs) or flat `ibi`/`s`.
  const ins = merged.i && typeof merged.i === 'object' ? merged.i : {};
  if (merged.s === undefined && ins.s !== undefined) {merged.s = ins.s;}
  if (merged.ibi === undefined && ins.bi !== undefined) {merged.ibi = ins.bi;}
  if (merged.bi === undefined && ins.bi !== undefined) {merged.bi = ins.bi;}

  return merged;
}

/** Normalize the full change list. */
function normalizeChanges(list) {
  return (Array.isArray(list) ? list : []).map(normalizeEntry);
}

/** userMap -> { id: name } (original author-map shape). */
function extractAuthorMap(parsedData) {
  const authorMap = {};
  if (parsedData && parsedData.userMap && typeof parsedData.userMap === 'object') {
    Object.entries(parsedData.userMap).forEach(([id, user]) => {
      authorMap[id] = user && user.name !== undefined ? user.name : user;
    });
  }
  return authorMap;
}

const api = {
  stripJsonPrefix,
  parseChangelogPayload,
  extractChanges,
  normalizeEntry,
  normalizeChanges,
  extractAuthorMap
};

if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
if (typeof globalThis !== 'undefined') { globalThis.RevoChangelog = api; }

}());

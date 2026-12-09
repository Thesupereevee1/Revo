// ============================================================
// Computation module — timeline and session calculations
// CommonJS format for Node.js test compatibility
// ============================================================

/**
 * Session gap threshold in milliseconds (10 minutes)
 */
const SESSION_GAP_MS = 10 * 60 * 1000;

/**
 * Compute timeline data from revisions for graph rendering
 */
function computeTimeline(revisions) {
  if (!revisions || revisions.length === 0) {return [];}
  const CONTENT = ['is', 'ds', 'iss', 'dss', 'msfd'];
  const docId = revisions[0] ? revisions[0].docId : null;
  let out = [];
  let prev = null;
  for (const rev of revisions) {
    if (rev.type && !CONTENT.includes(rev.type)) {continue;}
    const c = { timestamp: rev.timestamp, character_count: (rev.document_length !== undefined ? rev.document_length : (rev.character_count || 0)), start_i: rev.start_i || 0, uid: rev.uid };
    if (prev && prev.timestamp === c.timestamp && prev.character_count === c.character_count && prev.start_i === c.start_i) {continue;}
    out.push(c); prev = c;
  }
  if (out.length > 2500) {
    const step = Math.ceil(out.length / 2500);
    const sampled = [];
    for (let i = 0; i < out.length; i += step) {sampled.push(out[i]);}
    out = sampled;
  }
  return out.map((c, i) => ({ id: i + 1, docId, timestamp: c.timestamp, character_count: c.character_count, start_i: c.start_i, uid: c.uid }));
}

/**
 * Compute writing sessions from revisions
 * Groups revisions into sessions based on time gaps
 */
function computeSessions(revisions, authorMap = {}) {
  // Original computeWritingSessions filters to content ops; nm/ac/ucp
  // metadata rows must not create or extend writing sessions.
  const CONTENT = ['is', 'ds', 'iss', 'dss', 'msfd'];
  revisions = (revisions || []).filter(r => !r.type || CONTENT.includes(r.type));
  if (!revisions || revisions.length === 0) {return [];}
  // Original computeWritingSessions: per-author sessions, 10-minute gap.
  const sessions = [];
  const open = {}; // uid -> current session
  const revStr = (r) => String(r.revno !== undefined ? r.revno : '');

  for (const revision of revisions) {
    const uid = revision.uid;
    const ts = revision.timestamp;
    let cur = open[uid];
    if (!cur || (ts - cur.end_timestamp > SESSION_GAP_MS)) {
      if (cur) { sessions.push(cur); }
      cur = { uid, start_timestamp: ts, end_timestamp: ts,
        start_revision: revStr(revision), end_revision: revStr(revision),
        revisions_count: 1, duration: 0 };
      open[uid] = cur;
    } else {
      cur.end_timestamp = ts;
      cur.end_revision = revStr(revision);
      cur.revisions_count++;
    }
  }
  Object.keys(open).forEach(uid => sessions.push(open[uid]));

  sessions.sort((a, b) => a.start_timestamp - b.start_timestamp);
  sessions.forEach((session, i) => {
    session.seq = i;
    session.duration = session.end_timestamp - session.start_timestamp;
    session.user = authorMap[session.uid] || session.uid;
  });
  return sessions;
}

/**
 * Detect potential paste events from revision patterns.
 *
 * Large insertions without corresponding edits may indicate pasting.
 *
 * Improvements over the original 0.01 detection (which flagged a single
 * `is`/`iss` op with s.length > 100 and tracked cut-paste text across the
 * whole document history):
 *  - One event per *revision*: ops sharing a top-level revno (split
 *    inserts, flattened mlti table-cell rows "5-0"/"5-1" of revision 5)
 *    are aggregated, so a paste stored as several small chunks still
 *    produces a single marker.
 *  - `seq` is the revision's position (top-level revno, or array index
 *    when absent) — the playback slider positions paste markers by `seq`,
 *    so markers used to cluster at the left when `seq` was a paste
 *    counter.
 *  - The cut-paste exclusion is bounded to the most recent deletions
 *    (ring buffer), so an old deletion sharing a snippet with a new paste
 *    no longer suppresses it.
 *  - Fallback for text-less rows: character_count delta > 500 (0.01
 *    back-compat with rendered-only rows).
 */
const PASTE_MIN_LENGTH = 100; // original 0.01 threshold
const PASTE_FALLBACK_DELTA = 500;
const CUT_WINDOW = 300; // recent deletions kept for cut-paste exclusion
const CUT_CHAR_CAP = 150000; // total deleted chars retained

/** Extract inserted text from a revision op (`s` flat or `i.s` nested). */
function insertedTextOf(op) {
  if (typeof op.s === 'string') {return op.s;}
  if (op.i && typeof op.i.s === 'string') {return op.i.s;}
  return null;
}

/** 0-based insert index from `ibi`/`bi`/`i.bi` (1-based on the wire). */
function insertIndexOf(op) {
  const ibi = op.ibi !== undefined ? op.ibi
    : (op.bi !== undefined ? op.bi
      : (op.i && op.i.bi !== undefined ? op.i.bi : 1));
  return Math.max(0, (ibi || 1) - 1);
}

function detectPasteEvents(revisions) {
  if (!revisions || revisions.length === 0) {return [];}
  const pastes = [];
  const cutPasted = []; // recent deleted texts (ring buffer)
  let cutChars = 0;

  const rememberDeletion = (text) => {
    if (!text || text.length <= PASTE_MIN_LENGTH) {return;}
    cutPasted.push(text);
    cutChars += text.length;
    while ((cutPasted.length > CUT_WINDOW || cutChars > CUT_CHAR_CAP) && cutPasted.length > 0) {
      cutChars -= cutPasted.shift().length;
    }
  };

  const isExcluded = (text) => cutPasted.some(cut => cut.indexOf(text) !== -1 || text.indexOf(cut) !== -1);

  let i = 0;
  while (i < revisions.length) {
    const curr = revisions[i];
    const revKey = curr.revno !== undefined && curr.revno !== null ? String(curr.revno) : null;
    // Rows of one revision: mlti children share a top-level revno
    // ("5-0", "5-1" are the flattened cells of revision 5).
    const topKey = revKey !== null ? revKey.split('-')[0] : null;
    // Cut-paste exclusion: track deleted text from this revision.
    const delType = curr.type || curr.ty;
    rememberDeletion(delType === 'ds' || delType === 'dss'
      ? (typeof curr.deleted_text === 'string' ? curr.deleted_text : '')
      : '');

    // Aggregate inserted text across all rows of this revision (split
    // inserts / table cells sharing a revno).
    let inserted = '';
    let sawInsert = false;
    let rowI = i;
    {
      let row = curr;
      for (;;) {
        const t = row.type || row.ty;
        if (t === 'is' || t === 'iss') {
          const txt = insertedTextOf(row);
          if (txt !== null) {
            inserted += txt;
            sawInsert = true;
          }
        }
        if (rowI + 1 >= revisions.length) {break;}
        const nextKey = revisions[rowI + 1].revno !== undefined && revisions[rowI + 1].revno !== null
          ? String(revisions[rowI + 1].revno) : null;
        if (topKey !== null && nextKey !== null && nextKey.split('-')[0] === topKey) {rowI++; row = revisions[rowI];} else {break;}
      }
    }
    const prev = rowI > 0 ? revisions[rowI - 1] : null;
    // Marker position: the revision's top-level revno (dense position in
    // the playback revision array), falling back to the array index.
    const seqNum = topKey !== null ? parseInt(topKey, 10) : NaN;
    const seq = Number.isFinite(seqNum) ? seqNum : i;

    if (sawInsert && inserted.length > PASTE_MIN_LENGTH && !isExcluded(inserted)) {
      pastes.push({
        seq,
        revno: curr.revno,
        docId: curr.docId,
        timestamp: curr.timestamp,
        length: inserted.length,
        insertIndex: insertIndexOf(curr),
        text: inserted,
        suggested: delType === 'iss',
        uid: curr.uid
      });
    } else if (!sawInsert && prev && delType === 'is') {
      // fallback for rendered-only revisions without inserted text
      const charDelta = (curr.character_count || 0) - (prev.character_count || 0);
      if (charDelta > PASTE_FALLBACK_DELTA) {
        pastes.push({
          seq,
          revno: curr.revno,
          docId: curr.docId,
          timestamp: curr.timestamp,
          length: charDelta,
          insertIndex: insertIndexOf(curr),
          uid: curr.uid
        });
      }
    }

    i = rowI + 1;
  }
  return pastes;
}

/**
 * Compute statistics for a document
 */
function computeDocumentStats(revisions, authorMap) {
  if (!revisions || revisions.length === 0) {
    return {
      totalRevisions: 0,
      totalDuration: 0,
      sessionCount: 0,
      authors: [],
      firstRevision: null,
      lastRevision: null
    };
  }
  
  const sorted = [...revisions].sort((a, b) => a.timestamp - b.timestamp);
  const sessions = computeSessions(sorted, authorMap);
  const uniqueAuthors = [...new Set(revisions.map(r => r.uid))];
  
  return {
    totalRevisions: revisions.length,
    totalDuration: sessions.reduce((sum, s) => sum + s.duration, 0),
    sessionCount: sessions.length,
    authors: uniqueAuthors.map(uid => ({
      id: uid,
      name: authorMap[uid] || uid
    })),
    firstRevision: sorted[0],
    lastRevision: sorted[sorted.length - 1]
  };
}

/**
 * Get time between revisions
 */
function getRevisionIntervals(revisions) {
  if (!revisions || revisions.length < 2) {return [];}
  
  const intervals = [];
  for (let i = 1; i < revisions.length; i++) {
    intervals.push(revisions[i].timestamp - revisions[i - 1].timestamp);
  }
  
  return intervals;
}

/**
 * Get average interval between revisions
 * Single pass: avoids allocating an intervals array.
 */
function getAverageInterval(revisions) {
  if (!revisions || revisions.length < 2) {return 0;}
  
  let sum = 0;
  const count = revisions.length - 1;
  for (let i = 1; i < revisions.length; i++) {
    sum += revisions[i].timestamp - revisions[i - 1].timestamp;
  }
  return sum / count;
}

function precomputeStats(revisions, authorMap) {
  authorMap = authorMap || {};
  const list = revisions || [];
  const timeline = computeTimeline(list);
  const sessions = computeSessions(list, authorMap);
  const tabNames = {};
  list.forEach((op) => {
    if ((op.type === 'ac' || op.ty === 'ac') && op.d && op.d[0] && op.d[1] && op.d[1][1]) { tabNames[op.d[0]] = op.d[1][1]; }
    if ((op.type === 'ucp' || op.ty === 'ucp') && op.d && op.d[0] && op.d[1] && op.d[1][1] && op.d[1][1][1]) { tabNames[op.d[0]] = op.d[1][1][1]; }
  });
  return { timeline, sessions, tabNames };
}

/**
 * Per-author contribution aggregation for the stats page.
 *
 * Unions authors from revisions, sessions and paste events (paste-only
 * authors must not be omitted), and for each author returns:
 *
 *   { uid, name, revisions, pastes, activeTime, timeShare,
 *     firstActive, lastActive }
 *
 * - `name` = `authorMap[uid] || uid` (raw-uid fallback).
 * - `activeTime` is overlap-safe: session intervals `[start,end]` are
 *   merged before summing (the session `duration` field is deliberately
 *   ignored — it cannot be merged safely when sessions overlap or are
 *   duplicated by re-ingestion).
 * - `firstActive`/`lastActive` = min/max over the author's finite revision
 *   timestamps, valid session bounds, and paste timestamps; `null` if none.
 * - `timeShare` = activeTime / total active time, or 0 when the total is 0.
 * - Rows are ordered by `activeTime` desc, then `uid` asc — a stable order
 *   the stats page uses as the index into its color palette.
 */
function computeAuthorStats(revisions, sessions, pastes, authorMap) {
  revisions = revisions || [];
  sessions = sessions || [];
  pastes = pastes || [];
  authorMap = authorMap || {};

  const finite = (v) => typeof v === 'number' && Number.isFinite(v);

  const uids = [...new Set(
    [...revisions, ...sessions, ...pastes]
      .map((row) => row && row.uid)
      .filter((u) => u !== undefined && u !== null && u !== '')
  )];

  const rows = uids.map((uid) => {
    const revisionRows = revisions.filter((r) => r && r.uid === uid);
    const pasteRows = pastes.filter((p) => p && p.uid === uid);
    const sessionRows = sessions.filter((s) => s && s.uid === uid);

    // Overlap-safe active time: merge [start,end] intervals.
    const intervals = sessionRows
      .filter((s) => finite(s.start_timestamp) && finite(s.end_timestamp) && s.end_timestamp >= s.start_timestamp)
      .map((s) => [s.start_timestamp, s.end_timestamp])
      .sort((a, b) => a[0] - b[0]);
    let activeTime = 0;
    let cur = null;
    for (const [start, end] of intervals) {
      if (cur && start <= cur[1]) {
        cur[1] = Math.max(cur[1], end);
      } else {
        if (cur) {activeTime += cur[1] - cur[0];}
        cur = [start, end];
      }
    }
    if (cur) {activeTime += cur[1] - cur[0];}

    // Bounds include every finite value, even from rows too broken to merge.
    const bounds = []
      .concat(revisionRows.map((r) => r.timestamp))
      .concat(pasteRows.map((p) => p.timestamp))
      .concat(sessionRows.map((s) => s.start_timestamp))
      .concat(sessionRows.map((s) => s.end_timestamp))
      .filter(finite);

    return {
      uid,
      name: authorMap[uid] || uid,
      revisions: revisionRows.length,
      pastes: pasteRows.length,
      activeTime,
      firstActive: bounds.length > 0 ? Math.min.apply(null, bounds) : null,
      lastActive: bounds.length > 0 ? Math.max.apply(null, bounds) : null
    };
  });

  const totalActiveTime = rows.reduce((sum, r) => sum + r.activeTime, 0);
  rows.forEach((r) => {
    r.timeShare = totalActiveTime > 0 ? r.activeTime / totalActiveTime : 0;
  });

  rows.sort((a, b) => (b.activeTime - a.activeTime) || String(a.uid).localeCompare(String(b.uid)));
  return rows;
}

// Export functions (CommonJS)
module.exports = {
  precomputeStats,
  computeTimeline,
  computeSessions,
  detectPasteEvents,
  computeDocumentStats,
  getRevisionIntervals,
  getAverageInterval,
  computeAuthorStats
};

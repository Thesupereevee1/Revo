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
 * Detect potential paste events from revision patterns
 * Large insertions without corresponding edits may indicate pasting
 */
function detectPasteEvents(revisions) {
  // Original paste detection. PRIMARY (original 0.01): insertion text
  // s.length > 100 for 'is'/'iss', no cut-paste exclusion, plus
  // insertIndex/text. FALLBACK for revisions without inserted text:
  // character_count delta > 500 + 'is' (back-compat with rendered-only rows).
  if (!revisions || revisions.length < 2) {return [];}
  const pastes = [];
  let seq = 0;
  const cutPasted = []; // original 'u' cut-paste exclusion tracking

  for (let i = 0; i < revisions.length; i++) {
    const curr = revisions[i];
    const prev = revisions[i - 1];
    const type = curr.type || curr.ty;

    // track cut/deleted text for original cut-paste exclusion
    if (type === 'ds' || type === 'dss') {
      const del = typeof curr.deleted_text === 'string' ? curr.deleted_text : '';
      if (del.length > 100) { cutPasted.push(del); }
    }

    const inserted = typeof curr.s === 'string' ? curr.s
      : (curr.i && typeof curr.i.s === 'string' ? curr.i.s : null);
    const ibi = curr.ibi !== undefined ? curr.ibi
      : (curr.bi !== undefined ? curr.bi
        : (curr.i && curr.i.bi !== undefined ? curr.i.bi : 1));

    const hasText = inserted !== null;
    const insertedLen = hasText ? inserted.length : null;

    // original: type==='is' || type==='iss', s.length > 100
    if ((type === 'is' || type === 'iss') && hasText && insertedLen > 100) {
      let excluded = false;
      for (const cut of cutPasted) {
        if (cut.indexOf(inserted) !== -1 || inserted.indexOf(cut) !== -1) { excluded = true; break; }
      }
      if (!excluded) {
        pastes.push({
          seq: seq,
          revno: curr.revno,
          docId: curr.docId,
          timestamp: curr.timestamp,
          length: insertedLen,
          insertIndex: Math.max(0, (ibi || 1) - 1),
          text: inserted,
          suggested: type === 'iss',
          uid: curr.uid
        });
      }
      seq++;
    } else if (!hasText && prev && type === 'is') {
      // fallback for rendered-only revisions without inserted text
      const charDelta = (curr.character_count || 0) - (prev.character_count || 0);
      if (charDelta > 500) {
        pastes.push({
          seq: curr.revno !== undefined ? curr.revno : seq,
          revno: curr.revno,
          docId: curr.docId,
          timestamp: curr.timestamp,
          length: charDelta,
          insertIndex: Math.max(0, (ibi || 1) - 1),
          uid: curr.uid
        });
        seq++;
      }
    }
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

// Export functions (CommonJS)
module.exports = {
  precomputeStats,
  computeTimeline,
  computeSessions,
  detectPasteEvents,
  computeDocumentStats,
  getRevisionIntervals,
  getAverageInterval
};

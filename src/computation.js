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
  
  return revisions.map((rev, index) => ({
    id: index + 1,
    docId: rev.docId,
    timestamp: rev.timestamp,
    character_count: rev.character_count || 0,
    start_i: rev.start_i || 0,
    uid: rev.uid
  }));
}

/**
 * Compute writing sessions from revisions
 * Groups revisions into sessions based on time gaps
 */
function computeSessions(revisions, authorMap = {}) {
  if (!revisions || revisions.length === 0) {return [];}
  
  const sessions = [];
  let currentSession = null;
  
  for (const revision of revisions) {
    const revisionTime = revision.timestamp;
    
    if (!currentSession || 
        (revisionTime - currentSession.lastTimestamp > SESSION_GAP_MS)) {
      // Start new session
      currentSession = {
        start_timestamp: revisionTime,
        end_timestamp: revisionTime,
        lastTimestamp: revisionTime,
        uid: revision.uid,
        revisions_count: 1,
        duration: 0
      };
      sessions.push(currentSession);
    } else {
      // Continue existing session
      currentSession.end_timestamp = revisionTime;
      currentSession.revisions_count++;
    }
    
    currentSession.lastTimestamp = revisionTime;
  }
  
  // Calculate durations
  for (const session of sessions) {
    session.duration = session.end_timestamp - session.start_timestamp;
    session.user = authorMap[session.uid] || session.uid;
  }
  
  return sessions;
}

/**
 * Detect potential paste events from revision patterns
 * Large insertions without corresponding edits may indicate pasting
 */
function detectPasteEvents(revisions) {
  if (!revisions || revisions.length < 2) {return [];}
  
  const pastes = [];
  
  for (let i = 1; i < revisions.length; i++) {
    const prev = revisions[i - 1];
    const curr = revisions[i];
    
    // Look for large character insertions
    const charDelta = (curr.character_count || 0) - (prev.character_count || 0);
    
    // Heuristic: insertion > 500 chars with no intervening edit might be paste
    if (charDelta > 500 && curr.type === 'is') {
      pastes.push({
        seq: curr.revno,
        docId: curr.docId,
        timestamp: curr.timestamp,
        length: charDelta,
        uid: curr.uid
      });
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

// Export functions (CommonJS)
module.exports = {
  computeTimeline,
  computeSessions,
  detectPasteEvents,
  computeDocumentStats,
  getRevisionIntervals,
  getAverageInterval
};

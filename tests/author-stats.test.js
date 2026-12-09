// ============================================================
// Tests for computeAuthorStats — per-author contribution
// aggregation (revisions ∪ sessions ∪ paste events).
// Plan: docs/superpowers/plans/2026-12-08-author-contributions.md (Task 1)
// ============================================================

const { computeAuthorStats } = require('../src/computation');

function revs(uid, timestamps) {
  return (timestamps || []).map((timestamp) => ({ uid, timestamp }));
}

function session(uid, start, end, extra) {
  const s = { uid, start_timestamp: start, end_timestamp: end };
  return Object.assign(s, extra || {});
}

function paste(uid, timestamp) {
  return { uid, timestamp };
}

describe('computeAuthorStats', () => {
  it('resolves names through authorMap and falls back to the raw uid', () => {
    const out = computeAuthorStats(
      [...revs('u1', [100]), ...revs('u2', [100]), ...revs('u3', [100])],
      [], [], { u1: 'Alice', u2: 'Bob' });
    const byUid = {};
    out.forEach((a) => { byUid[a.uid] = a; });
    expect(byUid.u1.name).toBe('Alice');
    expect(byUid.u2.name).toBe('Bob');
    expect(byUid.u3.name).toBe('u3'); // no key in authorMap -> raw uid
  });

  it('includes an author who only appears in paste events', () => {
    const out = computeAuthorStats(
      revs('u1', [100]), [session('u2', 0, 500)], [paste('u3', 300)], {});
    const byUid = {};
    out.forEach((a) => { byUid[a.uid] = a; });
    expect(Object.keys(byUid).sort()).toEqual(['u1', 'u2', 'u3']);
    expect(byUid.u3.revisions).toBe(0);
    expect(byUid.u3.pastes).toBe(1);
    expect(byUid.u3.activeTime).toBe(0);
    expect(byUid.u3.firstActive).toBe(300);
    expect(byUid.u3.lastActive).toBe(300);
  });

  it('merges overlapping session intervals (no double-counted active time)', () => {
    const out = computeAuthorStats(
      [],
      [session('u1', 0, 1000), session('u1', 500, 1500)],
      [], {});
    expect(out[0].activeTime).toBe(1500); // merged [0,1500], not 1000+1000
  });

  it('drops invalid session rows from active time', () => {
    const out = computeAuthorStats(
      [],
      [
        session('u1', 0, undefined),      // missing end
        session('u1', 2000, 1000),        // end < start
        session('u1', NaN, 5000),         // non-finite start
        session('u1', 3000, 3500)         // valid
      ],
      [], {});
    expect(out[0].activeTime).toBe(500);
  });

  it('treats zero-duration sessions as contributing 0', () => {
    const out = computeAuthorStats([], [session('u1', 1000, 1000)], [], {});
    expect(out[0].activeTime).toBe(0);
  });

  it('computes timeShare from total active time', () => {
    const out = computeAuthorStats(
      [],
      [session('u1', 0, 2000), session('u2', 0, 6000)],
      [], {});
    const byUid = {};
    out.forEach((a) => { byUid[a.uid] = a; });
    expect(byUid.u1.timeShare).toBe(0.25);
    expect(byUid.u2.timeShare).toBe(0.75);
  });

  it('returns 0 (never NaN/Infinity) shares when total active time is 0', () => {
    const out = computeAuthorStats(revs('u1', [100]), [], [paste('u2', 200)], {});
    out.forEach((a) => {
      expect(a.activeTime).toBe(0);
      expect(a.timeShare).toBe(0);
      expect(Number.isNaN(a.timeShare)).toBe(false);
    });
  });

  it('orders by activeTime descending, then uid ascending (deterministic)', () => {
    const out = computeAuthorStats(
      [...revs('a', [10]), ...revs('b', [20]), ...revs('c', [30])],
      [session('a', 0, 5000), session('b', 0, 1000), session('b', 2000, 4000), session('c', 0, 1000)],
      [], {});
    // a: 5000; b: merged [0,1000]+[2000,4000] = 3000; c: 1000
    expect(out.map((a) => a.uid)).toEqual(['a', 'b', 'c']);
    const tie = computeAuthorStats(
      [], [session('z', 0, 1000), session('m', 0, 1000)], [], {});
    expect(tie.map((a) => a.uid)).toEqual(['m', 'z']); // tie -> uid asc
  });

  it('returns [] when all inputs are empty or missing', () => {
    expect(computeAuthorStats([], [], [], {})).toEqual([]);
    expect(computeAuthorStats(null, undefined, null, null)).toEqual([]);
  });

  it('a session with only a valid start_timestamp still bounds first/lastActive', () => {
    const out = computeAuthorStats(
      [...revs('u1', [5000])],
      [session('u1', 100, undefined), session('u1', 200, 800)],
      [], {});
    expect(out[0].activeTime).toBe(600);        // only [200,800] counts
    expect(out[0].firstActive).toBe(100);       // partial row's valid bound counts
    expect(out[0].lastActive).toBe(5000);       // revision timestamp is max
  });

  it('uses revision/paste timestamps for firstActive/lastActive', () => {
    const out = computeAuthorStats(
      revs('u1', [500, 400]), [], [paste('u1', 600)], {});
    expect(out[0].firstActive).toBe(400);
    expect(out[0].lastActive).toBe(600);
  });
});

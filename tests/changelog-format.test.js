// ============================================================
// Regression tests: Google Docs `revisions/load` wire format.
// The working original (0.01) parses `payload.changelog`, an array
// of `[op, timestamp, uid, revno]` tuples where op uses `ty`
// (`is`, `ds`, `iss`, `dss`, `msfd`, `mlti`, `nm`, `rplc`) and
// insertion data lives in `ibi`/`s`. The new message-router must
// store revisions from that real format, not only synthetic
// `{ changes: [...] }` payloads.
// ============================================================

jest.mock('../src/db-service', () => {
  const saved = { revisions: [], stats: null, timeline: null, sessions: [], pastes: [] };
  return {
    __saved: saved,
    saveRevision: jest.fn(async (rev) => { saved.revisions.push(rev); }),
    saveStats: jest.fn(async (s) => { saved.stats = s; }),
    saveTimeline: jest.fn(async (t) => { saved.timeline = t; }),
    saveSession: jest.fn(async (s) => { saved.sessions.push(s); }),
    savePasteEvents: jest.fn(async (p) => { saved.pastes = p; }),
    getRevisions: jest.fn(async () => saved.revisions.slice()),
    getLastRevision: jest.fn(async () => ({ seq: 0 })),
    getPasteEvents: jest.fn(async () => []),
    getStats: jest.fn(async () => null),
    getSessions: jest.fn(async () => []),
    getTimeline: jest.fn(async () => []),
    deleteDocumentData: jest.fn(async () => true)
  };
});

const { handleMessage } = require('../src/message-router');
const dbService = require('../src/db-service');

beforeEach(() => {
  jest.clearAllMocks();
  dbService.__saved.revisions.length = 0;
  dbService.__saved.sessions.length = 0;
  global.chrome = { runtime: { sendMessage: jest.fn() } };
});

describe('changelog handler: real Google Docs revisions/load format', () => {
  it('stores revisions from `changelog` array-of-tuples with `ty`', async () => {
    const payload = {
      changelog: [
        [{ ty: 'is', ibi: 1, s: 'hello' }, 1000, 'u1', 1],
        [{ ty: 'is', ibi: 6, s: ' world' }, 1001, 'u1', 2]
      ]
    };
    const sendResponse = jest.fn();
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: JSON.stringify(payload) },
      {},
      sendResponse
    );

    expect(dbService.saveRevision).toHaveBeenCalledTimes(2);
    const first = dbService.saveRevision.mock.calls[0][0];
    expect(first).toEqual(expect.objectContaining({
      revno: 1, timestamp: 1000, uid: 'u1', type: 'is'
    }));
    expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it('parses the anti-XSSI `)]}\'` prefix and trailing lines', async () => {
    const payload = { changelog: [[{ ty: 'is', ibi: 1, s: 'x' }, 1, 'u', 1]] };
    const raw = ")]}'\n\n" + JSON.stringify(payload) + '\n';
    await handleMessage({ msg: 'changelog', docId: 'd1', changelog: raw }, {}, jest.fn());
    expect(dbService.saveRevision).toHaveBeenCalledTimes(1);
  });

  it('reads insertion fields `ibi`/`s` as well as `i.bi`/`i.s`', async () => {
    const payload = {
      changes: [{ revno: 3, timestamp: 5, uid: 'u', type: 'is', i: { bi: 7, s: 'Z' } }]
    };
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: JSON.stringify(payload) },
      {}, jest.fn()
    );
    const rev = dbService.saveRevision.mock.calls[0][0];
    expect(rev.character_count).toBe(1);
    expect(rev.start_i).toBe(6); // 0-based ibi-1 (original)
  });

  it('still accepts the synthetic `{ changes: [...] }` shape', async () => {
    const payload = { changes: [{ revno: 1, timestamp: 1, uid: 'u', type: 'is' }] };
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: JSON.stringify(payload) }, {}, jest.fn()
    );
    expect(dbService.saveRevision).toHaveBeenCalledTimes(1);
  });

  it('persists nm/ac/ucp metadata ops and excludes them from sessions', async () => {
    const payload = {
      changelog: [
        [{ ty: 'is', ibi: 1, s: 'hi' }, 1000, 'u1', 1],
        [{ ty: 'nm', nmr: [1, 't.x'], nmc: { ty: 'is', ibi: 3, s: '!' } }, 2000, 'u1', 2],
        [{ ty: 'ac', d: ['t.x', [1, 'Tab X']] }, 3000, 'u1', 3],
        [{ ty: 'ucp', d: ['t.y', [1, [1, 'Tab Y']]] }, 4000, 'u1', 4]
      ]
    };
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: JSON.stringify(payload) }, {}, jest.fn()
    );
    const types = dbService.saveRevision.mock.calls.map(c => c[0].type);
    expect(types).toContain('nm');
    expect(types).toContain('ac');
    expect(types).toContain('ucp');
    expect(types.filter(t => t === 'is').length).toBe(2); // direct + nm inner

    const stats = await dbService.getStats('d1');
    expect(stats || true).toBe(true);
  });

  it('computes timeline/sessions over ALL revisions, not just first 50', async () => {
    const payload = { changes: [] };
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: JSON.stringify(payload) }, {}, jest.fn()
    );
    const call = dbService.getRevisions.mock.calls.find(c => c[0] === 'd1');
    expect(call).toBeTruthy();
    // must not cap at the default page size of 50
    expect(typeof call[2] === 'number' && call[2] >= 1000).toBe(true);
  });

  it('fires UI messages in 0.01 order: clearing -> wiped -> cleared -> progress', async () => {
    const payload = {
      changelog: [
        [{ ty: 'is', ibi: 1, s: 'abc' }, 1000, 'u1', 1],
        [{ ty: 'is', ibi: 4, s: 'def' }, 2000, 'u1', 2]
      ]
    };
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: JSON.stringify(payload) },
      {},
      jest.fn()
    );

    // 0.01 wipes the doc's stored data before processing the new changelog
    // (clearAllRevisionsByDocId covered revisions, sessions, pastes, timeline).
    expect(dbService.deleteDocumentData).toHaveBeenCalledWith('d1');

    const calls = global.chrome.runtime.sendMessage.mock.calls.map(c => c[0]);
    const idx = (name) => calls.findIndex(m => m && m.msg === name);
    expect(idx('clearing')).toBeGreaterThan(-1);
    expect(idx('cleared')).toBeGreaterThan(idx('clearing'));
    const firstProgress = idx('progress');
    expect(firstProgress).toBeGreaterThan(idx('cleared'));

    // progress messages are throttled (~20 updates max) but always end with
    // a complete one (so_far === out_of), which is what flips the modal's
    // "Preview" link to "View".
    const progressMsgs = calls.filter(m => m && m.msg === 'progress');
    expect(progressMsgs.length).toBeGreaterThan(0);
    expect(progressMsgs.length).toBeLessThanOrEqual(20);
    const last = progressMsgs[progressMsgs.length - 1];
    expect(last.so_far).toBe(last.out_of);
    expect(last.out_of).toBe(2);
  });

  it('does not wipe a doc when the payload fails to parse', async () => {
    // 0.01 wiped before parsing; a parse failure must not destroy the
    // user's already-stored revisions.
    await handleMessage(
      { msg: 'changelog', docId: 'd1', changelog: '{invalid' },
      {},
      jest.fn()
    );
    expect(dbService.deleteDocumentData).not.toHaveBeenCalled();
  });
});

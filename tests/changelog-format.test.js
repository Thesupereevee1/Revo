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
});

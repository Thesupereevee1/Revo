// ============================================================
// Tests for message router error handling and edge cases
// ============================================================

jest.mock('../src/db-service', () => ({
  getLastRevision: jest.fn(),
  getRevisions: jest.fn(),
  getPasteEvents: jest.fn(),
  getStats: jest.fn(),
  getSessions: jest.fn(),
  getTimeline: jest.fn(),
  deleteDocumentData: jest.fn(),
  saveRevision: jest.fn(),
  saveStats: jest.fn(),
  saveTimeline: jest.fn(),
  saveSession: jest.fn(),
  savePasteEvents: jest.fn()
}));

const { handleMessage, messageHandlers } = require('../src/message-router');
const dbService = require('../src/db-service');

describe('Message Router — Error Handling & Edge Cases', () => {
  let sendResponseMock;

  beforeEach(() => {
    sendResponseMock = jest.fn();
    jest.clearAllMocks();
  });

  describe('changelog handler', () => {
    it('should return error for invalid JSON changelog', async () => {
      const message = { msg: 'changelog', docId: 'doc1', changelog: '{invalid' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        error: expect.any(String)
      }));
    });

    it('should process changelog with empty changes array', async () => {
      const message = { msg: 'changelog', docId: 'doc1', changelog: JSON.stringify({ changes: [] }) };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith({ success: true, revisionsCount: 0 });
    });

    it('should store author map from changelog', async () => {
      const changelog = JSON.stringify({
        changes: [],
        userMap: { 'u1': { name: 'Alice' }, 'u2': { name: 'Bob' } }
      });
      const message = { msg: 'changelog', docId: 'doc1', changelog };

      dbService.getRevisions.mockResolvedValue([]);
      dbService.saveTimeline.mockResolvedValue(0);
      dbService.saveSession.mockResolvedValue(1);
      dbService.savePasteEvents.mockResolvedValue(0);
      dbService.saveStats.mockResolvedValue(true);

      await handleMessage(message, {}, sendResponseMock);

      expect(dbService.saveStats).toHaveBeenCalledWith(expect.objectContaining({
        docId: 'doc1',
        authorMap: { u1: 'Alice', u2: 'Bob' }
      }));
    });

    it('should handle DB errors during changelog processing', async () => {
      dbService.getRevisions.mockRejectedValue(new Error('DB error'));
      const message = {
        msg: 'changelog',
        docId: 'doc1',
        changelog: JSON.stringify({ changes: [{ revno: 1, timestamp: 1000, uid: 'u1', type: 'is' }] })
      };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        error: 'DB error'
      }));
    });
  });

  describe('delete handler', () => {
    it('should propagate DB errors', async () => {
      dbService.deleteDocumentData.mockRejectedValue(new Error('storage full'));
      const message = { msg: 'delete', docId: 'doc1' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith({ error: 'storage full' });
    });
  });

  describe('get-stats-data handler', () => {
    it('no `stats` row -> still returns sessions + timeline (0.01 parity)', async () => {
      // 0.01's getStatsData read sessions/timeline from their own stores and
      // only the author map was optional; a missing `stats` row must NOT hide
      // the graphs/statistics on the stats page.
      dbService.getStats.mockResolvedValue(null);
      dbService.getSessions.mockResolvedValue([{ id: 1, docId: 'missing-doc', duration: 5000 }]);
      dbService.getTimeline.mockResolvedValue([{ id: 1, docId: 'missing-doc', timestamp: 1000 }]);
      // Clear the getRevisions rejection leaked from the changelog test above
      // (clearAllMocks keeps implementations).
      dbService.getRevisions.mockResolvedValue([]);
      dbService.getPasteEvents.mockResolvedValue([]);
      const message = { msg: 'get-stats-data', docId: 'missing-doc' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        sessions: expect.arrayContaining([expect.objectContaining({ duration: 5000 })]),
        timeline: { timeline: expect.arrayContaining([expect.objectContaining({ id: 1 })]) }
      }));
    });

    it('returns a graceful empty shape when the stores fail', async () => {
      dbService.getSessions.mockRejectedValue(new Error('DB down'));
      const message = { msg: 'get-stats-data', docId: 'd1' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        sessions: [],
        timeline: null
      }));
    });

    it('includes a computed `authorStats` field (additive, backward-compatible)', async () => {
      // Review Focus: paste-only authors must not be omitted; colors are stable
      // because the backend order is activeTime desc, uid asc.
      dbService.getRevisions.mockResolvedValue([
        { uid: 'u1', timestamp: 100 }, { uid: 'u1', timestamp: 200 }, { uid: 'u2', timestamp: 150 }
      ]);
      dbService.getPasteEvents.mockResolvedValue([{ uid: 'u3', timestamp: 300 }]);
      dbService.getSessions.mockResolvedValue([{ uid: 'u1', start_timestamp: 0, end_timestamp: 2000, duration: 2000 }]);
      dbService.getStats.mockResolvedValue(null);
      dbService.getTimeline.mockResolvedValue(null);
      const message = { msg: 'get-stats-data', docId: 'astats-doc' };

      await handleMessage(message, {}, sendResponseMock);

      expect(dbService.getRevisions).toHaveBeenCalledWith('astats-doc', 0, Infinity);
      const call = sendResponseMock.mock.calls[0][0];
      // Backward-compatible fields intact
      expect(call.sessions).toEqual([{ uid: 'u1', start_timestamp: 0, end_timestamp: 2000, duration: 2000 }]);
      expect(call.authorMap).toEqual({});
      expect(call.timeline).toBeNull();
      // New field: 3 authors, paste-only u3 included, activeTime desc then uid asc
      expect(call.authorStats.map((a) => a.uid)).toEqual(['u1', 'u2', 'u3']);
      expect(call.authorStats[0]).toEqual(expect.objectContaining({
        uid: 'u1', name: 'u1', revisions: 2, activeTime: 2000, timeShare: 1
      }));
      expect(call.authorStats[2]).toEqual(expect.objectContaining({
        uid: 'u3', name: 'u3', revisions: 0, pastes: 1, activeTime: 0, timeShare: 0
      }));
    });

    it('failure path includes `authorStats: []` (graceful shape)', async () => {
      dbService.getRevisions.mockRejectedValue(new Error('DB down'));
      dbService.getSessions.mockResolvedValue([]);
      dbService.getTimeline.mockResolvedValue([]);
      dbService.getStats.mockResolvedValue(null);
      const message = { msg: 'get-stats-data', docId: 'astats-doc' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        sessions: [],
        authorMap: {},
        timeline: null,
        authorStats: [],
        error: 'DB down'
      }));
    });

    it('unmocked (undefined) db results degrade to `authorStats: []` without throwing', async () => {
      dbService.getRevisions.mockResolvedValue(undefined);
      dbService.getPasteEvents.mockResolvedValue(undefined);
      dbService.getSessions.mockResolvedValue(undefined);
      dbService.getTimeline.mockResolvedValue(undefined);
      dbService.getStats.mockResolvedValue(undefined);
      const message = { msg: 'get-stats-data', docId: 'astats-doc' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        sessions: [],
        authorStats: []
      }));
    });
  });

  describe('preview handler', () => {
    it('opens playback unconditionally (0.01 parity: no seq gate)', async () => {
      // 0.01's background `preview` case is:
      //   chrome.tabs.create({ url: "/playback.html?docId=" + s.docId }); r("ok")
      // with no getLastRevision check. A silent gate produced
      // "clicking View does nothing" when the last-revision lookup
      // returned seq 0 (e.g., fresh service worker / doc cleared).
      dbService.getLastRevision.mockResolvedValue({ seq: 0, timestamp: null, content: null });
      const message = { msg: 'preview', docId: 'empty-doc' };

      global.chrome = { runtime: { getURL: jest.fn(() => 'chrome-extension://mock/playback.html'), sendMessage: jest.fn() }, tabs: { create: jest.fn() } };

      await handleMessage(message, {}, sendResponseMock);

      expect(global.chrome.runtime.getURL).toHaveBeenCalledWith('playback.html?docId=empty-doc');
      expect(global.chrome.tabs.create).toHaveBeenCalled();
      expect(sendResponseMock).toHaveBeenCalledWith({ ok: true });
    });
  });

  describe('missing docId guards', () => {
    beforeEach(() => {
      global.chrome = { runtime: { sendMessage: jest.fn(), getURL: jest.fn(), lastError: null } };
    });

    it('changelog: missing docId is rejected before any wipe or write', async () => {
      // The compound revision key [docId, revno] cannot be null; a missing
      // docId must fail fast, not reach the wipe or saveRevision.
      await handleMessage({ msg: 'changelog', changelog: '{invalid' }, {}, sendResponseMock);
      expect(sendResponseMock).toHaveBeenCalledWith({ error: 'changelog: missing docId' });
      expect(dbService.deleteDocumentData).not.toHaveBeenCalled();
      expect(dbService.saveRevision).not.toHaveBeenCalled();
    });

    it('delete: missing docId is rejected before the wipe', async () => {
      await handleMessage({ msg: 'delete' }, {}, sendResponseMock);
      expect(sendResponseMock).toHaveBeenCalledWith({ error: 'delete: missing docId' });
      expect(dbService.deleteDocumentData).not.toHaveBeenCalled();
    });
  });

  describe('get-revisions handler', () => {
    it('should pass offset and limit to db service', async () => {
      dbService.getRevisions.mockResolvedValue([{ revno: 1 }]);
      const message = { msg: 'get-revisions', docId: 'doc1', offset: 10, limit: 5 };

      await handleMessage(message, {}, sendResponseMock);

      expect(dbService.getRevisions).toHaveBeenCalledWith('doc1', 10, 5);
    });
  });

  describe('get-last-revision handler', () => {
    it('should return revision data directly', async () => {
      const expected = { seq: 42, timestamp: 9999, content: '<p>Hello</p>' };
      dbService.getLastRevision.mockResolvedValue(expected);
      const message = { msg: 'get-last-revision', docId: 'doc1' };

      await handleMessage(message, {}, sendResponseMock);

      expect(sendResponseMock).toHaveBeenCalledWith(expected);
    });
  });

  describe('kill / clear-killed handlers', () => {
    beforeEach(() => {
      window.revoKills = {};
    });

    it('should set kill flag on kill message', () => {
      const message = { msg: 'kill', docId: 'doc1' };
      handleMessage(message, {}, sendResponseMock);
      expect(window.revoKills.doc1).toBe(true);
      expect(sendResponseMock).toHaveBeenCalledWith({ success: true });
    });

    it('should clear kill flag on clear-killed message', () => {
      window.revoKills.doc1 = true;
      const message = { msg: 'clear-killed', docId: 'doc1' };
      handleMessage(message, {}, sendResponseMock);
      expect(window.revoKills.doc1).toBeUndefined();
      expect(sendResponseMock).toHaveBeenCalledWith({ success: true });
    });
  });

  describe('sign-in handlers', () => {
    it('should grant entitlement on sign-in', async () => {
      const message = { msg: 'sign-in', docId: 'doc1' };
      await handleMessage(message, {}, sendResponseMock);
      expect(sendResponseMock).toHaveBeenCalledWith({ entitled: true });
    });

    it('should grant entitlement on manual sign-in', async () => {
      const message = { msg: 'sign-in-manually', docId: 'doc1' };
      await handleMessage(message, {}, sendResponseMock);
      expect(sendResponseMock).toHaveBeenCalledWith({ entitled: true });
    });
  });
});

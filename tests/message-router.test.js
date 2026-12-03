// ============================================================
// Tests for message router
// ============================================================

jest.mock('../src/db-service', () => ({
  getLastRevision: jest.fn().mockResolvedValue({ seq: 1, timestamp: 1000, content: 'test' }),
  getRevisions: jest.fn().mockResolvedValue([]),
  getPasteEvents: jest.fn().mockResolvedValue([]),
  getStats: jest.fn().mockResolvedValue({ authorMap: {} }),
  getSessions: jest.fn().mockResolvedValue([]),
  getTimeline: jest.fn().mockResolvedValue([]),
  deleteDocumentData: jest.fn().mockResolvedValue(true)
}));

const { handleMessage, messageHandlers } = require('../src/message-router');
const dbService = require('../src/db-service');

describe('Message Router', () => {
  let sendResponseMock;
  
  beforeEach(() => {
    sendResponseMock = jest.fn();
    jest.clearAllMocks();
  });

  describe('get-last-revision', () => {
    it('should return last revision for a document', async () => {
      const message = { msg: 'get-last-revision', docId: 'test-doc' };
      
      await handleMessage(message, {}, sendResponseMock);
      
      expect(dbService.getLastRevision).toHaveBeenCalledWith('test-doc');
      expect(sendResponseMock).toHaveBeenCalled();
    });
  });

  describe('preview', () => {
    it('should open playback page when revisions exist', async () => {
      const message = { msg: 'preview', docId: 'test-doc' };
      
      global.chrome = {
        runtime: {
          getURL: jest.fn((url) => `chrome-extension://mock/${url}`),
          sendMessage: jest.fn()
        },
        tabs: {
          create: jest.fn()
        }
      };
      
      await handleMessage(message, {}, sendResponseMock);
      
      expect(global.chrome.tabs.create).toHaveBeenCalled();
    });
  });

  describe('stats', () => {
    it('should open stats page', async () => {
      const message = { msg: 'stats', docId: 'test-doc' };
      
      global.chrome = {
        runtime: {
          getURL: jest.fn((url) => `chrome-extension://mock/${url}`),
          sendMessage: jest.fn()
        },
        tabs: {
          create: jest.fn()
        }
      };
      
      await handleMessage(message, {}, sendResponseMock);
      
      expect(global.chrome.tabs.create).toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('should delete document data', async () => {
      const message = { msg: 'delete', docId: 'test-doc' };
      
      await handleMessage(message, {}, sendResponseMock);
      
      expect(dbService.deleteDocumentData).toHaveBeenCalledWith('test-doc');
      expect(sendResponseMock).toHaveBeenCalledWith({ success: true });
    });
  });

  describe('unknown messages', () => {
    it('should handle unknown messages gracefully', () => {
      const message = { msg: 'unknown-message', docId: 'test-doc' };
      
      handleMessage(message, {}, sendResponseMock);
      
      expect(sendResponseMock).toHaveBeenCalledWith(expect.objectContaining({
        error: expect.stringContaining('Unknown message')
      }));
    });
  });
});

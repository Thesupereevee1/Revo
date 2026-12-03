// ============================================================
// Tests for revo content script module
// ============================================================

// Mock jQuery - simplified version that mimics core functionality
global.jQuery = function(selector, context) {
  // Simple DOM query selector for testing
  const ctx = context || document;
  let elements = [];

  if (typeof selector === 'string') {
    const docs = ctx.querySelectorAll(selector);
    for (let i = 0; i < docs.length; i++) {
      elements.push(docs[i]);
    }
  } else if (selector instanceof Node) {
    elements.push(selector);
  }

  return {
    length: elements.length,
    get: (i) => elements[i],
    each: fn => {
      for (let i = 0; i < elements.length; i++) {
        if (fn.call(elements[i], elements[i]) === false) break;
      }
    },
    push: elements.push,
    splice: elements.splice,
    text: (val) => {
      if (val === undefined) {
        return elements[0] ? elements[0].textContent : '';
      }
      for (let i = 0; i < elements.length; i++) {
        elements[i].textContent = String(val);
      }
      return elements;
    },
    html: (val) => {
      if (val === undefined) {
        return elements[0] ? elements[0].innerHTML : '';
      }
      for (let i = 0; i < elements.length; i++) {
        elements[i].innerHTML = String(val);
      }
      return elements;
    },
    attr: (key, val) => {
      if (val === undefined) {
        return elements[0] ? elements[0].getAttribute(key) : null;
      }
      for (let i = 0; i < elements.length; i++) {
        elements[i].setAttribute(key, String(val));
      }
      return elements;
    },
    addClass: (cls) => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].classList.add(cls);
      }
      return elements;
    },
    removeClass: (cls) => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].classList.remove(cls);
      }
      return elements;
    },
    on: (event, fn) => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].addEventListener(event, fn);
      }
      return elements;
    },
    off: (event, fn) => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].removeEventListener(event, fn);
      }
      return elements;
    },
    trigger: (event) => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].dispatchEvent(new Event(event));
      }
      return elements;
    },
    find: (sel) => {
      const found = [];
      for (let i = 0; i < elements.length; i++) {
        const matches = elements[i].querySelectorAll(sel);
        for (let j = 0; j < matches.length; j++) {
          found.push(matches[j]);
        }
      }
      return { length: found.length, get: (i) => found[i], each: fn => fn(found) };
    },
    click: () => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].click();
      }
      return elements;
    },
    show: () => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].style.display = 'block';
      }
      return elements;
    },
    hide: () => {
      for (let i = 0; i < elements.length; i++) {
        elements[i].style.display = 'none';
      }
      return elements;
    },
    toggle: () => {
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        el.style.display = (el.style.display === 'none') ? 'block' : 'none';
      }
      return elements;
    },
    css: (prop, val) => {
      if (val === undefined) {
        return elements[0] ? window.getComputedStyle(elements[0]) ? window.getComputedStyle(elements[0])[prop] : elements[0].style[prop] : undefined;
      }
      for (let i = 0; i < elements.length; i++) {
        elements[i].style[prop] = String(val);
      }
      return elements;
    },
    extend: function() { return this; },
    trim: function(s) { return (s || '').replace(/^\s+|\s+$/g, ''); },
    detach: function() { return this; },
    remove: function() {
      for (let i = 0; i < elements.length; i++) {
        if (elements[i].parentNode) {
          elements[i].parentNode.removeChild(elements[i]);
        }
      }
      return elements;
    },
    prependTo: function(parent) {
      parent = typeof parent === 'string' ? document.querySelector(parent) : parent;
      if (parent && parent.insertBefore) {
        for (let i = 0; i < elements.length; i++) {
          parent.insertBefore(elements[i], parent.firstChild);
        }
      }
      return elements;
    },
    appendTo: function(parent) {
      parent = typeof parent === 'string' ? document.querySelector(parent) : parent;
      if (parent && parent.appendChild) {
        for (let i = 0; i < elements.length; i++) {
          parent.appendChild(elements[i]);
        }
      }
      return elements;
    },
    before: function(content) {
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        const next = el.nextSibling;
        const newNodes = typeof content === 'string' ?
          document.createTextNode(content) :
          (typeof content === 'function' ? content() : content);
        if (newNodes && next) {
          parent.insertBefore(newNodes, next);
        } else if (newNodes && parent) {
          parent.insertBefore(newNodes, el);
        }
      }
      return elements;
    },
    after: function(content) {
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        const next = el.nextSibling;
        const newNodes = typeof content === 'string' ?
          document.createTextNode(content) :
          (typeof content === 'function' ? content() : content);
        if (newNodes && next) {
          parent.insertBefore(newNodes, next);
        } else if (newNodes && parent) {
          parent.insertBefore(newNodes, el.nextSibling);
        }
      }
      return elements;
    }
  };
};

// Save original addEventListener
const originalAddEventListener = Document.prototype.addEventListener;

// Mock chrome runtime and storage BEFORE requiring revo
global.chrome = {
  runtime: {
    sendMessage: jest.fn(),
    getURL: jest.fn((url) => url),
    onMessage: {
      addListener: jest.fn()
    }
  },
  storage: {
    local: {
      get: jest.fn(),
      set: jest.fn()
    }
  }
};

// Suppress console during tests
const originalError = console.error;
let consoleErrorCalls = [];
console.error = (...args) => {
  consoleErrorCalls.push(args.join(' '));
};

beforeEach(() => {
  jest.clearAllMocks();
  consoleErrorCalls.length = 0;
});

afterAll(() => {
  console.error = originalError;
});

describe('revo.contentScript', () => {
  let revo;

  beforeEach(async () => {
    // Reset location for each test by replacing with a plain object
    const mockLoc = { pathname: '/document/d/ABC123/test/', href: 'https://docs.google.com/document/d/ABC123/test/', protocol: 'https:', host: 'docs.google.com' };
    try { delete global.location; } catch (e) { /* ignore */ }
    try { delete window.location; } catch (e) { /* ignore */ }
    global.location = mockLoc;
    window.location = mockLoc;

    // Set up minimal DOM for revo
    document.body.innerHTML = '';

    // Import revo module
    revo = require('../src/revo');
  });

  afterEach(() => {
    // Restore original addEventListener if mocked
    document.body.__proto__ = HTMLElement.prototype;
  });

  describe('getDocId()', () => {
    it('should extract valid doc ID from URL', () => {
      expect(revo.getDocId()).toBe('ABC123');
    });

    it('should return null when no document ID pattern matches', () => {
      window.location.pathname = '/other/path';
      expect(revo.getDocId()).toBeNull();
    });

    it('should return null for malformed document URL', () => {
      window.location.pathname = '/document/d/';
      expect(revo.getDocId()).toBeNull();
    });

    it('should handle URL with no slash after doc ID', () => {
      window.location.pathname = '/document/d/ABC123';
      expect(revo.getDocId()).toBe('ABC123');
    });
  });

  describe('setToken()', () => {
    it('should set token when none exists', () => {
      const token = 'test-token-123';
      revo.setToken(token);
      expect(revo.token).toBe(token);
    });

    it('should not overwrite existing token', () => {
      revo.token = 'existing-token';
      revo.setToken('new-token');
      expect(revo.token).toBe('existing-token');
    });
  });

  describe('setEmail()', () => {
    it('should set email only if not already set', () => {
      revo.setEmail('user@example.com');
      expect(revo.email).toBe('user@example.com');

      revo.setEmail('other@example.com');
      expect(revo.email).toBe('user@example.com');
    });

    it('should allow setting email when previously null', () => {
      revo.email = null;
      revo.setEmail('new@example.com');
      expect(revo.email).toBe('new@example.com');
    });
  });

  describe('setRevisionCount()', () => {
    it('should format numbers with commas and update DOM', () => {
      const countSpan = document.createElement('span');
      countSpan.id = 'revision-count';
      document.body.appendChild(countSpan);

      revo.setRevisionCount(1570);

      expect(revo.revisionCount).toBe('1,570');
      expect(countSpan.textContent).toBe('1,570');
    });

    it('should handle single digit without comma', () => {
      const countSpan = document.createElement('span');
      countSpan.id = 'revision-count';
      document.body.appendChild(countSpan);

      revo.setRevisionCount(5);

      expect(revo.revisionCount).toBe('5');
      expect(countSpan.textContent).toBe('5');
    });

    it('should handle zero', () => {
      const countSpan = document.createElement('span');
      countSpan.id = 'revision-count';
      document.body.appendChild(countSpan);

      revo.setRevisionCount(0);

      expect(revo.revisionCount).toBe('0');
      expect(countSpan.textContent).toBe('0');
    });
  });

  describe('setAuthorMap()', () => {
    it('should send message to background script', () => {
      const authorMap = { user1: 'Alice', user2: 'Bob' };
      revo.setAuthorMap(authorMap);

      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        msg: 'set-author-map',
        docId: 'ABC123',
        authorMap
      });
    });
  });
});

// Restore console.error
console.error = originalError;
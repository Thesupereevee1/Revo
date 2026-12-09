// ============================================================
// revo-inspect-bridge.js — Runs in the page's MAIN world.
// Exposes REVO.revisions / REVO.revision / REVO.document to
// DevTools console by forwarding requests to the REVO content
// script (isolated world) via shared-window CustomEvents.
//
// Only structured-clonable data crosses the boundary — no
// functions, no chrome.runtime, no auth tokens.
// ============================================================
(function () {
  'use strict';

  var pending = {};
  var seq = 0;

  function sendRequest(method, args) {
    var id = ++seq;
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      window.dispatchEvent(new CustomEvent('REVO_INSPECT_REQUEST', {
        detail: { id: id, method: method, args: args }
      }));
    });
  }

  window.REVO = window.REVO || {};

  // Only install proxies when the real implementations are not already
  // present (content-script world alias window.REVO = window.revo handles
  // the real functions; this bridge runs in main world only).
  if (typeof window.REVO.revisions !== 'function') {
    window.REVO.revisions = function (options) {
      return sendRequest('revisions', [options]);
    };
  }
  if (typeof window.REVO.revision !== 'function') {
    window.REVO.revision = function (n) {
      return sendRequest('revision', [n]);
    };
  }
  if (typeof window.REVO.document !== 'function') {
    window.REVO.document = function () {
      return sendRequest('document', []);
    };
  }

  window.addEventListener('REVO_INSPECT_RESPONSE', function (event) {
    if (!event || !event.detail) { return; }
    var item = pending[event.detail.id];
    if (!item) { return; }
    delete pending[event.detail.id];
    var err = event.detail.error;
    if (err) {
      var e = new Error(err.message || 'REVO inspect error');
      e.code = err.code;
      e.hint = err.hint || null;
      e.inspect = true;
      if (err.status !== undefined) { e.status = err.status; }
      if (err.raw !== undefined) { e.raw = err.raw; }
      item.reject(e);
    } else {
      item.resolve(event.detail.data);
    }
  });
})();

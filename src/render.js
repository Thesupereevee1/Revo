// ============================================================
// render.js — Reconstruct rendered document snapshots per revision.
//
// The working original (0.01) renders each content-affecting revision
// to a full HTML snapshot stored as `rendered`; playback reads it back
// as `revision.content`. The modernized pipeline stores metadata; this
// module rebuilds a `<div class='content'>...` snapshot per revision
// from normalized change entries (see ./changelog) so playback can
// render, without changing the data model.
// ============================================================

// Wrapped in an IIFE so this file can be loaded as a classic
// browser content script (shared scope) as well as a CommonJS module.
(function () {

const CONTENT_TYPES = ['is', 'ds', 'iss', 'dss', 'msfd'];

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function tabName(op) {
  if (op.tab) {return op.tab;}
  if (Array.isArray(op.nmr) && op.nmr[1]) {return op.nmr[1];}
  return 't.0';
}

/** Expand `mlti`/`nm`/`rplc` into base ops (original flattening). */
function flattenForRender(entries) {
  const out = [];
  entries.forEach((op) => {
    if (!op || typeof op !== 'object') {return;}
    const { revno, timestamp, uid } = op;
    if (op.type === 'mlti' && Array.isArray(op.mts)) {
      op.mts.forEach((m, i) => out.push({ ...m, revno: m.revno !== undefined ? m.revno : `${revno}-${i}`, timestamp, uid }));
    } else if (op.type === 'nm' && op.nmc && typeof op.nmc === 'object') {
      out.push({ ...op.nmc, revno: op.nmc.revno !== undefined ? op.nmc.revno : `${revno}-0`, timestamp, uid, tab: tabName(op) });
    } else if (op.type === 'rplc' && Array.isArray(op.snapshot)) {
      op.snapshot.forEach((m, i) => out.push({ ...m, revno: m.revno !== undefined ? m.revno : `${revno}-${i}`, timestamp, uid }));
    } else {
      out.push(op);
    }
  });
  return out;
}

function insertString(tab, ibi, str) {
  const start = Math.max(0, (ibi || 1) - 1);
  const chars = Array.from(String(str || ''));
  for (let i = 0; i < chars.length; i++) {tab.splice(start + i, 0, { s: chars[i] });}
}

function deleteRange(tab, si, ei) {
  const start = Math.max(0, (si || 1) - 1);
  const count = Math.max(0, (ei || si || 1) - (si || 1) + 1);
  tab.splice(start, count);
}

function renderCell(cell) {
  const raw = escapeHtml(cell.s);
  if (cell.ty === 'sug') {
    // suggested insertion (original inline style)
    return `<span style='color: #156226; border-top: 1px solid #156226; border-bottom: 1px solid #156226;'>${raw}</span>`;
  }
  if (cell.ty === 'sugd') {
    // suggested deletion (original inline style)
    return `<span style='color:#156226; border-top: 1px solid #156226; border-bottom: 1px solid #156226; text-decoration:line-through;'><span style='color: black;'>${raw}</span></span>`;
  }
  return raw;
}

function renderContent(tab, highlight, kind) {
  let body = '';
  const n = tab.length;
  const start = highlight ? highlight.start : -1;
  const end = highlight ? highlight.end : -1;
  for (let i = 0; i < n; i++) {
    const cell = tab[i];
    if (!cell) {continue;}
    if (highlight && i === start) {body += kind === 'del' ? '<del>' : '<ins>';}
    if (cell.s === '\n') {body += '</p><p>';}
    else {body += renderCell(cell);}
    if (highlight && i === end) {body += kind === 'del' ? '</del>' : '</ins>';}
  }
  const content = `<div class='content'><p>${body}</p></div>`.replace(/<p><\/p>/g, '<p>&nbsp;</p>');
  // Original always wraps a `.progress` minimap + `.window` around `.content`
  // so playback `setDocContentFromWindow`/`.progress .window` work.
  const progress = `<div class='progress'><p>${body}</p><div class='window'><p>${body}</p></div></p></div>`;
  return progress + content;
}

/**
 * Reconstruct a rendered `content` snapshot per content-affecting revision.
 * @param {Array} entries normalized change entries
 * @returns {Array<{revno, timestamp, uid, type, tab, content}>}
 */
function reconstructRevisions(entries) {
  return processEntries(entries).revisions;
}

/**
 * Full reconstruction: per-revision rendered snapshots PLUS the final
 * per-tab cell arrays. Final cells are `{ s: string, ty?: 'sug' | 'sugd' }`
 * (one character per cell; `s === '\n'` marks a paragraph boundary).
 * Nothing in `entries` is mutated.
 * @param {Array} entries normalized change entries
 * @returns {{ revisions: Array<revision>, tabs: Object<string, Array<{s,ty?}>> }}
 */
function reconstructFinalState(entries) {
  return processEntries(entries);
}

function processEntries(entries) {
  const flat = flattenForRender(Array.isArray(entries) ? entries : []);
  const tabs = {};
  const revisions = [];
  const getTab = (name) => { const k = name || 't.0'; if (!tabs[k]) {tabs[k] = [];} return tabs[k]; };

  for (const op of flat) {
    const type = op.type || op.ty;
    if (!CONTENT_TYPES.includes(type)) {continue;}
    const tabKey = tabName(op);
    const tab = getTab(tabKey);
    const inserted = typeof op.s === 'string' ? op.s : (op.i && typeof op.i.s === 'string' ? op.i.s : '');
    const ibi = op.ibi !== undefined ? op.ibi : (op.bi !== undefined ? op.bi : (op.i && op.i.bi !== undefined ? op.i.bi : 1));

    if (type === 'is' || type === 'iss') {
      const start = Math.max(0, (ibi || 1) - 1);
      insertString(tab, ibi, inserted);
      if (type === 'iss') {
        for (let i = start; i < start + Array.from(inserted).length; i++) { if (tab[i]) { tab[i].ty = 'sug'; } }
      }
      revisions.push({ revno: op.revno, timestamp: op.timestamp, uid: op.uid, type, tab: tabKey,
        content: renderContent(tab, { start, end: start + Math.max(0, Array.from(inserted).length - 1) }, 'ins'),
        character_count: tab.length, start_i: start });
    } else if (type === 'ds' || type === 'dss') {
      const si = op.si !== undefined ? op.si : 1;
      const ei = op.ei !== undefined ? op.ei : si;
      // Original renders `<del>` BEFORE deleting; highlight range in pre-delete snapshot.
      const hl = { start: Math.max(0, si - 1), end: Math.max(0, ei - 1) };
      const renderedBefore = renderContent(tab, hl, 'del');
      // capture deleted text for original cut-paste exclusion
      const delStart = Math.max(0, si - 1); const delEnd = Math.max(0, ei - 1);
      const deletedText = tab.slice(delStart, delEnd + 1).map(c => (c && c.s) || '').join('');
      deleteRange(tab, si, ei);
      revisions.push({ revno: op.revno, timestamp: op.timestamp, uid: op.uid, type, tab: tabKey,
        content: renderedBefore, character_count: tab.length, start_i: Math.max(0, si - 1), deleted_text: deletedText });
    } else if (type === 'msfd') {
      const si = op.si !== undefined ? op.si : 1; const ei = op.ei !== undefined ? op.ei : si;
      // Original renders before marking sugd.
      revisions.push({ revno: op.revno, timestamp: op.timestamp, uid: op.uid, type, tab: tabKey,
        content: renderContent(tab), character_count: tab.length, start_i: Math.max(0, si - 1) });
      for (let i = si - 1; i <= ei - 1; i++) { if (tab[i]) { tab[i].ty = 'sugd'; } }
    }
  }
  return { revisions, tabs };
}

const api = {
  reconstructRevisions,
  reconstructFinalState,
  renderContent,
  escapeHtml,
  flattenForRender
};

if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
if (typeof globalThis !== 'undefined') { globalThis.RevoRender = api; }

}());

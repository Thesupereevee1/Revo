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

function renderContent(tab) {
  let body = '';
  for (const cell of tab) {
    if (!cell) {continue;}
    if (cell.s === '\n') {body += '</p><p>';}
    else {body += escapeHtml(cell.s);}
  }
  return `<div class='content'><p>${body}</p></div>`.replace(/<p><\/p>/g, '<p>&nbsp;</p>');
}

/**
 * Reconstruct a rendered `content` snapshot per content-affecting revision.
 * @param {Array} entries normalized change entries
 * @returns {Array<{revno, timestamp, uid, type, tab, content}>}
 */
function reconstructRevisions(entries) {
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

    if (type === 'is' || type === 'iss') {insertString(tab, ibi, inserted);}
    else if (type === 'ds' || type === 'dss') {deleteRange(tab, op.si !== undefined ? op.si : 1, op.ei !== undefined ? op.ei : (op.si !== undefined ? op.si : 1));}
    else if (type === 'msfd') {
      const si = op.si !== undefined ? op.si : 1; const ei = op.ei !== undefined ? op.ei : si;
      for (let i = si - 1; i <= ei - 1; i++) {if (tab[i]) {tab[i].ty = 'sugd';}}
    }

    revisions.push({ revno: op.revno, timestamp: op.timestamp, uid: op.uid, type, tab: tabKey, content: renderContent(tab) });
  }
  return revisions;
}

module.exports = { reconstructRevisions, escapeHtml };

// ============================================================
// Tests for src/render.js reconstruction + export guards.
// Fixture (hand-computed): is ibi=1 s='ab\n' (rev 1);
// iss ibi=4 s='cd' (rev 2, suggestion).
// Final cells for t.0: a(0) b(1) \n(2) c(3,sug) d(4,sug)
// ============================================================

const renderApi = require('../src/render');
const { reconstructRevisions, reconstructFinalState, renderContent } = renderApi;

function fixture() {
  return [
    { type: 'is', revno: 1, timestamp: 1, uid: 'u', ibi: 1, s: 'ab\n' },
    { type: 'iss', revno: 2, timestamp: 2, uid: 'u', ibi: 4, s: 'cd' }
  ];
}

describe('render.js exports', () => {
  it('exports reconstructRevisions, reconstructFinalState, renderContent, flattenForRender, escapeHtml', () => {
    expect(typeof reconstructRevisions).toBe('function');
    expect(typeof reconstructFinalState).toBe('function');
    expect(typeof renderContent).toBe('function');
    expect(typeof renderApi.flattenForRender).toBe('function');
    expect(typeof renderApi.escapeHtml).toBe('function');
  });

  it('also attaches globalThis.RevoRender in browser-compatible environments', () => {
    expect(globalThis.RevoRender).toBe(renderApi);
  });
});

describe('reconstructRevisions (regression pin)', () => {
  it('returns 2 revisions; last.content contains <div class=\'content\'> and a paragraph split', () => {
    const revs = reconstructRevisions(fixture());
    expect(revs).toHaveLength(2);
    expect(revs[revs.length - 1].content).toContain("<div class='content'>");
    expect(revs[revs.length - 1].content).toContain('</p><p>');
    // suggested insertion rendered inside a suggestion span
    expect(revs[revs.length - 1].content).toContain('border-top: 1px solid #156226');
  });
});

describe('reconstructFinalState', () => {
  it('returns per-tab cell arrays matching reconstruction, plus unmutated revisions', () => {
    const { tabs, revisions } = reconstructFinalState(fixture());
    expect(tabs['t.0']).toEqual([
      { s: 'a' }, { s: 'b' }, { s: '\n' },
      { s: 'c', ty: 'sug' }, { s: 'd', ty: 'sug' }
    ]);
    expect(revisions).toEqual(reconstructRevisions(fixture()));
  });

  it('multi-tab: ops carrying tab:t.1 populate t.1 without touching t.0', () => {
    const { tabs } = reconstructFinalState([
      { type: 'is', revno: 1, timestamp: 1, uid: 'u', ibi: 1, s: 'a' },
      { type: 'is', revno: 2, timestamp: 2, uid: 'u', ibi: 1, s: 'x', tab: 't.1' }
    ]);
    expect(tabs['t.0'].map(c => c.s)).toEqual(['a']);
    expect(tabs['t.1'].map(c => c.s)).toEqual(['x']);
  });

  it('empty input yields empty tabs + revisions', () => {
    const { tabs, revisions } = reconstructFinalState([]);
    expect(tabs).toEqual({});
    expect(revisions).toEqual([]);
  });

  it('does not mutate the input entries', () => {
    const entries = fixture();
    const before = JSON.stringify(entries);
    reconstructFinalState(entries);
    expect(JSON.stringify(entries)).toBe(before);
  });
});

describe('renderContent', () => {
  it('renders the full post-state of a cell array with explicit structure', () => {
    const { tabs } = reconstructFinalState(fixture());
    const html = renderContent(tabs['t.0']);
    expect(html).toContain("<div class='content'>");
    expect(html).toContain('<p>ab</p><p>');      // \n boundary
    expect(html).not.toContain('[object');
  });
});

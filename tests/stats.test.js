// ============================================================
// Tests for stats calculations
// ============================================================

const { getMaxOfArray, getMinOfArray, msToTime } = require('../src/helpers');

describe('Stats page calculations', () => {
  describe('Session analysis', () => {
    it('should group revisions into sessions by 10-minute gap', () => {
      const revisions = [
        { timestamp: 1000, uid: 'user1' },
        { timestamp: 2000, uid: 'user1' },
        { timestamp: 800000, uid: 'user1' }, // ~13 min later - new session
        { timestamp: 900000, uid: 'user1' }
      ];
      
      const GAP_THRESHOLD = 10 * 60 * 1000; // 10 minutes in ms
      
      let sessions = [];
      let currentSession = [];
      
      revisions.forEach((rev, i) => {
        if (i === 0 || rev.timestamp - revisions[i-1].timestamp <= GAP_THRESHOLD) {
          currentSession.push(rev);
        } else {
          sessions.push(currentSession);
          currentSession = [rev];
        }
      });
      if (currentSession.length > 0) sessions.push(currentSession);
      
      expect(sessions.length).toBe(2);
      expect(sessions[0].length).toBe(2);
      expect(sessions[1].length).toBe(2);
    });

    it('should handle empty revisions array', () => {
      const revisions = [];
      expect(revisions.length).toBe(0);
    });
  });

  describe('Array utilities', () => {
    it('should find max character count', () => {
      const counts = [10, 25, 15, 30, 5];
      expect(getMaxOfArray(counts)).toBe(30);
    });

    it('should find min timestamp', () => {
      const timestamps = [1700000000000, 1699999000000, 1700001000000];
      expect(getMinOfArray(timestamps)).toBe(1699999000000);
    });
  });

  describe('Duration formatting', () => {
    it('should format total duration', () => {
      // Example: 2 hours, 30 minutes, 45 seconds
      expect(msToTime(9045000)).toBe('02:30:45s');
    });
  });
});

describe('Rickshaw graph data preparation', () => {
  it('should transform timeline data for graph rendering', () => {
    const timeline = [
      { timestamp: 1000, character_count: 10, start_i: 0 },
      { timestamp: 2000, character_count: 25, start_i: 10 }
    ];

    const characterCountData = timeline.map(o => ({ x: o.timestamp, y: o.character_count }));
    const positionData = timeline.map(o => ({ x: o.timestamp, y: o.start_i * -1 }));

    expect(characterCountData).toEqual([
      { x: 1000, y: 10 },
      { x: 2000, y: 25 }
    ]);

    expect(positionData).toEqual(
      expect.arrayContaining([
        { x: 1000, y: expect.closeTo(0, 0.001) },
        { x: 2000, y: -10 }
      ])
    );
  });
});

// ============================================================
// Author contributions helpers in src/stats.js
// Plan: docs/superpowers/plans/2026-12-08-author-contributions.md (Task 3)
// ============================================================

describe('Author contributions (src/stats.js helpers)', () => {
  let stats;
  let $;

  const AUTHOR_PANEL_HTML =
    '<div id="graphs"></div>' +
    '<div id="author_contributions_section" style="display:none;">' +
    '  <h2>Author contributions</h2>' +
    '  <table id="author_contributions">' +
    '    <thead><tr><th>Who</th><th>Revisions</th><th>Active time</th><th>Share</th><th>Pastes</th></tr></thead>' +
    '    <tbody></tbody>' +
    '  </table>' +
    '</div>';

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = AUTHOR_PANEL_HTML;
    $ = require('jquery');
    global.jQuery = $;
    global.chrome = { runtime: { sendMessage: jest.fn() } };
    // stats.js is a browser IIFE that exposes window.stats on require.
    require('../src/stats.js');
    stats = window.stats;
  });

  afterEach(() => {
    delete global.jQuery;
  });

  it('exports an 8-color AUTHOR_COLORS palette', () => {
    expect(Array.isArray(stats.AUTHOR_COLORS)).toBe(true);
    expect(stats.AUTHOR_COLORS).toHaveLength(8);
    // Distinct colors
    expect(new Set(stats.AUTHOR_COLORS).size).toBe(8);
  });

  describe('authorColorMap', () => {
    it('assigns distinct palette colors in stable (received) order', () => {
      const map = stats.authorColorMap([
        { uid: 'u1', name: 'Alice', activeTime: 100 },
        { uid: 'u2', name: 'Bob', activeTime: 50 }
      ]);
      expect(map.u1.name).toBe('Alice');
      expect(map.u1.color).toBe(stats.AUTHOR_COLORS[0]);
      expect(map.u2.name).toBe('Bob');
      expect(map.u2.color).toBe(stats.AUTHOR_COLORS[1]);
      expect(map.u1.color).not.toBe(map.u2.color);
    });

    it('cycles mod 8 for more than 8 authors', () => {
      const authors = [];
      for (let i = 0; i < 10; i++) { authors.push({ uid: 'u' + i, name: 'N' + i }); }
      const map = stats.authorColorMap(authors);
      expect(map.u0.color).toBe(stats.AUTHOR_COLORS[0]);
      expect(map.u8.color).toBe(stats.AUTHOR_COLORS[0]);
      expect(map.u9.color).toBe(stats.AUTHOR_COLORS[1]);
    });

    it('falls back to the raw uid and tolerates null input', () => {
      const map = stats.authorColorMap([{ uid: 'u9' }]);
      expect(map.u9.name).toBe('u9');
      expect(stats.authorColorMap(null)).toEqual({});
    });
  });

  describe('buildAuthorSeries', () => {
    it('splits timeline points per author and buckets unknown uids (Review Focus #3)', () => {
      const timeline = [
        { uid: 'u1', timestamp: 100, start_i: 5, character_count: 10 },
        { uid: 'u2', timestamp: 200, start_i: 7, character_count: 20 },
        { uid: 'uX', timestamp: 300, start_i: 9, character_count: 30 }
      ];
      const authorStats = [
        { uid: 'u1', name: 'Alice' },
        { uid: 'u2', name: 'Bob' }
      ];
      const built = stats.buildAuthorSeries(timeline, authorStats);
      // One series per author with points, in authorStats order
      expect(built.series).toHaveLength(2);
      expect(built.series[0].name).toBe('Alice');
      expect(built.series[0].color).toBe(stats.AUTHOR_COLORS[0]);
      expect(built.series[0].data).toEqual([{ x: 100, y: -5 }]);
      expect(built.series[1].name).toBe('Bob');
      expect(built.series[1].data).toEqual([{ x: 200, y: -7 }]);
      // Drifted uid falls into the gray unknown bucket — no dots lost
      expect(built.unknown).toEqual([{ x: 300, y: -9 }]);
    });

    it('returns empty series/unknown for an empty or missing timeline', () => {
      expect(stats.buildAuthorSeries([], [{ uid: 'u1', name: 'Alice' }])).toEqual({ series: [], unknown: [] });
      expect(stats.buildAuthorSeries(null, null)).toEqual({ series: [], unknown: [] });
    });

    it('routes all points to unknown when authorStats is empty', () => {
      const timeline = [{ uid: 'u1', timestamp: 100, start_i: 3, character_count: 10 }];
      const built = stats.buildAuthorSeries(timeline, []);
      expect(built.series).toEqual([]);
      expect(built.unknown).toEqual([{ x: 100, y: -3 }]);
    });
  });

  describe('renderAuthorContributions', () => {
    it('hides the section when authorStats is empty', () => {
      const section = document.getElementById('author_contributions_section');
      section.style.display = 'block';
      stats.renderAuthorContributions([]);
      expect(section.style.display).toBe('none');
      stats.renderAuthorContributions(null);
      expect(section.style.display).toBe('none');
    });

    it('renders one row per author with swatch, numbers, active time, share and pastes', () => {
      stats.renderAuthorContributions([{
        uid: 'u1', name: 'Alice', revisions: 3, pastes: 1,
        activeTime: 60000, timeShare: 0.5, firstActive: 0, lastActive: 60000
      }]);
      const section = document.getElementById('author_contributions_section');
      expect(section.style.display).toBe('block');
      const rows = document.querySelectorAll('#author_contributions tbody tr');
      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row.textContent).toContain('Alice');
      expect(row.textContent).toContain('3');
      expect(row.textContent).toContain('00:01:00s'); // msToTime(60000)
      expect(row.textContent).toContain('50%');
      const swatch = row.querySelector('.author-swatch');
      expect(swatch).toBeTruthy();
      // jsdom normalizes style.backgroundColor to rgb(); check the raw attribute instead.
      expect(swatch.getAttribute('style')).toContain(stats.AUTHOR_COLORS[0]);
      const bar = row.querySelector('.share-bar > div');
      expect(bar).toBeTruthy();
      expect(bar.style.width).toBe('50%');
    });

    it('shows a 0% share bar for zero timeShare', () => {
      stats.renderAuthorContributions([{
        uid: 'u1', name: 'Alice', revisions: 2, pastes: 0,
        activeTime: 0, timeShare: 0, firstActive: null, lastActive: null
      }]);
      const row = document.querySelector('#author_contributions tbody tr');
      expect(row.textContent).toContain('0%');
      expect(row.querySelector('.share-bar > div').style.width).toBe('0%');
      expect(row.textContent).toContain('00:00:00s');
    });

    it('HTML-escapes author names in the panel', () => {
      stats.renderAuthorContributions([{
        uid: 'u1', name: '<b>Alice</b>', revisions: 0, pastes: 0,
        activeTime: 0, timeShare: 0, firstActive: null, lastActive: null
      }]);
      const row = document.querySelector('#author_contributions tbody tr');
      expect(row.innerHTML).not.toContain('<b>Alice</b>');
      expect(row.textContent).toContain('<b>Alice</b>'); // escaped text renders literally
    });
  });
});

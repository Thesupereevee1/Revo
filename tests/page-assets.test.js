// ============================================================
// Regression tests: extension HTML pages must only reference
// scripts/CSS that actually exist, and must not load the legacy
// dual data-getter scripts (data-getter-stats.js was removed
// when stats.js took over its rendering role — loading both
// caused double-fetching and two overlapping Rickshaw graphs).
// ============================================================

const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

function localScriptRefs(htmlContent, htmlFile) {
  const refs = [];
  const regex = /<script\s+[^>]*src=["']([^"']+)["'][^>]*>/g;
  let match;
  while ((match = regex.exec(htmlContent)) !== null) {
    // Only local references (skip http(s) and chrome-extension URLs).
    const src = match[1];
    if (/^(https?:|chrome-extension:)/.test(src)) {continue;}
    refs.push(path.join(path.dirname(htmlFile), src));
  }
  return refs;
}

describe('Extension page asset references', () => {
  ['stats.html', 'playback.html'].forEach((page) => {
    it(`${page} references only existing local scripts`, () => {
      const htmlPath = path.join(rootDir, page);
      const htmlContent = fs.readFileSync(htmlPath, 'utf8');
      localScriptRefs(htmlContent, htmlPath).forEach((ref) => {
        expect(fs.existsSync(ref)).toBe(true);
      });
    });
  });

  it('stats.html loads exactly one stats data/render script (src/stats.js only)', () => {
    const htmlContent = fs.readFileSync(path.join(rootDir, 'stats.html'), 'utf8');
    // Legacy duplicate removed: loading both caused double-fetching +
    // two overlapping Rickshaw graphs on #timeline/#positions.
    expect(htmlContent).not.toContain('data-getter-stats.js');
    expect(htmlContent).toContain('src/stats.js');
  });

  it('playback.html keeps its single data-getter.js + src/playback.js pair', () => {
    // 0.01 playback.html loads data-getter.js (revision pre-seed) plus the
    // main playback script — same pair, no duplication.
    const htmlContent = fs.readFileSync(path.join(rootDir, 'playback.html'), 'utf8');
    expect(htmlContent).toContain('data-getter.js');
    expect(htmlContent).toContain('src/playback.js');
  });
});

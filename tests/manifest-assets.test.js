// ============================================================
// Content-script wiring: manifest order + files + build copying
// for the console-inspection additions (changelog.js render.js
// inspect.js).
// ============================================================

const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

function contentScripts() {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  return manifest.content_scripts[0].js;
}

describe('manifest + build content-script wiring', () => {
  it('every content-script path exists on disk', () => {
    contentScripts().forEach((p) => {
      expect({ script: p, exists: fs.existsSync(path.join(rootDir, p)) }).toEqual({ script: p, exists: true });
    });
  });

  it('loads shared modules in order: changelog + render before revo; revo before inspect', () => {
    const js = contentScripts();
    const iChangelog = js.indexOf('src/changelog.js');
    const iRender = js.indexOf('src/render.js');
    const iRevo = js.indexOf('src/revo.js');
    const iInspect = js.indexOf('src/inspect.js');
    expect(iChangelog).toBeGreaterThanOrEqual(0);
    expect(iRender).toBeGreaterThanOrEqual(0);
    expect(iRevo).toBeGreaterThanOrEqual(0);
    expect(iInspect).toBeGreaterThanOrEqual(0);
    expect(iChangelog).toBeLessThan(iRevo);
    expect(iRender).toBeLessThan(iRevo);
    expect(iRevo).toBeLessThan(iInspect);
  });

  it('scripts/build.mjs copies changelog.js + render.js + inspect.js into dist/src', () => {
    const buildSource = fs.readFileSync(path.join(rootDir, 'scripts', 'build.mjs'), 'utf8');
    const match = /const contentScripts = \[([\s\S]*?)\];/.exec(buildSource);
    expect(match).toBeTruthy();
    const listed = match[1].split(',').map(s => s.trim().replace(/['"\s]/g, '')).filter(Boolean);
    ['changelog.js', 'render.js', 'inspect.js'].forEach(f => expect(listed).toContain(f));
  });

  it('inspect.js does not shadow other extensions it promises not to replace', () => {
    expect(contentScripts()).toContain('src/helpers.js');
    expect(contentScripts()).toContain('lib/jquery.js');
  });
});

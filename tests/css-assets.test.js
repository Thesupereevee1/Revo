// ============================================================
// Tests for CSS asset image references
// ============================================================

const fs = require('fs');
const path = require('path');

const cssDir = path.resolve(__dirname, '..', 'css');
const imagesDir = path.resolve(__dirname, '..', 'images');

// Expected image references from progress.css and playback.css
const cssFiles = ['progress.css', 'playback.css'];

describe('CSS asset image references', () => {
  // Parse CSS files for image URL references
  function parseCssImageReferences(cssContent) {
    const references = new Set();
    // Match url("images/..."), url('../images/...'), url("./images/...") and
    // url("chrome-extension://__MSG_@@extension_id__/images/...") (content-script CSS).
    const regex = /url\((['"]?)(?:chrome-extension:\/\/__MSG_@@extension_id__\/)?(?:\.\.\/|\.\/)?images\/([^'"]+)\1\)/g;
    let match;
    while ((match = regex.exec(cssContent)) !== null) {
      references.add(match[2]);
    }
    return references;
  }

  cssFiles.forEach((cssFile) => {
    const cssPath = path.join(cssDir, cssFile);

    it(`should parse ${cssFile} for image references`, () => {
      const cssContent = fs.readFileSync(cssPath, 'utf8');
      const references = parseCssImageReferences(cssContent);
      expect(references.size).toBeGreaterThan(0);
    });
  });

  it('should reference images/ with extension-absolute URLs in content CSS', () => {
    // progress.css is injected into docs.google.com; relative images/... would
    // resolve against the docs URL (404). Original 0.01 uses absolute URLs.
    const progressCss = fs.readFileSync(path.join(cssDir, 'progress.css'), 'utf8');
    const references = parseCssImageReferences(progressCss);
    expect(references.size).toBeGreaterThan(0);
    expect(progressCss).toContain('chrome-extension://__MSG_@@extension_id__/images/');

    // playback.css loads as an extension page stylesheet: relative ../images is fine.
    const playbackCss = fs.readFileSync(path.join(cssDir, 'playback.css'), 'utf8');
    expect(playbackCss).not.toContain('chrome-extension://__MSG_@@extension_id__/');
    parseCssImageReferences(playbackCss).forEach(ref => {
      expect(ref).not.toMatch(/^\.\.\//);
    });
  });

  it('should verify images/ directory exists', () => {
    expect(fs.existsSync(imagesDir)).toBe(true);
  });
});
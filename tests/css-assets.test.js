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
    // Match url("images/...") and url('../images/...') and url("./images/...")
    const regex = /url\((['"]?)(?:\.\.\/|\.\/)?images\/([^'"]+)\1\)/g;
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

  it('should reference images/ directory correctly (not chrome-extension://)', () => {
    cssFiles.forEach((cssFile) => {
      const cssPath = path.join(cssDir, cssFile);
      const cssContent = fs.readFileSync(cssPath, 'utf8');
      // Should NOT contain chrome-extension:// placeholder
      expect(cssContent).not.toContain('chrome-extension://__MSG_@@extension_id__/');
      // Referenced images should use images/ prefix
      const references = parseCssImageReferences(cssContent);
      references.forEach(ref => {
        expect(ref).not.toMatch(/^\.\.\//); // shouldn't have ../ since images/ is at root
      });
    });
  });

  it('should verify images/ directory exists', () => {
    expect(fs.existsSync(imagesDir)).toBe(true);
  });
});
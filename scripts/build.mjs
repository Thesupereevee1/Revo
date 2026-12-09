// ============================================================
// build.mjs — Build script for REVO Chrome Extension
//
// Chrome MV3 service workers do NOT support CommonJS `require`.
// `src/` stays pure CommonJS for Jest/Playwright-Node, but the
// background service worker is BUNDLED with esbuild into a single
// self-contained classic worker `dist/background.js` (no require/
// export). Output is a loadable extension in ./dist/.
// ============================================================

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build as esbuildBuild } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const libDir = path.join(rootDir, 'lib');
const cssDir = path.join(rootDir, 'css');
const distDir = path.join(rootDir, 'dist');
const imagesDir = path.join(rootDir, 'images');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function copy(src, dest) {
  ensureDir(path.dirname(dest));
  if (fs.statSync(src).isDirectory()) fs.cpSync(src, dest, { recursive: true });
  else fs.copyFileSync(src, dest);
}

async function build() {
  console.log('Building REVO extension...');

  if (fs.existsSync(distDir)) fs.rmSync(distDir, { recursive: true });
  ensureDir(distDir);

  // --- Background service worker: bundle CJS graph -> single classic worker ---
  await esbuildBuild({
    entryPoints: [path.join(srcDir, 'background.js')],
    outfile: path.join(distDir, 'background.js'),
    bundle: true,
    format: 'iife',          // classic service worker, no import/export
    platform: 'browser',
    target: ['chrome100'],
    logLevel: 'silent'
  });
  console.log('  ✓ Bundled background service worker (dist/background.js)');

  // --- Content scripts (pure CJS but loaded as classic content scripts;
  //     these files don't `require` at runtime) -> dist/src/ ---
  const contentScripts = [
    'helpers.js', 'revo.js', 'playback.js', 'stats.js',
    'changelog.js', 'render.js', 'inspect.js', 'revo-inspect-bridge.js'
  ];
  for (const file of contentScripts) {
    const srcFile = path.join(srcDir, file);
    if (fs.existsSync(srcFile)) copy(srcFile, path.join(distDir, 'src', file));
  }

  // injected.js must be web-accessible + loaded in page main world
  if (fs.existsSync(path.join(rootDir, 'injected.js'))) {
    copy(path.join(rootDir, 'injected.js'), path.join(distDir, 'injected.js'));
  }

  // Standalone page scripts referenced by playback.html
  // (stats.html's data/rendering role now lives in src/stats.js).
  for (const file of ['data-getter.js']) {
    const srcFile = path.join(rootDir, file);
    if (fs.existsSync(srcFile)) copy(srcFile, path.join(distDir, file));
  }

  // Libraries -> dist/lib/
  for (const file of fs.readdirSync(libDir).filter(f => f.endsWith('.js'))) {
    copy(path.join(libDir, file), path.join(distDir, 'lib', file));
  }

  // CSS -> dist/css/
  for (const file of fs.readdirSync(cssDir).filter(f => f.endsWith('.css'))) {
    copy(path.join(cssDir, file), path.join(distDir, 'css', file));
  }

  // Images -> dist/images/
  if (fs.existsSync(imagesDir)) copy(imagesDir, path.join(distDir, 'images'));
  // jQuery UI theme CSS references `css/images/ui-*`; ship there too.
  if (fs.existsSync(imagesDir)) copy(imagesDir, path.join(distDir, 'css', 'images'));

  // HTML pages
  for (const page of ['playback.html', 'stats.html']) {
    const srcPage = path.join(rootDir, page);
    if (fs.existsSync(srcPage)) copy(srcPage, path.join(distDir, page));
  }

  // --- Manifest for dist: point service worker at bundled classic worker ---
  const originalManifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  const distManifest = { ...originalManifest };
  delete distManifest.scripts;
  delete distManifest.type; // classic service worker (not ESM); package "type" is Node-only

  distManifest.background = { service_worker: 'background.js' }; // no "type":"module" => classic

  fs.writeFileSync(
    path.join(distDir, 'manifest.json'),
    JSON.stringify(distManifest, null, 2) + '\n'
  );

  console.log('\n✓ Build complete! Load ./dist as unpacked extension.');
}

build();

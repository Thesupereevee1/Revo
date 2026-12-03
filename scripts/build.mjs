// ============================================================
// build.mjs — Build script for REVO Chrome Extension
// Modernized from build.sh using Node.js
// ============================================================

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const libDir = path.join(rootDir, 'lib');
const cssDir = path.join(rootDir, 'css');
const distDir = path.join(rootDir, 'dist');
const imagesDir = path.join(rootDir, 'images');

/**
 * Ensure directory exists
 */
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Copy a file or directory
 */
function copy(src, dest) {
  if (fs.statSync(src).isDirectory()) {
    fs.cpSync(src, dest, { recursive: true });
  } else {
    fs.copyFileSync(src, dest);
  }
}

/**
 * Main build function
 */
function build() {
  console.log('Building REVO extension...');
  
  // Clean dist directory
  if (fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true });
  }
  ensureDir(distDir);
  
  // Copy source files
  const sourceFiles = ['helpers.js', 'revo.js', 'playback.js', 'stats.js'];
  for (const file of sourceFiles) {
    const srcFile = path.join(srcDir, file);
    const destFile = path.join(distDir, file);
    if (fs.existsSync(srcFile)) {
      copy(srcFile, destFile);
      console.log(`  ✓ Copied ${file}`);
    }
  }
  
  // Copy library files
  const libFiles = fs.readdirSync(libDir).filter(f => f.endsWith('.js'));
  for (const file of libFiles) {
    copy(path.join(libDir, file), path.join(distDir, file));
  }
  
  // Copy CSS files
  const cssFiles = fs.readdirSync(cssDir).filter(f => f.endsWith('.css'));
  for (const file of cssFiles) {
    copy(path.join(cssDir, file), path.join(distDir, file));
  }
  
  // Copy images
  if (fs.existsSync(imagesDir)) {
    copy(imagesDir, path.join(distDir, 'images'));
  }
  
  // Copy HTML pages
  const htmlPages = ['playback.html', 'stats.html'];
  for (const page of htmlPages) {
    const srcPage = path.join(rootDir, page);
    if (fs.existsSync(srcPage)) {
      copy(srcPage, path.join(distDir, page));
      console.log(`  ✓ Copied ${page}`);
    }
  }
  
  // Generate manifest for dist
  const originalManifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  
  // Remove dev-only fields
  const distManifest = { ...originalManifest };
  delete distManifest.scripts;
  
  // Ensure background points to dist version
  distManifest.background = {
    service_worker: 'src/background.js'
  };
  
  // Write manifest
  fs.writeFileSync(
    path.join(distDir, 'manifest.json'),
    JSON.stringify(distManifest, null, 2) + '\n'
  );
  
  console.log('\n✓ Build complete! Output in ./dist/');
}

build();

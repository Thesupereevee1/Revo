#!/bin/bash

# Create dist directory if it doesn't exist
mkdir -p dist

# Run terser minification
terser revo.js -c -m -o revo.min.js --config-file terser.config.js
terser background.js -c -m -o background.min.js --config-file terser.config.js

# Create new manifest with updated file names
jq '(.content_scripts[0].js[] | select(. == "revo.js")) |= "revo.min.js" | .background.service_worker = "background.min.js"' manifest.json > dist/manifest.json

# Copy minified files to dist
cp revo.min.js background.min.js dist/

# Copy all other files except specified ones
find . -maxdepth 1 -type f \
  ! -name 'revo.js' \
  ! -name 'background.js' \
  ! -name 'terser.config.js' \
  ! -name 'revo.min.js' \
  ! -name 'background.min.js' \
  ! -name 'manifest.json' \
  -exec cp {} dist/ \;

# Copy directories
cp -r images dist/

rm revo.min.js
rm background.min.js
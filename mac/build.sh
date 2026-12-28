#!/bin/sh
set -eu
mkdir -p dist
stage=$(mktemp -d dist/build.XXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/Audiator.app"
bin="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$bin" "$res"
clang -fobjc-arc -framework Cocoa mac/main.m -o "$bin/Audiator"
cp "$(node -p process.execPath)" "$bin/node"
npm run build
cp -R build package.json "$res/"
node_modules/.bin/esbuild src/server/main.ts --bundle --platform=node --packages=external --outfile="$res/index.js"
node - "$res" <<'JS'
const fs = require('node:fs')
for (const [name, pkg] of Object.entries(require('./package-lock.json').packages)) {
  if (name && !pkg.dev && fs.existsSync(name)) {
    fs.cpSync(name, process.argv[2]+'/'+name, {recursive:true})
  }
}
JS
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.audiator.app</string>
<key>CFBundleName</key><string>Audiator</string>
<key>CFBundleExecutable</key><string>Audiator</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>$(node -p 'require("./package.json").version')</string>
<key>NSRemovableVolumesUsageDescription</key><string>Audiator reads and updates MP3 tags on your selected drive.</string>
</dict></plist>
PLIST
codesign --force --sign - "$bin/node"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
rm -rf dist/Audiator.app
mv "$app" dist/

#!/bin/sh
set -eu
[ "$(uname -s)" = Darwin ] || { echo "Build the Mac app on macOS." >&2; exit 1; }
mkdir -p dist
stage=$(mktemp -d dist/build.XXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/Audiator.app"
bin="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$bin" "$res"
clang -fobjc-arc -framework Cocoa -framework WebKit mac/main.m -o "$bin/Audiator"
cp "$(node -p process.execPath)" "$bin/node"
node desktop/stage.cjs "$res"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.audiator.app</string>
<key>CFBundleName</key><string>Audiator</string>
<key>CFBundleExecutable</key><string>Audiator</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$(node -p 'require("./package.json").version')</string>
<key>CFBundleShortVersionString</key><string>$(node -p 'require("./package.json").version')</string>
<key>NSRemovableVolumesUsageDescription</key><string>Audiator reads and updates audio files on your selected drive.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$bin/node"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
rm -rf dist/Audiator.app
mv "$app" dist/

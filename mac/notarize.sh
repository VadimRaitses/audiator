#!/bin/bash
set -euo pipefail
: "${MAC_CERT_BASE64:?}" "${MAC_CERT_PASSWORD:?}" "${APPLE_ID:?}" "${APPLE_TEAM_ID:?}" "${APPLE_APP_PASSWORD:?}" "${RUNNER_TEMP:?}"
umask 077
tmp=$(mktemp -d "$RUNNER_TEMP/audiator.XXXXXX")
keychain="$tmp/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" || true
  rm -rf "$tmp"
}
trap cleanup EXIT
password=$(openssl rand -hex 32)
printf '%s' "$MAC_CERT_BASE64" | base64 -D > "$tmp/cert.p12"
security create-keychain -p "$password" "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$tmp/cert.p12" -k "$keychain" -P "$MAC_CERT_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
identity=$(security find-identity -v -p codesigning "$keychain" | awk -v team="($APPLE_TEAM_ID)" '/Developer ID Application:/ && index($0,team) {print $2}')
[[ "$identity" =~ ^[A-F0-9]{40}$ ]] || { echo "Expected one Developer ID Application identity for this team"; exit 1; }
app=dist/Audiator.app
cat > "$tmp/node.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>com.apple.security.cs.allow-jit</key><true/>
</dict></plist>
PLIST
sign=(codesign --force --timestamp --options runtime --keychain "$keychain" --sign "$identity")
"${sign[@]}" --entitlements "$tmp/node.plist" "$app/Contents/MacOS/node"
"${sign[@]}" "$app"
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/node" -p 'process.version'
ditto -c -k --keepParent "$app" "$tmp/submit.zip"
xcrun notarytool submit "$tmp/submit.zip" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" \
  --password "$APPLE_APP_PASSWORD" --wait --timeout 30m
xcrun stapler staple "$app"
xcrun stapler validate "$app"
spctl --assess --type execute --verbose "$app"
ditto -c -k --keepParent "$app" "dist/Audiator-macOS-$(uname -m).zip"

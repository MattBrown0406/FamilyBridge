#!/bin/sh
# Builds the demo of the app that the website shows on its /demo page.
#   scripts/export-site-demo.sh /path/to/FamilyBridgeApp/public/app-demo
# It is the real app, built for the web in demo-only mode: a sample family held in the visitor's own browser, no
# accounts, no connection to the server. Run it again whenever the app changes, then commit the result in the website.
set -e
OUT="${1:?usage: scripts/export-site-demo.sh <website>/public/app-demo}"
cd "$(dirname "$0")/.."
TMP="$(mktemp -d)"
cp app.json "$TMP/app.json"
# Put app.json back however this ends: the sub-path is only for this build.
trap 'cp "$TMP/app.json" app.json; rm -rf "$TMP"' EXIT
node -e "
const fs = require('fs');
const j = JSON.parse(fs.readFileSync('app.json', 'utf8'));
j.expo.experiments = { ...(j.expo.experiments || {}), baseUrl: '/app-demo' };
fs.writeFileSync('app.json', JSON.stringify(j, null, 2) + '\n');
"
EXPO_PUBLIC_DEMO_ONLY=1 EXPO_PUBLIC_DEMO_SITE=1 EXPO_PUBLIC_SUPABASE_URL= EXPO_PUBLIC_SUPABASE_ANON_KEY= npx expo export --platform web --output-dir "$TMP/export"
node scripts/site-demo-postprocess.mjs "$TMP/export" "$OUT"

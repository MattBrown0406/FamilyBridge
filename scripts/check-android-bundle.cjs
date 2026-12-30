// Inspect the exported Android JavaScript dependency graph. No maps are published.
const fs = require('node:fs');
const path = require('node:path');
const tester = process.argv[2] === '--tester';
const root = tester ? 'dist/phone-test' : 'dist/android';
const sources = new Set();
function visit(map) {
  for (const source of map.sources || []) sources.add(source.replaceAll('\\', '/'));
  for (const section of map.sections || []) visit(section.map);
}
for (const file of fs.readdirSync(root, { recursive: true })) {
  if (file.endsWith('.map')) visit(JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')));
}
for (const module of ['src/lib/purchases.android.ts', 'modules/audio-route/index.android.ts']) {
  if (![...sources].some(source => source.endsWith(module))) throw Error('Missing Android guard ' + module);
}
if (tester) {
  for (const fragment of ['phone-test/Panel.tsx', 'phone-test/billing.ts', 'node_modules/react-native-purchases/']) {
    if (![...sources].some(source => source.includes(fragment))) throw Error('Missing local test dependency ' + fragment);
  }
  console.log('Local Android test graph includes the opt-in panel and checkout client.');
  process.exit(0);
}
for (const source of sources) {
  if (source.includes('phone-test/') || source.endsWith('src/lib/purchases.ts') || source.endsWith('modules/audio-route/index.ts') ||
      source.includes('node_modules/react-native-purchases/')) throw Error('Unexpected Android store or audio dependency ' + source);
}
console.log('Android Metro graph uses the locked billing and audio adapters.');

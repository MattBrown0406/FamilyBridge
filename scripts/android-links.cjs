// Generate Digital Asset Links offline from public Play app-signing fingerprints.
// Accept only SHA-256 fingerprints, never private signing material.
function androidLinks(app, fingerprints) {
  const android = app.expo.android;
  if (android.package !== 'com.familybridgeapp.app') throw Error('Unexpected Android package');
  const endpoints = android.intentFilters.flatMap(filter => {
    if (!filter.autoVerify || filter.action !== 'VIEW' ||
        !filter.category.includes('BROWSABLE') || !filter.category.includes('DEFAULT')) throw Error('Unverified intent filter');
    return filter.data.map(({ scheme, host, pathPrefix }) => scheme + '://' + host + pathPrefix);
  });
  const expected = ['https://familybridgeapp.com/connect/', 'https://familybridgeapp.com/join/'];
  if (JSON.stringify(endpoints.sort()) !== JSON.stringify(expected)) throw Error('Unexpected Android App Link scope');
  const ids = [...new Set(fingerprints.map(item => item.trim().toUpperCase()))];
  if (!ids.length || ids.some(id => !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(id))) {
    throw Error('Supply the public Play app-signing certificate SHA-256 fingerprint, colon separated.');
  }
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: android.package, sha256_cert_fingerprints: ids },
  }];
}
module.exports = { androidLinks };
if (require.main === module) {
  const links = androidLinks(require('../app.json'), process.argv.slice(2));
  process.stdout.write(JSON.stringify(links, null, 2) + '\n');
}

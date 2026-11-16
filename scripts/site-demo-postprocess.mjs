// Packages a web export of the app (demo only) for the website's demo page.
//   node scripts/site-demo-postprocess.mjs <export folder> <site folder>/public/app-demo
// The website serves it as plain files under /app-demo/ and shows it in a frame (see the site's /demo page).
// Three things are changed on the way, all so that any static host serves it as it is:
//   - "_expo" becomes "bundle" and "assets/node_modules" becomes "assets/vendor": some hosts and .gitignore files
//     treat a leading underscore, or a folder called node_modules, specially;
//   - index.html gets a few lines that run before the app: opened as /app-demo/index.html?go=/tools/location, the
//     app starts on that screen (the host knows nothing of the app's own addresses, so the page is always index.html);
//   - the page is marked as not for search engines: it holds a fictional sample family.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [from, to] = process.argv.slice(2);
if (!from || !to || !existsSync(join(from, 'index.html'))) {
  console.error('usage: node scripts/site-demo-postprocess.mjs <export folder> <output folder>');
  process.exit(1);
}
const BASE = '/app-demo';

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const name of readdirSync(from)) {
  // Not part of the demo: the app's own link files, and the export's bookkeeping.
  if (name === '.well-known' || name === 'metadata.json') continue;
  cpSync(join(from, name), join(to, name), { recursive: true });
}
renameSync(join(to, '_expo'), join(to, 'bundle'));
if (existsSync(join(to, 'assets', 'node_modules'))) renameSync(join(to, 'assets', 'node_modules'), join(to, 'assets', 'vendor'));

const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
let scripts = 0;
for (const file of walk(to)) {
  if (!/\.(js|html|css|json)$/.test(file)) continue;
  const before = readFileSync(file, 'utf8');
  const after = before.split('/_expo/').join('/bundle/').split('assets/node_modules/').join('assets/vendor/');
  if (after !== before) writeFileSync(file, after);
  if (file.endsWith('.js')) scripts++;
}

const boot = `<meta name="robots" content="noindex, nofollow" />
    <script>
      // Before the app starts: turn /app-demo/index.html?go=/tools/location into the address the app itself uses.
      (function () {
        try {
          var go = new URLSearchParams(window.location.search).get('go') || '/';
          if (!/^\\/[A-Za-z0-9/()_\\-\\[\\]]*(\\?[a-z]+=[A-Za-z0-9_-]+)?$/.test(go) || go.indexOf('//') !== -1) go = '/';
          window.history.replaceState(null, '', '${BASE}' + go);
        } catch (e) {}
      })();
    </script>`;
const indexPath = join(to, 'index.html');
let html = readFileSync(indexPath, 'utf8');
if (!html.includes('<title>')) throw new Error('index.html has no <title> to place the boot script after');
html = html.replace('<title>FamilyBridge</title>', `<title>FamilyBridge demo</title>\n    ${boot}`);
if (!html.includes('replaceState')) throw new Error('the boot script was not added');
writeFileSync(indexPath, html);

const left = walk(to).filter((f) => /\.(js|html)$/.test(f)).filter((f) => /\/_expo\/|assets\/node_modules\//.test(readFileSync(f, 'utf8')));
if (left.length) throw new Error('old paths remain in: ' + left.join(', '));
const files = walk(to);
console.log(`${files.length} files, ${(files.reduce((n, f) => n + statSync(f).size, 0) / 1e6).toFixed(1)} MB, ${scripts} script(s) -> ${to}`);

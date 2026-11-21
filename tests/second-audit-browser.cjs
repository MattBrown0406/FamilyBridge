// Optional isolated browser gate; export:web first. Never contacts a backend.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright node tests/second-audit-browser.cjs
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve('dist');
const server = http.createServer((req, res) => {
  const requested = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!requested.startsWith(root + path.sep)) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(fs.readFileSync(path.join(root, 'index.html'))); }
  const file = fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : path.join(root, 'index.html');
  const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type }); res.end(fs.readFileSync(file));
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const role of ['family', 'professional', 'admin']) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.goto(origin);
      if (role === 'admin') {
        await page.evaluate(() => localStorage.setItem('familybridge:mode', 'adminDemo'));
        await page.goto(origin + '/admin');
      } else {
        await page.getByText(role === 'family' ? 'As a family' : 'As a professional', { exact: true }).click();
      }
      if (role === 'family') {
        await page.goto(origin + '/tools/insights');
        await page.getByText('Turn off Family Insights', { exact: true }).click();
        await page.getByText('Turn on Family Insights', { exact: true }).first().waitFor();
        await page.goto(origin);
        await page.getByText('Open insights', { exact: true }).waitFor();
        assert.equal(await page.getByText(/Jordan is opening up to Sam/).count(), 0, 'Today must hide cached insights');
      }
      await page.waitForTimeout(500);
      const routes = role === 'family'
        ? ['/', '/chat', '/plan', '/tools', '/tools/appointments', '/tools/medications', '/tools/meetings', '/tools/finances', '/tools/boundaries', '/tools/goals', '/tools/family', '/tools/professionals', '/tools/check-in', '/tools/relapse-plan', '/tools/wins', '/tools/family-meeting', '/tools/care-team', '/tools/drug-tests', '/tools/insights', '/tools/aftercare', '/tools/letters', '/tools/rehearse', '/tools/live-coach', '/tools/subscription']
        : role === 'professional' ? ['/pro', '/pro/inbox', '/pro/assistant', '/pro/practice', '/pro/billing'] : ['/admin'];
      for (const route of routes) {
        const start = errors.length;
        await page.goto(origin + route);
        await page.waitForTimeout(400);
        results.push({ role, route, actual: new URL(page.url()).pathname, errors: errors.slice(start),
          overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          body: (await page.locator('body').innerText()).slice(0, 100) });
      }
      await page.close();
    }
    const failures = results.filter(r => r.errors.length || r.overflow || r.actual !== r.route || !r.body.trim());
    console.log(JSON.stringify({ count: results.length, failures }, null, 2));
    assert.equal(failures.length, 0);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(e => { console.error(e); server.close(); process.exitCode = 1; });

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
        const tap = text => page.getByText(text, { exact: true }).first().click({ timeout: 8000 });
        await tap('Present a demo family');
        await tap('Lee · Provider');
        await tap('Questions for the team');
        await page.getByText('What should we bring on visiting day?', { exact: true }).waitFor();
        await page.locator('textarea').last().fill('Demo staff reply');
        await tap('Send response');
        await tap('Dana · Parent');
        await tap('Questions for the team');
        await page.getByText(/Demo staff reply/).first().waitFor();
        await tap('Jordan · Recovery');
        await tap('Questions for the team');
        assert.equal(await page.getByText(/Demo staff reply/).count(), 0);
        await tap('Reset demo');
        await tap('Questions for the team');
        assert.equal(await page.getByText(/Demo staff reply/).count(), 0);
        await tap('Exit demo');
      } else {
        await page.getByText(role === 'family' ? 'As a family' : 'As a professional', { exact: true }).click();
      }
      if (role === 'family') {
        await page.goto(origin + '/tools/boundaries');
        await page.getByText('Propose a boundary', {exact:true}).first().click();
        await page.getByText(/Have I enabled the addiction/).waitFor({timeout:8000});
        await page.getByText(/Have I been harmed by the addiction/).waitFor({timeout:8000});
        const changeQuestion = page.getByText(/What do I have to change to avoid enabling/);
        assert.equal(await changeQuestion.count(), 0);
        for (const index of [0, 1]) {
          const choices = page.getByRole('radiogroup').filter({hasText: 'Unsure'}).nth(index);
          await choices.getByText('Yes', {exact:true}).click({timeout:8000});
          await changeQuestion.waitFor({timeout:8000});
          await choices.getByText('No', {exact:true}).click();
          await changeQuestion.waitFor({state:'hidden',timeout:8000});
        }
        await page.getByText(/including paying rent or bills directly/).first().click();
        assert.ok(await page.locator('input,textarea').evaluateAll(fields => fields.some(f => f.value.includes('including paying rent or bills directly'))));
        await page.goto(origin + '/tools/support-center');
        const clickSupport = text => page.getByText(text, {exact:true}).first().click({timeout:8000});
        await clickSupport('Push settings');
        await clickSupport('Save preferences');
        await page.getByText('Saved for this preview', {exact:true}).waitFor();
        await page.getByText('Support center', {exact:true}).last().click();
        await clickSupport('Recovery roadmap');
        await clickSupport('In treatment');
        await clickSupport('Save');
        await page.getByText('You · Only you',{exact:true}).waitFor({timeout:8000});
        const partner = (text) => page.getByText(text, {exact:true});
        await page.goto(origin + '/tools/partner-programs');
        await partner('Accept alumni invitation').click();
        await partner('Invitation accepted').waitFor();
        await partner('Academy').click();
        await partner('Mark lesson complete').click();
        await partner('Completed').waitFor();
        await partner('Summit Treatment Center').first().click();
        await partner('Alumni booking').click();
        await partner('Book this time').click();
        await partner('Book this time').click();
        await partner('Cancel time').waitFor();
        await partner('Cancel time').click();
        await partner('Cancel time').click();
        await partner('No upcoming times').waitFor();
        await page.goto(origin + '/tools/insights');
        const headline = /Jordan told Sam about stress/;
        await page.getByText(headline).first().waitFor();
        await page.getByText('Turn off Family Insights', { exact: true }).click();
        await page.getByText('Turn on Family Insights', { exact: true }).first().waitFor();
        await page.reload();
        await page.getByText('Turn on Family Insights', { exact: true }).first().waitFor();
        assert.equal(await page.getByText(headline).count(), 0, 'Insights must stay off after reload');
        await page.goto(origin);
        await page.getByText('The Carter Family', { exact: true }).first().waitFor();
        assert.equal(await page.getByText(headline).count(), 0, 'Today must hide cached insights');
        const exact = text => page.getByText(text, { exact: true }).first();
        // Walk the actual Plan entry and all five programs. Switch only the seeded demo persona.
        const programs = origin + '/tools/family-programs?view=';
        const asDemo = async name => {
          await page.evaluate(name => {
            const family = JSON.parse(localStorage.getItem('familybridge:v1'));
            family.currentMemberId = family.members.find(m => m.name === name).id;
            localStorage.setItem('familybridge:v1', JSON.stringify(family));
          }, name);
        };
        await page.goto(origin + '/plan');
        await exact('Family programs').click();
        await exact('Seven-Day Family Reset').click();
        await exact('Money requests').click();
        await exact('Complete day 1').click();
        await page.locator('textarea').fill('Private demo reflection');
        for (let day = 2; day <= 7; day++) await exact('Complete day ' + day).click();
        await exact('Your next 30 days').waitFor();
        await exact('Mark complete').click();
        await page.reload();
        await exact('Completed · Undo').waitFor();
        await exact('Private demo reflection').waitFor();
        await page.goto(programs + 'transitions');
        await exact('First 72 hours home').click();
        await exact('Mark complete').click();
        await exact('Completed · Undo').waitFor();
        await page.goto(programs + 'simulator');
        await exact('Use our pact for this round').click();
        await exact('Use our pact response above').click();
        await exact('Submit my first answer').click();
        await exact('Responses so far · 1').waitFor();
        await page.goto(programs + 'caregiver');
        await exact('Every day').waitFor();
        for (const option of await page.getByText('Every day', { exact: true }).all()) await option.click();
        await exact('Save my total privately').click();
        await page.getByText(/Saved today .*9\/9/).waitFor();
        await exact('Post request to helpers').click();
        await exact('Waiting for a volunteer').waitFor();
        await asDemo('Mike');
        await page.reload();
        await exact('I can cover this').click();
        await exact('Covered by Mike').waitFor();
        assert.equal(await page.getByText(/Saved today/).count(), 0);
        await page.goto(programs + 'simulator');
        await exact('Use our pact for this round').click();
        await exact('Send the cash immediately').click();
        await exact('Submit my first answer').click();
        await exact('Responses so far · 2').waitFor();
        await page.getByText('Support this response', { exact: true }).last().click();
        await exact('I support this').waitFor();
        await asDemo('Dana');
        await page.reload();
        await exact('Use our pact for this round').click();
        await page.getByText('Support this response', { exact: true }).last().click();
        await exact('Everyone who answered supports this').waitFor();
        await page.goto(programs + 'impact');
        await exact('Month so far').click();
        await exact('9/9').waitFor();
        await exact('Three next steps').waitFor();

        await page.goto(origin + '/tools/check-in');
        await exact('exercise').click();
        await page.locator('textarea').fill('Demo check-in audit');
        await exact('Save check-in').click();
        await exact('Saved ✓').waitFor();
        await page.reload();
        await exact('Update check-in').waitFor();
        assert.equal(await page.locator('textarea').inputValue(), 'Demo check-in audit');

        await page.goto(origin + '/tools/aftercare');
        await exact('Paste text').click();
        await page.locator('textarea').fill('Demo plan for follow-up with the care team and meetings each week.');
        await exact('Read this').click();
        await page.getByText(/^Add \d+ items? to our plan$/).click();
        await page.getByText(/^Added \d+ items? to your plan$/).waitFor();
        await exact('Appointments').click();
        const followUp = page.getByText('Psychiatry follow-up', { exact: true });
        await followUp.first().waitFor();
        await page.reload();
        await followUp.first().waitFor();
        assert.equal(await followUp.count(), 1, 'One import should create one follow-up');

        await page.goto(origin + '/tools/finances');
        await exact('of $600 suggested limit').waitFor();
        await exact('Money rules').click();
        await page.getByLabel(/^Proof required for bills/).click();
        await exact('Save').click();
        await exact('of $600 limit').waitFor();
        await page.reload();
        await exact('of $600 limit').waitFor();
        await exact('Request timeline').click();
        await exact('Request submitted · Jordan').waitFor();
        await page.getByText(/Resolve the earlier .* receipt/).first().waitFor();
        await page.goto(origin + '/tools/device');
        await exact('No changes waiting').waitFor();
        await page.getByLabel('Private previews').click();
        await exact('Open FamilyBridge to see an update.').waitFor();
        await page.reload();
        await exact('Open FamilyBridge to see an update.').waitFor();

        await page.goto(origin + '/tools/professional/demo-org-harbor');
        await exact('Privacy').click();
        await exact('Preview what Harbor Recovery can see').click();
        await page.getByText(/^Appointments · \d+$/).click();
        await page.getByText(/Psychiatry follow-up/).first().waitFor();
        await exact('Close preview').click();

        await page.goto(origin + '/tools/appointments');
        await exact('Add appointment').click();
        await page.getByPlaceholder('Therapy', { exact: true }).fill('Weekly demo visit');
        await exact('Weekly').click();
        await exact('Save').click();
        const series = page.getByText('Weekly demo visit', { exact: true });
        await series.nth(3).waitFor();
        assert.equal(await series.count(), 4);
        await exact('Reschedule').click();
        await exact('Move visit').click();
        await page.getByText(/^Moved to /).first().waitFor();
        await page.reload();
        await page.getByText(/^Originally /).first().waitFor();
        assert.equal(await page.getByText(/^Moved to /).count(), 1);

        assert.deepEqual(errors, [], 'Family workflows must finish without uncaught errors');
      }
      if (role === 'professional') {
        const exact = text => page.getByText(text, {exact:true});
        await page.goto(origin + '/pro/programs');
        await exact('Meetings').click();
        await exact('Host a workshop').waitFor();
        await page.getByLabel('Title', {exact:true}).fill('Family weekend');
        await page.getByLabel('Paste the meeting link', {exact:true}).fill('https://us02web.zoom.us/j/123456789');
        await exact('Schedule').click();
        await exact('Join via Zoom').waitFor();
        const download = page.waitForEvent('download');
        await exact('Download calendar invite').click();
        const ics = fs.readFileSync(await (await download).path(),'utf8');
        assert.match(ics,/SUMMARY:Appointment/);
        assert.match(ics,/URL:https:\/\/us02web.zoom.us/);
        assert.doesNotMatch(ics,/Family weekend/);
        await exact('Alumni booking').click();
        await exact('Rachel M. · Off').click();
        await exact('Your availability').waitFor();
        assert.deepEqual(errors, [], 'Professional programs');
      }
      await page.waitForTimeout(500);
      const routes = role === 'family'
        ? ['/', '/chat', '/plan', '/life', '/talk', '/help', '/coach', '/tools',
            ...fs.readdirSync('app/tools').filter(name => name.endsWith('.tsx')).map(name => '/tools/' + name.slice(0, -4))]
        : role === 'professional' ? ['/pro', '/pro/inbox', '/pro/assistant', '/pro/practice', '/pro/support', '/pro/programs', '/pro/billing'] : ['/admin'];
      for (const route of routes) {
        const start = errors.length;
        await page.goto(origin + route);
        // On a busy runner the first render or the legacy Tools redirect can
        // take longer than a fixed delay. Check layout after the fonts load.
        const expected = route === '/tools' ? '/life' : route;
        await page.waitForFunction(path => location.pathname === path && document.body.innerText.trim().length > 0,
          expected, { timeout: 10000 });
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => resolve()))));
        results.push({ role, route, actual: new URL(page.url()).pathname, errors: errors.slice(start),
          overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          body: (await page.locator('body').innerText()).slice(0, 100) });
      }
      await page.close();
    }
    const failures = results.filter(r => r.errors.length || r.overflow || r.actual !== (r.route === '/tools' ? '/life' : r.route) || !r.body.trim());
    console.log(JSON.stringify({ count: results.length, failures }, null, 2));
    assert.equal(failures.length, 0);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(e => { console.error(e); server.close(); process.exitCode = 1; });

// December 2 (round 2): with Easy view's bigger text and Spanish's longer tags, rows of "words + a tag" gave the
// words only what the tag left. "$85" read "$8 / 5" on a money request, a naloxone kit's place was one letter to a
// line on the Help tab, and on an iPhone SE (320 wide) it happened without Easy view too. The words now ask for room
// first (TextCol) in a row that wraps (Row wrap), and a tag wider than its line wraps its own words.
// Also here: what that audit found beside it (words in the address bar, tools written for relatives shown to the
// person in recovery, two dates for one money request).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const src = (p: string) => readFileSync(p, 'utf8');
const json = (p: string) => JSON.parse(src(p));

test('the words in a row keep a minimum room that grows with Easy view', async () => {
  const { textColumnBasis, TEXT_COLUMN_MIN, TEXT_COLUMN_LEAD, EASY_SCALE } = await import('../src/lib/easyView');
  assert.equal(textColumnBasis(undefined, 1), TEXT_COLUMN_MIN);
  assert.equal(textColumnBasis(undefined, EASY_SCALE), Math.round(TEXT_COLUMN_MIN * EASY_SCALE));
  assert.equal(textColumnBasis(160, 1.25), 200);
  // Never smaller than asked (a scale under 1 is not a thing), and a bad `min` falls back to the usual one.
  assert.equal(textColumnBasis(160, 0.5), 160);
  assert.equal(textColumnBasis(0, 1), TEXT_COLUMN_MIN);
  assert.equal(textColumnBasis(Number.NaN, 1), TEXT_COLUMN_MIN);
  // On an iPhone SE in Easy view (320 wide: 256 inside a card) the words, an avatar and a long Spanish tag (about 190
  // wide) can't share a line, so the tag has to be able to wrap: the room asked for must still fit the card itself.
  assert.ok(textColumnBasis(undefined, EASY_SCALE) + TEXT_COLUMN_LEAD <= 256);
  // Room for a money amount in a heading at Easy view's size ("$1,234.56" at 22.5pt bold is about 115 wide).
  assert.ok(textColumnBasis(undefined, EASY_SCALE) >= 115);
});

test('shared pieces: Row can wrap, TextCol asks for room, and a Pill or Button wider than its line wraps its own words', () => {
  const ui = src('src/components/ui.tsx');
  assert.match(ui, /export function Row\(\{ children, style, wrap \}/);
  assert.match(ui, /wrap && s\.rowWrap/);
  assert.match(ui, /rowWrap: \{ flexWrap: 'wrap', rowGap: space\(1\.5\) \}/);
  assert.match(ui, /export function TextCol\(/);
  assert.match(ui, /flexGrow: 1, flexShrink: 1, flexBasis: basis, minWidth: 0/);
  assert.match(ui, /const basis = textColumnBasis\(min, scale\) \+ \(row \? TEXT_COLUMN_LEAD : 0\)/);
  // The tag itself no longer shrinks for what is beside it (round 4: it was squeezed narrower than its own word, see
  // r4-ui.test.ts); it is still never wider than its line, where its words wrap.
  assert.match(ui, /pill: \{[^}]*alignSelf: 'flex-start', maxWidth: '100%' \}/);
  assert.match(ui, /pillText: \{[^}]*flexShrink: 1 \}/);
  assert.match(ui, /btn: \{[^}]*maxWidth: '100%' \}/);
  assert.match(ui, /btnText: \{[^}]*flexShrink: 1, textAlign: 'center' \}/);
});

/** Every screen a family sees (Easy view is theirs alone; a practice's hub and the admin's have their own layouts). */
const familyScreens = (): string[] => {
  const skip = ['app/admin', 'app/pro', 'src/components/admin', 'src/components/pro', 'src/components/reports', 'src/components/intake'];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (skip.some((x) => p.startsWith(x))) continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.tsx') && p !== 'src/components/ui.tsx') out.push(p);
    }
  };
  walk('app');
  walk('src/components');
  return out;
};

test('no tag sits beside a plain flex: 1 column in a row that cannot wrap (family screens)', () => {
  const indent = (l: string) => l.length - l.trimStart().length;
  const found: string[] = [];
  let pills = 0;
  for (const file of familyScreens()) {
    const lines = src(file).split('\n');
    lines.forEach((line, i) => {
      const s = line.trim();
      if (!(s.startsWith('<Pill') || /^\{[^<]*(\?|&&) <Pill/.test(s))) return;
      pills++;
      const at = indent(line);
      // The element this tag is a child of: the nearest line above that opens one, further out.
      let j = i - 1;
      while (j >= 0 && !(indent(lines[j]) < at && lines[j].trim().startsWith('<'))) j--;
      if (j < 0) return;
      const parent = lines[j].trim();
      const isRow = parent.startsWith('<Row') || parent.includes("flexDirection: 'row'");
      if (!isRow || /^<Row wrap\b/.test(parent) || parent.includes('flexWrap')) return;
      // Its earlier siblings: one that takes "what is left" (flex: 1) is the column that got crushed.
      for (let k = j + 1; k < i; k++) {
        if (indent(lines[k]) === at && lines[k].trim().startsWith('<') && lines[k].includes('flex: 1')) found.push(`${file}:${i + 1} (beside line ${k + 1})`);
      }
    });
  }
  assert.ok(pills > 60, `the check still reads the screens (${pills} tags seen)`);
  assert.deepEqual(found, [], 'use <Row wrap> with <TextCol> for the words');
});

test('the rows the audit found crushed: each wraps, and its words are a TextCol', () => {
  // Money request: the amount and the name.
  assert.match(src('app/tools/finances.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<TextCol row>\s*<Avatar member=\{who\} \/>/);
  // Where the naloxone is (Help tab, Crisis & safety, Right now).
  assert.match(src('src/components/safety/SafetyBits.tsx'), /<Row wrap key=\{k\.id\} style=\{\{ alignItems: 'flex-start' \}\}>[\s\S]{0,260}<TextCol style=\{\{ gap: 2 \}\}>\s*<Body style=\{\{ fontWeight: '700' \}\}>\{k\.location/);
  // A medication's name beside its refill tag.
  assert.match(src('app/tools/medications.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between', alignItems: 'flex-start' \}\}>\s*<TextCol row>\s*<Avatar member=\{owner\} size=\{30\} \/>/);
  // The alignment score on Our plan and on its own screen (a score, not a Pill, on the right).
  assert.match(src('app/(tabs)/plan.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between', alignItems: 'flex-start' \}\}>\s*<TextCol style=\{\{ gap: 2 \}\}>\s*<Label>\{t\('hub\.alignment'\)\}<\/Label>/);
  assert.match(src('app/tools/alignment.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between', alignItems: 'flex-start' \}\}>\s*<TextCol style=\{\{ gap: 2 \}\}>\s*<Label>\{t\('map\.score'\)\}<\/Label>/);
  // Care team: the name beside the phone number and its call button.
  assert.match(src('app/tools/care-team.tsx'), /<Row wrap>\s*<TextCol row>\s*<Avatar member=\{\{ id: c\.id/);
  // The trust ladder, a family member's card, a hub card ("What's going on") and a recent ask.
  assert.match(src('app/tools/trust.tsx'), /<Row wrap style=\{\{ alignItems: 'flex-start' \}\}>[\s\S]{0,260}<TextCol style=\{\{ gap: 2 \}\}>\s*<H2 style=\{\{ fontSize: 16 \}\}>\{x\.title\}<\/H2>/);
  assert.match(src('app/tools/family.tsx'), /flexDirection: 'row', flexWrap: 'wrap', rowGap: 6,[^\n]*\n\s*<Avatar member=\{m\} size=\{40\} \/>\s*<TextCol>/);
  assert.match(src('src/components/hubs/HubParts.tsx'), /flexDirection: 'row', flexWrap: 'wrap', rowGap: 6,[\s\S]{0,300}<TextCol style=\{\{ gap: 2 \}\}>\s*<Body style=\{\{ fontWeight: '800' \}\}>\{title\}<\/Body>/);
  assert.match(src('app/tools/ask.tsx'), /flexDirection: 'row', flexWrap: 'wrap', rowGap: 6,[\s\S]{0,400}<TextCol style=\{\{ gap: 2 \}\}>/);
  // The Coach's three ways in: the third goes below on a narrow phone; the family meeting's two timer buttons wrap.
  assert.match(src('app/(tabs)/coach.tsx'), /modes: \{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 \}/);
  assert.match(src('app/(tabs)/coach.tsx'), /mode: \{ flexGrow: 1, flexShrink: 1, flexBasis: 104,/);
  assert.match(src('app/tools/meeting-run.tsx'), /<Row wrap style=\{\{ justifyContent: 'center' \}\}>\s*<Button small kind="secondary" icon="play"/);
  // Crisis lines in Easy view on a narrow phone: the arrow gives its room to the words.
  assert.match(src('app/tools/crisis.tsx'), /const tight = z > 1 && width < 360;/);
  assert.match(src('app/tools/crisis.tsx'), /\{tight \? null : <Ionicons name="chevron-forward" size=\{20\} color="#fff" \/>\}/);
});

test('a question for the Coach travels under a one-time token: no words in the address bar', async () => {
  // "What's happening right now?" and the first step used to put the sentence itself in the link
  // (/coach?ask=This is happening right now: Jordan is using again…): the loved one's name and the situation, in the
  // address bar and the browser's history.
  assert.match(src('app/tools/right-now.tsx'), /params: \{ ask: carryText\(t\('rightNow\.coachAsk', \{ situation: label\(sel\) \}\)\) \}/);
  assert.match(src('src/components/FirstStepCard.tsx'), /params: \{ ask: carryText\(t\(`firstStep\.ask\.\$\{step\.ask\}`\)\) \}/);
  // Nowhere else either: every words-carrying param (ask, send, reword, topic) is a token made by talk.ts.
  for (const file of [...familyScreens(), 'src/components/ui.tsx']) {
    for (const m of src(file).matchAll(/\b(ask|send|reword|topic): ([^,}]+)/g)) {
      if (!/params: \{[^}]*$/.test(src(file).slice(0, m.index).split('\n').pop() ?? '')) continue;
      assert.match(m[2], /^(carryText|armAutoSend)\(/, `${file}: ${m[0]}`);
    }
  }
  const coach = src('app/(tabs)/coach.tsx');
  assert.match(coach, /const q = takeCarried\(params\.ask\);\s*clearParams\(\['ask'\]\);\s*if \(q\) setText\(clip\(q, 1500\)\);/);
  assert.doesNotMatch(coach, /setText\(clip\(params\.ask/);
  // The token gives its words once, and a link from outside (a made-up token, or the words themselves) gives nothing.
  const { carryText, takeCarried, armAutoSend, takeAutoSend } = await import('../src/lib/talk');
  const token = carryText('This is happening right now: Jordan is using again. What should I do and say?');
  assert.doesNotMatch(token, /Jordan|using|\s/);
  assert.equal(takeCarried('This is happening right now'), null);
  assert.equal(takeAutoSend(token), null, 'a token for looking at never makes the Coach send');
  assert.equal(takeCarried(token), 'This is happening right now: Jordan is using again. What should I do and say?');
  assert.equal(takeCarried(token), null);
  assert.equal(takeCarried(armAutoSend('x')), null);
});

test('the Coach takes a used token out of its own address, also when opened from a tool\'s screen', () => {
  // router.setParams goes to whichever route is in front: opened from Plan a talk (a screen outside the tabs), the
  // Coach's tab was not in front yet and /coach?send=<token> stayed in the address bar.
  const coach = src('app/(tabs)/coach.tsx');
  assert.match(coach, /const navigation = useNavigation\(\);/);
  assert.match(coach, /const clearParams = \(names: \('reword' \| 'ask' \| 'send'\)\[\]\) => ownParams\(navigation\)\(Object\.fromEntries\(names\.map\(\(n\) => \[n, undefined\]\)\)\);/);
  assert.doesNotMatch(coach, /router\.setParams\(/);
  assert.match(coach, /const q = takeAutoSend\(params\.send\);\s*clearParams\(\['send', 'ask'\]\);/);
  assert.match(coach, /const words = takeCarried\(params\.reword\);\s*clearParams\(\['reword'\]\);/);
  assert.match(src('src/lib/linkAddress.ts'), /export const ownParams = \(navigation: unknown\) => \(params: Record<string, undefined>\): void =>/);
});

test('the person in recovery: no relatives\' support tool on their list, and Talk says what they get', async () => {
  const { TOOLS, toolsFor } = await import('../src/data/tools');
  const { lifeView, talkFlow, liveWays } = await import('../src/lib/hubs');
  assert.equal(TOOLS.find((x) => x.key === 'support')?.helpersOnly, true);
  for (const stage of [undefined, 'active', 'treatment', 'recovery'] as const) {
    assert.ok(!toolsFor('recovery', stage, true).shown.some((x) => x.key === 'support'), `${stage}`);
    assert.ok(toolsFor('parent', stage, true).shown.some((x) => x.key === 'support'), `a parent still has it (${stage})`);
    const life = lifeView('recovery', stage);
    assert.ok(![...life.first, ...life.rest].includes('support'), `Life (${stage})`);
  }
  // Opened anyway (an old link): their own way to a meeting and the crisis lines, not the groups for relatives.
  const support = src('app/tools/support.tsx');
  assert.match(support, /const mine = me\.role === 'recovery';/);
  assert.match(support, /t\(mine \? 'support\.introMine' : 'support\.intro'\)/);
  assert.match(support, /\{mine \? <Button kind="secondary" icon="search" title=\{t\('support\.findMeeting'\)\} onPress=\{\(\) => router\.push\('\/tools\/meeting-finder'\)\} \/> : null\}/);
  assert.match(support, /\{mine \? null : \(\s*<Section title=\{t\('support\.groups'\)\}>/);
  // Talk: they get Live Coaching (in person, on the phone) and the Coach; the words no longer promise the helpers' flow.
  assert.deepEqual(talkFlow('recovery', 'recovery').steps.map((s) => [s.step, s.items]), [['during', ['liveCoach']]]);
  assert.deepEqual(liveWays('recovery').map((w) => w.key), ['inPerson', 'phone']);
  const talk = src('app/(tabs)/talk.tsx');
  assert.match(talk, /t\(mine \? 'talk\.introMine' : 'talk\.intro'\)/);
  assert.match(talk, /t\(mine && step === 'during' \? 'talk\.steps\.during\.subMine' : `talk\.steps\.\$\{step\}\.sub`\)/);
  assert.match(talk, /me\.role === 'recovery' \? t\('talk\.live\.blurbMine'\) : tt\('items\.liveCoach\.blurb'\)/);
  for (const lng of ['en', 'es']) {
    const hubs = json(`src/locales/${lng}/hubs.json`).talk;
    const together = json(`src/locales/${lng}/together.json`).support;
    for (const text of [hubs.introMine, hubs.steps.during.subMine, hubs.live.blurbMine, together.introMine, together.findMeeting]) assert.ok(typeof text === 'string' && text.length > 5, lng);
    // What they don't get is not promised: no planning, looking back, or checking a message (by text).
    assert.doesNotMatch(`${hubs.introMine} ${hubs.steps.during.subMine} ${hubs.live.blurbMine}`, /text|message|look back|get ready|mensaje|prepárate|mira cómo/i, lng);
  }
});

test('a money lock names the request by the day History lists it under (the day it was asked)', () => {
  const s = src('app/tools/finances.tsx');
  // It used the day the request was approved: asked Dec 1 and approved Dec 2 read "the $60 fuel from Dec 2", a request
  // nobody could find in History (which shows Dec 1).
  assert.match(s, /const lockValues = \(r: FinanceRequest\) => \(\{[^\n]*date: onDay\(r\.createdAt\),/);
  assert.match(s, /\{r\.purpose\} · \{member\(r\.requesterId\)\?\.name\} · \{relTime\(r\.createdAt\)\}/, 'History: the same day');
});

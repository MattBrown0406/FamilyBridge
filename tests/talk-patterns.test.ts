// Plan a talk / How did it go? and patterns across the family (November 20).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const NOW = Date.UTC(2026, 10, 20, 18);
const iso = (daysAgo: number, h = 0) => new Date(NOW - daysAgo * 864e5 + h * 36e5).toISOString();
const day = (daysAgo: number) => new Date(NOW - daysAgo * 864e5).toISOString().slice(0, 10);
const P = loadModule('src/lib/familyPatterns.ts', {});
const helpers = ['mom', 'dad', 'sis'];

test('asked around a "no": someone else asked for the same thing within three days; not for "yes", other kinds, or later', () => {
  const asks = [
    { id: 'a1', memberId: 'dad', kind: 'money', note: '', response: 'holding', createdAt: iso(5) },
    { id: 'a2', memberId: 'mom', kind: 'money', note: '', response: 'holding', createdAt: iso(5, 20) },
    { id: 'a3', memberId: 'sis', kind: 'ride', note: '', response: 'holding', createdAt: iso(4) },
    { id: 'a4', memberId: 'dad', kind: 'money', note: '', response: 'yes', createdAt: iso(2) },
    { id: 'a5', memberId: 'jordan', kind: 'money', note: '', response: 'holding', createdAt: iso(1) },
  ];
  const r = P.familyPatterns({ asks, helperIds: helpers }, NOW);
  assert.deepEqual(r.filter((x: any) => x.kind === 'askedAround').map((x: any) => [x.askKind, x.firstId, x.secondId, x.hours, x.times]), [['money', 'mom', 'dad', 52, 2]]); // the latest of two: Mom said no, then Dad was asked
  // 4 days later is not "around" the no; "yes" first isn't a no; asks older than 30 days don't count.
  assert.deepEqual(P.familyPatterns({ asks: [asks[0], { ...asks[1], createdAt: iso(1) }], helperIds: helpers }, NOW), []);
  assert.deepEqual(P.familyPatterns({ asks: [{ ...asks[0], response: 'yes' }, asks[1]], helperIds: helpers }, NOW), []);
  assert.deepEqual(P.familyPatterns({ asks: asks.slice(0, 2).map((a) => ({ ...a, createdAt: iso(40) })), helperIds: helpers }, NOW), []);
});

test('a sign noticed by two or more helpers this week (case-insensitive); not one helper twice, not self-reports or older', () => {
  const o = (id: string, memberId: string, sign: string, daysAgo: number, selfReport = false) => ({ id, memberId, sign, note: '', selfReport, createdAt: iso(daysAgo) });
  const r = P.familyPatterns({ observations: [o('1', 'mom', 'Isolating', 1), o('2', 'dad', 'isolating ', 2), o('3', 'mom', 'Not sleeping', 1), o('4', 'mom', 'not sleeping', 3), o('5', 'jordan', 'Not sleeping', 1, true), o('6', 'sis', 'Asking for cash', 9), o('7', 'dad', 'Asking for cash', 1)], helperIds: helpers }, NOW);
  assert.deepEqual(r.map((x: any) => [x.kind, x.sign, x.memberIds.sort()]), [['sharedSign', 'Isolating', ['dad', 'mom']]]);
});

test('help brought up in the last two weeks; and which kind of talk goes calmly (only with enough talks and a real gap)', () => {
  const c = (id: string, memberId: string, d: number, channel: string, theirMood: string, helpMentioned = false) => ({ id, memberId, day: day(d), channel, theirMood, helpMentioned, summary: '', source: 'manual' });
  const talks = [
    c('1', 'mom', 1, 'in_person', 'calm', true), c('2', 'dad', 3, 'in_person', 'receptive'), c('3', 'mom', 6, 'in_person', 'remorseful'),
    c('4', 'mom', 2, 'text', 'angry'), c('5', 'dad', 8, 'text', 'defensive'), c('6', 'sis', 20, 'phone', 'calm', true), c('7', 'mom', 30, 'phone', 'calm', true),
  ];
  const r = P.familyPatterns({ conversations: talks, helperIds: helpers }, NOW);
  assert.deepEqual(r.find((x: any) => x.kind === 'helpMentioned'), { kind: 'helpMentioned', times: 1, lastDay: day(1) });
  assert.deepEqual(r.find((x: any) => x.kind === 'calmerBy' && x.by === 'channel'), { kind: 'calmerBy', by: 'channel', best: 'in_person', bestCalm: 3, bestOf: 3, worst: 'text', worstCalm: 0, worstOf: 2 });
  // One text talk only: nothing to compare it with.
  assert.equal(P.familyPatterns({ conversations: talks.slice(0, 4), helperIds: helpers }, NOW).some((x: any) => x.kind === 'calmerBy' && x.by === 'channel'), false);
});

test('the Coach gets the plan and the debrief in the person\'s words; Live Coaching gets the goal', () => {
  const en = JSON.parse(readFileSync('src/locales/en/talk.json', 'utf8'));
  const ins = JSON.parse(readFileSync('src/locales/en/insights.json', 'utf8'));
  const get = (o: any, k: string) => k.split('.').reduce((x, p) => x?.[p], o);
  const t: any = (key: string, v: Record<string, any> = {}) => {
    const [ns, k] = key.includes(':') ? key.split(':') : ['talk', key];
    const s = get(ns === 'insights' ? ins : en, k);
    return String(s).replace(/\{\{(\w+)\}\}/g, (_m, n) => String(v[n] ?? ''));
  };
  const store: Record<string, string> = {};
  const T = loadModule('src/lib/talk.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async (k: string) => store[k] ?? null, setItem: async (k: string, v: string) => { store[k] = v; }, removeItem: async (k: string) => { delete store[k]; } } },
    '@/lib/limits': { clip: (s: string, n: number) => s.slice(0, n) },
  });
  const plan = { familyId: 'f', talkingTo: 'j', topic: 'Rent money again', goal: 'money', worry: 'He says we never helped', at: NOW };
  const q = T.planQuestion(t, plan, 'Jordan (son)');
  assert.match(q, /^Help me plan a talk with Jordan \(son\)\. It's about: Rent money again\. What I want from it: Say no to money\. I'm worried they'll say or do: He says we never helped\./);
  assert.equal(T.planForLive(t, plan), "Say no to money (Rent money again) I'm worried they'll say or do: He says we never helped.");
  const d = T.debriefQuestion(t, { who: 'Jordan (son)', channel: 'phone', mood: 'defensive', help: true, story: 'He yelled, I stayed calm' }, plan);
  // The request and the plan come first, the story last (a long story is cut in the middle, never the question).
  assert.match(d, /^I just talked with Jordan \(son\) \(on the phone\)\. They seemed defensive\. They brought up getting help\. My plan going in was: Say no to money.* What did I do well.*\? Here's what happened: He yelled, I stayed calm\.$/);
  const long = T.debriefQuestion(t, { who: 'J', channel: 'phone', mood: 'calm', help: false, story: `START ${'word '.repeat(1200)}END` }, plan);
  assert.ok(Array.from(long).length <= 3000 && long.includes('What did I do well') && long.includes('START') && long.includes('END'), 'a long story keeps the question, its start and its end');
  return (async () => {
    await T.saveTalkPlan('u1', plan);
    assert.equal((await T.readTalkPlan('u1', 'f', 'j', NOW + 864e5)).goal, 'money');
    assert.equal(await T.readTalkPlan('u2', 'f', 'j', NOW), null); // another account on the same phone
    assert.equal(await T.readTalkPlan('u1', 'f', 'someone-else', NOW), null);
    assert.equal(await T.readTalkPlan('u1', 'other-family', 'j', NOW), null);
    assert.equal(await T.readTalkPlan('u1', 'f', 'j', NOW + 3 * 864e5), null); // older than two days
    // Only a token made by these screens makes the Coach send by itself, once.
    const tok = T.armAutoSend('my question');
    assert.equal(T.takeAutoSend(tok), 'my question');
    assert.equal(T.takeAutoSend(tok), null);
    assert.equal(T.takeAutoSend('1'), null);
  })();
});

test('the screens: helpers get Plan a talk and How did it go?; a debrief with the loved one becomes an Insights note', () => {
  const coach = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  assert.match(coach, /me\.role !== 'recovery' \? \(\s*<Row style=\{\{ gap: 8, flexWrap: 'wrap' \}\}>\s*<Button small kind="secondary" icon="map"/);
  assert.match(coach, /const q = takeAutoSend\(params\.send\);/);
  for (const f of ['app/tools/talk-plan.tsx', 'app/tools/talk-debrief.tsx', 'app/tools/reply-check.tsx']) assert.match(readFileSync(f, 'utf8'), /params: \{ send: armAutoSend\(/, f);
  assert.match(coach, /me\.role !== 'recovery' && state\.insightsEnabled \? clip\(patternsForCoach\(state\) \?\? '', 300\) \|\| null : null/);
  const deb = readFileSync('app/tools/talk-debrief.tsx', 'utf8');
  assert.match(deb, /const canLog = me\.role !== 'recovery' && !!loved && who === loved\.id;/);
  assert.match(deb, /source: 'manual'/);
});

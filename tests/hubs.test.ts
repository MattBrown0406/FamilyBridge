import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

/* 7.0 track D1, "six jobs instead of forty screens": the hubs' rules (src/lib/hubs.ts) and their screens. */

const STAGES = [undefined, 'active', 'treatment', 'recovery'] as const;
const ROLES = ['parent', 'spouse', 'sibling', 'child', 'grandparent', 'recovery', 'professional'];
const read = (lang: string, ns: string) => JSON.parse(readFileSync(`src/locales/${lang}/${ns}.json`, 'utf8'));

test('every former Tools entry has a home, and every one a person could open from Tools they can still reach', async () => {
  const hubs = await import('../src/lib/hubs');
  const { TOOLS, toolsFor } = await import('../src/data/tools');
  for (const x of TOOLS) assert.ok(hubs.HUB_HOME[x.key], `${x.key} has a hub`);
  for (const role of ROLES) {
    for (const stage of STAGES) {
      const plan = hubs.planSections(role, stage);
      const talk = hubs.talkFlow(role, stage);
      const life = hubs.lifeView(role, stage, false);
      const reach = new Set<string>([
        ...plan.main, ...plan.more, ...hubs.planTogether(role), 'family', // Plan (Family members is its header row)
        ...talk.steps.flatMap((s) => s.items), ...talk.more, // Talk
        ...life.first, ...life.rest, 'finances', // Life and its Money section
        ...hubs.whatsGoingOn(role, true), // What's going on
        ...hubs.helpLinks(role), 'crisis', // Help (the tab is Crisis & Safety)
      ]);
      // "Show all tools" was everything a person had: every one of them is still on a hub.
      for (const x of toolsFor(role, stage, true).shown) assert.ok(reach.has(x.key), `${role} ${stage}: ${x.key} is reachable`);
    }
  }
});

test('with a hub switched off (whats_going_on, talk_tab, or both), everything a person could open is still reachable', async () => {
  const hubs = await import('../src/lib/hubs');
  const { toolsFor } = await import('../src/data/tools');
  for (const on of [{ whatsGoingOn: false, talkTab: true }, { whatsGoingOn: true, talkTab: false }, { whatsGoingOn: false, talkTab: false }]) {
    for (const role of ROLES) {
      for (const stage of STAGES) {
        const plan = hubs.planSections(role, stage);
        const talk = hubs.talkFlow(role, stage);
        const life = hubs.lifeView(role, stage, false);
        const off = hubs.switchedOffOnLife(role, stage, on, true);
        // What's going on's own parts: from its card (switch on) or Life's tiles (off). Insights carries what changed
        // lately and family patterns.
        const wgo = on.whatsGoingOn ? hubs.whatsGoingOn(role, true) : off.wgo.flatMap((k) => (k === 'insights' ? ['insights', 'shifts', 'patterns'] : [k]));
        // Talk: its tab (on), or the AI Coach's tab plus Life's tiles (off).
        const talking = on.talkTab ? [...talk.steps.flatMap((s) => s.items), ...talk.more] : [...hubs.coachScreenTalk(role), ...off.talk];
        const reach = new Set<string>([...plan.main, ...plan.more, ...hubs.planTogether(role), 'family', ...talking, ...life.first, ...life.rest, 'finances', ...wgo, ...hubs.helpLinks(role), 'crisis']);
        for (const x of toolsFor(role, stage, true).shown) assert.ok(reach.has(x.key), `${JSON.stringify(on)} ${role} ${stage}: ${x.key}`);
        // Every What's going on part and every Talk item for this role is somewhere.
        for (const k of hubs.whatsGoingOn(role, true)) assert.ok(on.whatsGoingOn || wgo.includes(k), `${role}: ${k}`);
        for (const k of [...talk.steps.flatMap((s) => s.items), ...talk.more]) assert.ok(talking.includes(k), `${role} ${stage}: ${k}`);
      }
    }
  }
  // Helpers get letters and outreach on Life while the Talk tab is off; the person in recovery has nothing more to place.
  assert.deepEqual(hubs.switchedOffOnLife('parent', 'active', { whatsGoingOn: true, talkTab: false }, true).talk, ['letters', 'outreach']);
  assert.deepEqual(hubs.switchedOffOnLife('recovery', 'recovery', { whatsGoingOn: true, talkTab: false }, true).talk, []);
  assert.deepEqual(hubs.switchedOffOnLife('parent', 'active', { whatsGoingOn: false, talkTab: true }, true).wgo, ['insights', 'radar', 'progress']);
  assert.deepEqual(hubs.switchedOffOnLife('recovery', 'active', { whatsGoingOn: false, talkTab: true }, true).wgo, ['radar', 'progress']);
  assert.deepEqual(hubs.switchedOffOnLife('parent', 'active', { whatsGoingOn: true, talkTab: true }, true), { wgo: [], talk: [] });
  // Life shows them, with the family at a glance, and the Coach screen still offers its own talk tools.
  const life = readFileSync('app/(tabs)/life.tsx', 'utf8');
  assert.match(life, /switchedOffOnLife\(me\.role, stage, \{ whatsGoingOn: useFeature\('whats_going_on'\), talkTab: useFeature\('talk_tab'\) \}, PROGRESS_READY\)/);
  assert.match(life, /<Fold title=\{t\('wgo\.title'\)\}>\s*<FamilyGlance \/>/);
  const coach = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  for (const r of ['/tools/live-coach', '/tools/rehearse', '/tools/talk-plan', '/tools/talk-debrief', '/tools/reply-check']) assert.ok(coach.includes(`'${r}'`), r);
});

test('Our plan: the stage decides the order; the rest folds under "More of the plan", never removed', async () => {
  const { planSections, PLAN_SECTIONS } = await import('../src/lib/hubs');
  assert.deepEqual(planSections('parent', 'active'), { main: ['pact', 'boundaries', 'treatment', 'goals'], more: ['trust', 'relapse', 'aftercare'] });
  assert.deepEqual(planSections('parent', 'treatment'), { main: ['pact', 'boundaries', 'aftercare', 'relapse', 'goals'], more: ['treatment', 'trust'] });
  assert.deepEqual(planSections('mom' as string, 'recovery').main.slice(0, 2), ['trust', 'relapse']);
  // No chosen stage: every section, nothing folded.
  assert.deepEqual(planSections('parent', undefined), { main: [...PLAN_SECTIONS], more: [] });
  for (const role of ROLES) {
    for (const stage of STAGES) {
      const { main, more } = planSections(role, stage);
      assert.equal(new Set([...main, ...more]).size, main.length + more.length, 'no section twice');
      // The treatment plan is the family helpers' (as on Tools); everything else is everyone's.
      const expected = PLAN_SECTIONS.filter((k) => k !== 'treatment' || !['recovery', 'professional'].includes(role));
      assert.deepEqual([...main, ...more].sort(), [...expected].sort(), `${role} ${stage}`);
    }
  }
  // The person in recovery at early recovery: trust earned back comes first.
  assert.equal(planSections('recovery', 'recovery').main[0], 'trust');
});

test('Our plan keeps how the family works together (helpers: alignment, one voice, the program; everyone: the meeting)', async () => {
  const { planTogether } = await import('../src/lib/hubs');
  assert.deepEqual(planTogether('parent'), ['alignment', 'ask', 'program', 'meeting']);
  assert.deepEqual(planTogether('recovery'), ['meeting']);
  assert.deepEqual(planTogether('professional'), ['meeting']);
  const src = readFileSync('app/(tabs)/plan.tsx', 'utf8');
  // What the Together tab had: the stage (and who may change it), I need help, the open window, the lesson, the meeting.
  for (const x of [/<StagePicker /, /<HelpButton \/>/, /helpRequest\(state\)/, /'\/tools\/lesson\/\[key\]'/, /["']\/tools\/family-meeting["']/, /'\/tools\/family'/, /'\/tools\/program'/, /canManageFamily\(me, state\.members/]) assert.match(src, x);
});

test('Talk is a flow: before → during → after, plus checking a message; helpers-only tools stay theirs', async () => {
  const { talkFlow, TALK_ROUTES, LIVE_WAYS } = await import('../src/lib/hubs');
  const helper = talkFlow('parent', 'active');
  assert.deepEqual(helper.steps.map((s) => s.step), ['before', 'during', 'after', 'check']);
  assert.deepEqual(helper.steps.map((s) => s.items), [['talkPlan', 'rehearse', 'letters'], ['liveCoach'], ['debrief'], ['replyCheck', 'outreach']]);
  assert.deepEqual(helper.more, []);
  // Letters are for before an intervention: later they fold, still one tap away.
  for (const stage of ['treatment', 'recovery'] as const) {
    const v = talkFlow('parent', stage);
    assert.ok(!v.steps.flatMap((s) => s.items).includes('letters'));
    assert.deepEqual(v.more, ['letters']);
  }
  assert.ok(talkFlow('parent', undefined).steps[0].items.includes('letters'));
  // The person in recovery: Live Coaching in person or on the phone, as 6.3.2's Coach screen gave them (plan a talk,
  // "How did it go?", Check my reply, rehearse, letters and outreach are the family helpers').
  for (const stage of STAGES) {
    const me = talkFlow('recovery', stage);
    assert.deepEqual(me.steps.flatMap((s) => s.items), ['liveCoach']);
    assert.deepEqual(me.more, []);
  }
  const { liveWays } = await import('../src/lib/hubs');
  assert.deepEqual(liveWays('recovery').map((w: any) => w.key), ['inPerson', 'phone']);
  assert.deepEqual(liveWays('parent').map((w: any) => w.key), ['inPerson', 'phone', 'text']);
  assert.match(readFileSync('app/(tabs)/talk.tsx', 'utf8'), /\{liveWays\(me\.role\)\.map\(\(w\) => \(/);
  for (const href of Object.values(TALK_ROUTES)) assert.ok(existsSync(`app${href}.tsx`), href);
  // The AI Coach lost its tab (it is Today's front door): Talk keeps a way to it.
  assert.match(readFileSync('app/(tabs)/talk.tsx', 'utf8'), /<HubTile href="\/coach"/);
  // Live Coaching: in person and phone are live-coach's own settings; text is Check my reply.
  assert.deepEqual(LIVE_WAYS.map((w) => w.key), ['inPerson', 'phone', 'text']);
  assert.match(readFileSync('app/tools/live-coach.tsx', 'utf8'), /const SETTINGS = \['phone', 'in_person'\] as const;/);
});

test('Life: what fits the stage first, everything else one tap away; the person in recovery sees what they log first', async () => {
  const { lifeView, LIFE_ITEMS, LIFE_MINE } = await import('../src/lib/hubs');
  assert.deepEqual(lifeView('parent', 'recovery').first, ['checkin', 'meetings', 'appointments', 'medications', 'tests', 'wins', 'location']);
  assert.equal(lifeView('parent', 'treatment').first[0], 'professionals');
  for (const stage of STAGES) assert.deepEqual(lifeView('recovery', stage).first, [...LIFE_MINE], `${stage}`);
  // A practice-connected family: Our Professionals first.
  assert.equal(lifeView('parent', 'active', true).first[0], 'professionals');
  assert.equal(lifeView('parent', 'active', true).first.filter((k) => k === 'professionals').length, 1);
  for (const role of ROLES) {
    for (const stage of STAGES) {
      const { first, rest } = lifeView(role, stage);
      assert.equal(new Set([...first, ...rest]).size, first.length + rest.length);
      const helper = !['recovery', 'professional'].includes(role);
      // "Support for you" is written for relatives (Al-Anon, Nar-Anon, a counselor of your own): helpers only, like the directory.
      assert.deepEqual([...first, ...rest].sort(), LIFE_ITEMS.filter((k) => helper || (k !== 'directory' && k !== 'support')).sort(), `${role} ${stage}`);
    }
  }
  // Matt: lab kits (on Drug Tests), location check-ins, documents and the directory stay reachable.
  for (const k of ['tests', 'location', 'documents', 'directory'] as const) assert.ok(LIFE_ITEMS.includes(k));
  const src = readFileSync('app/(tabs)/life.tsx', 'utf8');
  assert.match(src, /<WhatsGoingOnCard \/>[\s\S]*<MoneyCard \/>/, "What's going on at the top, and Money as its own section");
});

test("What's going on: helpers get shifts, insights and patterns; everyone gets the radar; progress behind its switch", async () => {
  const { whatsGoingOn, recentSigns } = await import('../src/lib/hubs');
  const { PROGRESS_READY, PROGRESS_ROUTE } = await import('../src/lib/progressReady');
  assert.deepEqual(whatsGoingOn('parent', true), ['shifts', 'insights', 'patterns', 'radar', 'progress']);
  assert.deepEqual(whatsGoingOn('parent', false), ['shifts', 'insights', 'patterns', 'radar']);
  assert.deepEqual(whatsGoingOn('recovery', true), ['radar', 'progress']);
  assert.deepEqual(whatsGoingOn('professional', false), ['radar']);
  assert.equal(PROGRESS_READY, true, 'track B ships /tools/progress in 7.0');
  assert.equal(PROGRESS_ROUTE, '/tools/progress');
  // Recent warning signs as the radar shows them: the person in recovery counts only their own unless it was shared.
  const now = Date.parse('2026-11-30T12:00:00Z');
  const obs = [
    { memberId: 'mom', createdAt: '2026-11-29T12:00:00Z' },
    { memberId: 'sam', createdAt: '2026-11-28T12:00:00Z' },
    { memberId: 'mom', createdAt: '2026-10-01T12:00:00Z' },
  ];
  assert.equal(recentSigns(obs, 'parent', 'mom', false, now), 2);
  assert.equal(recentSigns(obs, 'recovery', 'sam', false, now), 1);
  assert.equal(recentSigns(obs, 'recovery', 'sam', true, now), 2);
  const screen = readFileSync('app/whats-going-on.tsx', 'utf8');
  assert.match(screen, /<ShiftsCard key=\{k\} \/>/);
  assert.match(screen, /<FamilyPatternsCard key=\{k\} \/>/);
  // Family screens wait for the real family before they mount (no demo data copied into a real family's screen).
  assert.match(readFileSync('src/components/FamilyScreenLayout.tsx', 'utf8'), /name === 'whats-going-on'/);
  // Today (track D2) drops in the card.
  assert.match(readFileSync('src/components/hubs/WhatsGoingOnCard.tsx', 'utf8'), /export function WhatsGoingOnCard\(\)[\s\S]*href=\{WHATS_GOING_ON_ROUTE\}/);
});

test('Money at a glance: waiting votes, receipts that still lock a request, and whether I owe one', async () => {
  const { moneySummary } = await import('../src/lib/hubs');
  const base = { amount: 20, purpose: 'x', category: 'groceries', payTo: 'vendor', votes: {}, receiptConfirmed: false, createdAt: '2026-11-01T00:00:00Z' } as any;
  const reqs = [
    { ...base, id: 'a', requesterId: 'sam', status: 'pending' },
    { ...base, id: 'b', requesterId: 'sam', status: 'approved', receiptOwed: true, decidedAt: '2026-11-02T00:00:00Z' },
    { ...base, id: 'c', requesterId: 'mom', status: 'approved', receiptOwed: true, receiptAcceptedAt: '2026-11-03T00:00:00Z' },
  ];
  assert.deepEqual(moneySummary(reqs, { requireReceipt: true }, 'sam'), { pending: 1, receiptsWaiting: 1, iOwe: true });
  assert.deepEqual(moneySummary(reqs, { requireReceipt: true }, 'mom'), { pending: 1, receiptsWaiting: 1, iOwe: false });
  assert.deepEqual(moneySummary(reqs, { requireReceipt: false }, 'sam'), { pending: 1, receiptsWaiting: 0, iOwe: false });
});

test('Help keeps Crisis & Safety, Right now and Overdose Ready one tap away (Easy view as before)', async () => {
  const { helpLinks } = await import('../src/lib/hubs');
  assert.deepEqual(helpLinks('parent'), ['rightNow', 'naloxone']);
  assert.deepEqual(helpLinks('recovery'), ['naloxone']);
  const crisis = readFileSync('app/tools/crisis.tsx', 'utf8');
  assert.match(crisis, /\{offline \|\| noFamily \? null : quick\}/, 'no links to other screens offline or before a family');
  // Right under the call buttons: "Call 911" stays the first thing on the tab.
  assert.ok(crisis.indexOf('LINES.map') < crisis.indexOf('noFamily ? null : quick'));
});

test('the old Tools tab opens Life; /coach keeps its route; every hub string is in English and Spanish (tú)', () => {
  assert.match(readFileSync('app/(tabs)/tools.tsx', 'utf8'), /<Redirect href="\/life" \/>/);
  for (const f of ['talk', 'life', 'plan', 'coach', 'tools', 'help']) assert.ok(existsSync(`app/(tabs)/${f}.tsx`), f);
  const keys = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  const en = read('en', 'hubs');
  const es = read('es', 'hubs');
  assert.deepEqual(keys(es).sort(), keys(en).sort());
  assert.doesNotMatch(JSON.stringify(es), /\busted\b|\bsu familia\b/i);
  assert.doesNotMatch(JSON.stringify(en) + JSON.stringify(es), /doctor|médico/i);
  assert.match(readFileSync('src/i18n/index.ts', 'utf8'), /'hubs'\] as const[\s\S]*hubs: en_hubs[\s\S]*hubs: es_hubs/);
  // Every hubs key the screens use exists.
  const used = ['app/(tabs)/plan.tsx', 'app/(tabs)/talk.tsx', 'app/(tabs)/life.tsx', 'app/(tabs)/help.tsx', 'app/(tabs)/_layout.tsx', 'app/whats-going-on.tsx', 'src/components/hubs/HubParts.tsx', 'src/components/hubs/MoneyCard.tsx', 'src/components/hubs/WhatsGoingOnCard.tsx']
    .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\bt[h]?\('(?:hubs:)?((?:plan|talk|life|wgo|help|tabs)\.[\w.]+|open|showLess)'/g)].map((m) => m[1]));
  const all = new Set(keys(en).map((k) => k.replace(/_(one|other)$/, '')));
  assert.ok(used.length > 20);
  for (const k of used) assert.ok(all.has(k), k);
});

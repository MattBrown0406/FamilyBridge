import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// 7.0: the coaching playbook (docs/7.0/coaching-playbook.md) is one shared prompt module every AI function works from.
const P = loadModule('supabase/functions/_shared/playbook.ts', {});
const src = (fn: string) => readFileSync(`supabase/functions/${fn}/index.ts`, 'utf8');

test('playbook: the decided hard rules are in the shared text every excerpt carries', () => {
  for (const [name, text] of Object.entries({ PLAYBOOK: P.PLAYBOOK, PLAYBOOK_WORDS: P.PLAYBOOK_WORDS, PLAYBOOK_RECORDS: P.PLAYBOOK_RECORDS })) {
    const t = text as string;
    assert.match(t, /Does this help the addiction continue, or move the person closer to recovery/);
    assert.match(t, /Have I enabled the addiction in any way/);
    assert.match(t, /Have I been harmed by the addiction in any way/);
    assert.match(t, /If either answer is yes, the very next question must be “What do I have to change/);
    assert.match(t, /lost sleep, poor nutrition, missed meals or neglected self-care/);
    assert.ok(t.includes(P.PLAYBOOK_RULES), `${name} carries the rules`);
    assert.match(t, /Never use the phrase "tough love": say "firm, healthy and realistic boundaries"/, name);
    assert.match(t, /Never say "relapse is part of recovery": relapse is part of addiction, not part of recovery/, name);
    assert.match(t, /never state a person's motive/, name);
    assert.match(t, /"Enabling" names an action, never a person/, name);
    assert.match(t, /Never diagnose/, name);
    assert.match(t, /Never say that a doctor, clinician or anyone else reviews/, name);
    assert.match(t, /Never tell anyone to start, stop, cut down, refuse or change a medication/, name);
    assert.match(t, /never suggest making stopping a medication a condition of support/, name);
    assert.match(t, /use naloxone \(Narcan\)/, name);
    assert.match(t, /Never say something was saved, sent, shared or passed to a person[^.]*unless the app has confirmed it/, name);
    assert.match(t, /Don't talk about a loved one dying/, name);
  }
});

test('playbook: rules are scoped so the professional assistant\'s own tasks don\'t contradict them (Dec 1 audit)', () => {
  const r: string = P.PLAYBOOK_RULES;
  assert.match(r, /never give a family a clinical assessment/);
  assert.match(r, /dates and numbers from the family's own records are fine/);
  assert.match(r, /The one exception is the app's own SOS[^.]*outside professional the family already knows, as an equal choice/);
  assert.match(r, /never reveal one person's private writing to someone the app doesn't let see it/);
  assert.match(P.PLAYBOOK_WORDS, /accusing "you always" or "you never"/);
  assert.doesNotMatch(P.PLAYBOOK_WORDS, /past failures, "always" or "never"/);
  const pro = src('pro-assistant');
  assert.match(pro, /Carve-outs for you, because you advise a professional/);
  assert.match(pro, /Assessment may hold the professional's own impressions, written as their draft/);
  assert.match(pro, /success rates and outcome statistics still aren't/);
  assert.match(pro, /never put one family member's own items into a message drafted for another member/);
  assert.ok(pro.indexOf('Carve-outs for you') > pro.indexOf('${PLAYBOOK}'), 'the carve-outs come after the rules they narrow');
});

test('playbook: the full stance holds each of the founder\'s decisions, in a generic voice', () => {
  const t: string = P.PLAYBOOK;
  assert.match(t, /medical disease with a spiritual solution/);
  assert.match(t, /never church or religion/);
  assert.match(t, /Love can be unconditional; support of a loved one in active addiction should have conditions/);
  assert.match(t, /Rock bottom is a feeling, not an event/);
  assert.match(t, /a named program, a bed confirmed, insurance verified, a team waiting/);
  assert.match(t, /Have I enabled the addiction in any way: financially, emotionally, or with my silence\?/);
  assert.match(t, /Have I been harmed by it in any way: financially, emotionally or physically/);
  assert.match(t, /Triggers are real/);
  assert.match(t, /A family member who keeps a boundary is not to blame for "triggering" a relapse/);
  assert.match(t, /no one wants to live in the lifeboat/);
  assert.match(t, /Say it as that view, not as medical fact/);
  assert.match(t, /raises the risk of a fatal overdose/);
  assert.match(t, /tell the jail's medical staff/);
  assert.match(t, /questions for an attorney/);
  // The suicide-fear line: the designer's experience over more than 20 years, never a promise, always the questions + 988.
  assert.match(t, /in the experience of the app's designer, over more than 20 years of interventions, none has led to a suicide/);
  assert.match(t, /Always ask whether there has been any talk of suicide or a past attempt/);
  assert.match(t, /call or text 988/);
  assert.match(t, /never a promise about this family/);
  // Generic: no founder, company, podcast, co-host or stale numbers.
  for (const text of [P.PLAYBOOK, P.PLAYBOOK_WORDS, P.PLAYBOOK_RECORDS] as string[]) {
    assert.doesNotMatch(text, /Matt|Brown|Freedom Interventions|Party Wreckers|Sam Davis|podcast|episode|22 years|1,000/);
    assert.doesNotMatch(text, /\b(?:he|his|my|I've|I have)\b[^"]*(?:sober|intervention)/i, 'no personal story');
  }
});

test('playbook: every AI function that coaches or reads a family uses it, and no prompt still says the old softer line', () => {
  const uses: Record<string, string> = {
    coach: 'PLAYBOOK', 'pro-assistant': 'PLAYBOOK', outreach: 'PLAYBOOK_WORDS', 'live-coach': 'PLAYBOOK_WORDS', rehearse: 'PLAYBOOK_WORDS',
    'doc-ai': 'PLAYBOOK_WORDS', insights: 'PLAYBOOK_RECORDS', 'crisis-close': 'PLAYBOOK_RECORDS',
  };
  for (const [fn, name] of Object.entries(uses)) {
    const s = src(fn);
    assert.match(s, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./_shared/playbook\\.ts'`), fn);
    assert.match(s, new RegExp(`\\$\\{${name}\\}|text: ${name}\\b`), `${fn} puts ${name} in its system prompt`);
    // Each function's own safety rules stay.
    if (fn !== 'doc-ai' && fn !== 'pro-assistant' && fn !== 'crisis-close') assert.match(s, /911/, fn);
    assert.doesNotMatch(s, /Avoid "tough love"|let them hit rock bottom|relapse as information, not failure/, fn);
  }
});

test('coach: an older build\'s "Readiness window" is taken out of the family context before the Coach reads it', async () => {
  const sent: any[] = [];
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: any) => (sent.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }) };
  }
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async () => ({ data: true, error: null }),
    from: () => {
      const q: any = { select: () => q, eq: () => q, in: () => q, neq: () => q, or: () => q, then: (r: any) => r({ data: [], error: null }) };
      return q;
    },
  };
  let handler: any;
  loadModule('supabase/functions/coach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { freeLimitReached: () => null, plusRequired: () => null, refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const context = 'Latest Family Insights: Things are calmer. Readiness window: open. Coaching for me: keep it short';
  const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ context, messages: [{ role: 'user', content: 'What now?' }] }) }));
  assert.equal(r.status, 200);
  const first = sent[0].messages[0].content as string;
  assert.match(first, /Latest Family Insights: Things are calmer\. Coaching for me: keep it short/);
  assert.doesNotMatch(first, /Readiness window/);
  assert.ok((sent[0].system[0].text as string).includes(P.PLAYBOOK), 'the full playbook is in the cached system prompt');
  assert.ok(sent[0].system[0].cache_control);
});

// doc-ai tells the AI today's date as the person's own day (the app's time zone), else US Pacific time, never the UTC
// date (a US evening isn't tomorrow); and the app sends its time zone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
// 7:30 PM on Nov 2 in US Pacific time is already Nov 3 in UTC (and in Tokyo).
const EVENING = '2026-11-03T03:30:00Z';

function setup() {
  const asked: Row[] = [];
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async () => ({ data: true, error: null }),
  };
  class Anthropic {
    static RateLimitError = class extends Error {}; static BadRequestError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"readable":true}' }] }) };
  }
  const RealDate = Date;
  const FixedDate = class extends RealDate { constructor(...a: any[]) { super(...((a.length ? a : [EVENING]) as [])); } static now() { return new RealDate(EVENING).getTime(); } };
  let handler: any;
  loadModule('supabase/functions/doc-ai/index.ts', {
    'npm:@anthropic-ai/sdk': { __esModule: true, default: Anthropic },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} }, Date: FixedDate });
  const call = async (extra: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ mode: 'aftercare', text: 'Discharge plan: IOP three times a week.', ...extra }) }));
    return r.status;
  };
  const said = () => JSON.stringify(asked[asked.length - 1].messages);
  return { call, said };
}

test('doc-ai: "Today is" the app\'s day in its time zone', async () => {
  for (const [timeZone, day] of [['America/New_York', '2026-11-02'], ['Asia/Tokyo', '2026-11-03']] as const) {
    const h = setup();
    assert.equal(await h.call({ timeZone }), 200);
    assert.match(h.said(), new RegExp(`Today is ${day}\\.`), timeZone);
  }
});

test('doc-ai: with no time zone (an older app) or one that isn\'t real, today is the US Pacific day', async () => {
  for (const extra of [{}, { timeZone: 'Mars/Olympus_Mons' }, { timeZone: 42 }, { timeZone: '' }, { timeZone: 'America/'.padEnd(200, 'x') }]) {
    const h = setup();
    assert.equal(await h.call(extra), 200, JSON.stringify(extra));
    assert.match(h.said(), /Today is 2026-11-02\./, JSON.stringify(extra));
  }
});

test('readDocument sends the device time zone with the request', async () => {
  const bodies: Row[] = [];
  const supabase = { functions: { invoke: async (_n: string, o: { body: Row }) => (bodies.push(o.body), { data: { result: { readable: true } }, error: null }) } };
  const mod = loadModule('src/lib/docAi.ts', {
    'expo-document-picker': {}, 'expo-file-system/legacy': {}, 'expo-image-picker': {}, 'react-native': { Platform: { OS: 'ios' } },
    '@/i18n': { __esModule: true, default: { language: 'en', t: (k: string) => k } },
    '@/lib/errors': { aiFailureText: (x: unknown) => String(x), functionFailure: async (e: unknown) => e },
    '@/lib/supabase': { supabase },
  });
  await mod.readDocument('aftercare', { text: 'plan' }, false);
  assert.equal(bodies[0].timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(typeof bodies[0].timeZone, 'string');
});

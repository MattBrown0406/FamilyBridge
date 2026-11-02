// The app sends its time zone with an assistant request, so "today" in the snapshot is the professional's own day.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

test('askProAssistant sends the device time zone with the request', async () => {
  const bodies: Record<string, unknown>[] = [];
  const supabase = { functions: { invoke: async (_name: string, o: { body: Record<string, unknown> }) => (bodies.push(o.body), { data: { reply: 'ok' }, error: null }) } };
  const mod = loadModule('src/lib/proAssistant.ts', {
    '@/i18n': { __esModule: true, default: { language: 'en', t: (k: string) => k } },
    '@/lib/errors': { aiFailureText: (x: unknown) => String(x), functionFailure: async (e: unknown) => e },
    '@/lib/supabase': { supabase },
  });
  assert.equal(await mod.askProAssistant('f1', 'summary'), 'ok');
  assert.equal(bodies[0].family_id, 'f1');
  assert.equal(bodies[0].timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(typeof bodies[0].timeZone, 'string');
});

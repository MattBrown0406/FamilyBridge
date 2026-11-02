// When the care part of a cold-start read fails, state.care is undefined: the family's care team is unknown, not
// empty. The professionals screen says it couldn't be loaded (with Retry) instead of "No professionals connected", and
// the chat keeps a generic "practices can read this" notice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const useCareWith = (mode: string, care: any) => loadModule('src/store/useCare.ts', {
  react: { useCallback: (f: any) => f },
  '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
  '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/id': { uid: () => 'id' },
  '@/lib/scores': { canManageFamily: () => true }, '@/lib/supabase': { supabase: null },
  '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
  '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
  '@/store/FamilyStore': { useFamily: () => ({ state: { members: [], care }, me: { id: 'm1' }, mode, update: () => {}, save: async () => null, refresh: async () => {}, poll: async () => {} }) },
}).useCare();

test('useCare: care is unknown only when synced with no care read', () => {
  assert.equal(useCareWith('synced', undefined).careKnown, false);
  assert.deepEqual(useCareWith('synced', undefined).care.links, [], 'still an empty shape for the screens');
  assert.equal(useCareWith('synced', { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [] }).careKnown, true);
  assert.equal(useCareWith('demo', undefined).careKnown, true);
});

test('professionals: unknown care shows the load error with Retry, not the empty state', () => {
  const src = readFileSync('app/tools/professionals.tsx', 'utf8');
  assert.match(src, /\{!careKnown \? \([\s\S]*?t\('careUnknown'\)[\s\S]*?refresh\(\)[\s\S]*?\) : active\.length === 0 \? <Empty/);
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/careTeam.json`, 'utf8')).careUnknown, l);
});

test('chat: with care unknown the banner keeps a generic practices notice', () => {
  const src = readFileSync('app/(tabs)/chat.tsx', 'utf8');
  assert.match(src, /watchers\.length \? ` \$\{t\('visibleTo', \{ names: watchers\.join\(', '\) \}\)\}` : mode === 'synced' && care === undefined \? ` \$\{t\('visibleToUnknown'\)\}` : ''/);
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/chat.json`, 'utf8')).visibleToUnknown, l);
});

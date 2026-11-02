import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Round 40: a referral from a practice that was deleted afterwards (its family_links row cascaded away, from_org set
// null, the referral still pending) must still reach the family, even when it was the family's only practice.
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });
const handoffs = loadModule('src/lib/handoffs.ts', { '@/i18n': { default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase: null }, '@/lib/serverClock': careMap });

// In-memory PostgREST double: eq / in filters, order, limit, range; failing tables answer with an error.
function db(tables: Record<string, any[]>, failing: string[] = []) {
  return {
    from(t: string) {
      let rows = [...(tables[t] ?? [])];
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => { rows = rows.filter((r) => r[c] === v); return q; },
        in: (c: string, vs: any[]) => { rows = rows.filter((r) => vs.includes(r[c])); return q; },
        order: () => q, limit: (n: number) => { rows = rows.slice(0, n); return q; }, range: (a: number, b: number) => { rows = rows.slice(a, b + 1); return q; },
        gt: () => q, gte: () => q, lt: () => q, or: () => q,
        then: (ok: any, bad: any) => Promise.resolve(failing.includes(t) ? { data: null, error: { message: 'Network request failed' } } : { data: rows, error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
}

const orphan = { id: 'h1', family_id: 'fam', from_org: null, to_org: 'o-b', from_org_name: 'Alpha', to_org_name: 'Beta', to_org_kind: 'outpatient', note: 'Please see Beta', include_history: true, include_notes: false, end_my_care: true, status: 'pending', created_at: '2026-10-31T10:00:00Z', kind: 'handoff' };
const shown = (c: any) => handoffs.familyPendingHandoffs(c.handoffs, c.links).map((h: any) => h.id);

test('round 40: a pending referral from a deleted practice reaches a family with no practice left', async () => {
  const alone = await sync.loadCare(db({ family_links: [], organizations: [], care_handoffs: [orphan] }), 'fam');
  assert.deepEqual(shown(alone), ['h1'], 'the family can accept or decline it');
  assert.equal(alone.handoffs[0].fromOrgId, undefined);
  assert.equal(alone.handoffs[0].fromOrgName, 'Alpha', 'named by the name kept on the referral');
  assert.deepEqual(alone.links, []);
  // Only the family's own referrals.
  const other = await sync.loadCare(db({ family_links: [], care_handoffs: [{ ...orphan, id: 'h2', family_id: 'other' }] }), 'fam');
  assert.deepEqual(other.handoffs, []);
  // The same row with another practice still linked (unchanged).
  const withOther = await sync.loadCare(db({
    family_links: [{ id: 'l2', family_id: 'fam', org_id: 'o-c', status: 'active', kind: 'ongoing', scopes: {}, created_at: '2026-10-01T00:00:00Z' }],
    organizations: [{ id: 'o-c', name: 'C', kind: 'therapist' }],
    care_handoffs: [orphan],
  }), 'fam');
  assert.deepEqual(shown(withOther), ['h1']);
});

test('round 40: with no practice, a failed referral read is an error (what was on screen is kept), not "none"', async () => {
  await assert.rejects(sync.loadCare(db({ family_links: [], care_handoffs: [orphan] }, ['care_handoffs']), 'fam'), (e: any) => /Network request failed/.test(e.message));
});

// In-memory transport for the real lab handler. No credentials, listener or network.
import { terminalRpc } from '../../../tests/helpers/terminalRpc.ts';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

let serve;
const key = 'synthetic-lab-test-key-only';
globalThis.Deno = { env: { get: () => 'synthetic' }, serve: fn => { serve = fn; } };
globalThis.fetch = () => { throw Error('network disabled'); };
const hook = registerHooks({ resolve(id, ctx, next) {
  if (id === 'npm:@supabase/supabase-js@2') return { shortCircuit: true, url: 'data:text/javascript,export const createClient=()=>globalThis.labFixture' };
  return next(id, ctx);
} });
await import('../../functions/lab-results/index.ts');
hook.deregister();

function setup({ beforeKitWrite, failRemove } = {}) {
  const kit = { id: 'k', kit_code: 'KIT-A', status: 'received', family_id: 'f', member_id: 'm', lab_id: 'l', test_id: null };
  const result = { id: 't', external_ref: kit.kit_code, family_id: 'f', member_id: 'm', lab_id: 'l' };
  const db = { lab_partners: [{ key_hash: createHash('sha256').update(key).digest('hex'), id: 'l', active: true }],
    lab_kits: [kit], family_members: [{ id: 'm', family_id: 'f', left_at: null }],
    drug_tests: [result, { ...result, id: 'other', external_ref: 'KIT-B' }] };
  globalThis.labFixture = { rpc: terminalRpc(db, () => failRemove ? '08006' : undefined), from(table) {
    const filters = []; let update, remove;
    return { select() { return this; }, update(v) { update = v; return this; }, delete() { remove = true; return this; },
      eq(k,v) { filters.push(r => r[k] === v); return this; }, is(k,v) { return this.eq(k,v); },
      in(k,vs) { filters.push(r => vs.includes(r[k])); return this; },
      async maybeSingle() { const { data } = await this; return { data: data[0] ?? null }; },
      then(resolve, reject) { Promise.resolve().then(() => {
        if (table === 'lab_kits' && update) beforeKitWrite?.(kit);
        const rows = db[table].filter(r => filters.every(f => f(r)));
        if (remove && failRemove) return { error: { message: 'synthetic storage fault' } };
        if (remove) db[table] = db[table].filter(r => !rows.includes(r));
        if (update) rows.forEach(r => Object.assign(r, update));
        return { data: structuredClone(rows), error: null };
      }).then(resolve, reject); } };
  } };
  return db;
}
const send = status => serve(new Request('https://synthetic.invalid', { method: 'POST', headers: { 'x-lab-key': key }, body: JSON.stringify({ kit_code: 'KIT-A', status }) }));

test('rejection removes the saved result even after its link write failed', async () => {
  const db = setup();
  assert.equal((await send('rejected')).status, 200);
  assert.deepEqual(db.drug_tests.map(r => r.id), ['other']);
  assert.equal(db.lab_kits[0].status, 'rejected');
});

test('a failed orphan removal is retryable and does not finalize rejection', async () => {
  const db = setup({ failRemove: true });
  assert.equal((await send('rejected')).status, 207);
  assert.equal(db.lab_kits[0].status, 'received');
  assert.equal(db.drug_tests.length, 2);
});

test('late progress cannot undo an interleaved final status or link', async () => {
  const db = setup({ beforeKitWrite: k => Object.assign(k, { status: 'resulted', test_id: 't' }) });
  db.lab_kits[0].status = 'registered';
  assert.equal((await send('received')).status, 200);
  assert.deepEqual([db.lab_kits[0].status, db.lab_kits[0].test_id], ['resulted', 't']);
});

test('ordinary progress advances the kit without creating a result link', async () => {
  const db = setup(); db.lab_kits[0].status = 'registered';
  assert.equal((await send('collected')).status, 200);
  assert.equal(db.lab_kits[0].status, 'collected');
  assert.equal(db.lab_kits[0].test_id, null);
});

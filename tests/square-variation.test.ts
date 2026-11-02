import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// ensureVariation: a failed square_plan_variations read must not create a second plan in the Square catalog.
type Row = Record<string, any>;

function setup(fail: (t: string, op: string, n: number) => boolean | string, rows: Row[] = []) {
  const tables: Record<string, Row[]> = { square_plan_variations: rows };
  const d = failDb(tables, fail);
  const created: string[] = [];
  const fetch = async (_url: string, init: Row) => {
    const body = JSON.parse(init.body);
    created.push(body.object.type);
    const n = created.filter((x) => x === body.object.type).length;
    await new Promise((r) => setTimeout(r, 1)); // let concurrent calls interleave
    return Response.json({ object: { id: body.object.type === 'SUBSCRIPTION_PLAN' ? `PLAN${n}` : n === 1 ? 'NEWVAR' : `NEWVAR${n}` } });
  };
  const errors: string[] = [];
  const sq = loadModule('supabase/functions/_shared/square.ts', {}, {
    Deno: { env: { get: (k: string) => (k === 'SQUARE_ACCESS_TOKEN' ? 't' : undefined) } }, fetch,
    console: { ...console, error: (...a: unknown[]) => errors.push(a.join(' ')) },
  });
  return { sq, db: { from: d.from }, created, errors, tables };
}

test('ensureVariation: a failed read throws and creates nothing in Square', async () => {
  const h = setup((t, op) => t === 'square_plan_variations' && op === 'select');
  await assert.rejects(h.sq.ensureVariation(h.db, 'solo', 'monthly'), (e: Error) => e instanceof h.sq.SquareError);
  assert.deepEqual(h.created, []);
});

test('ensureVariation: a known variation at the current price is reused', async () => {
  const h = setup(() => false);
  h.tables.square_plan_variations.push({ plan: 'solo', period: 'monthly', amount_cents: (h.sq.PLAN_CENTS as Row).solo.monthly, variation_id: 'VAR' });
  assert.equal(await h.sq.ensureVariation(h.db, 'solo', 'monthly'), 'VAR');
  assert.deepEqual(h.created, []);
});

test('ensureVariation: a failed save of a new variation is logged, and the new variation is still used', async () => {
  const h = setup((t, op) => t === 'square_plan_variations' && op === 'insert');
  assert.equal(await h.sq.ensureVariation(h.db, 'solo', 'monthly'), 'NEWVAR');
  assert.ok(h.errors.some((e) => /could not save the new plan variation/.test(e)), h.errors.join('; '));
});

test('ensureVariation: two calls creating one at once both use the one saved first', async () => {
  // The second insert hits the (plan, period) primary key, as in Postgres.
  const h = setup((t, op, n) => (t === 'square_plan_variations' && op === 'insert' && n === 2 ? '23505' : false));
  const [a, b] = await Promise.all([h.sq.ensureVariation(h.db, 'solo', 'monthly'), h.sq.ensureVariation(h.db, 'solo', 'monthly')]);
  assert.equal(a, b);
  assert.deepEqual(h.tables.square_plan_variations.map((r) => r.variation_id), [a]);
});

test('ensureVariation: a new price replaces the saved variation only over the one it read', async () => {
  const h = setup(() => false, [{ plan: 'solo', period: 'monthly', amount_cents: 1, variation_id: 'OLDPRICE' }]);
  // Someone else already moved it to the new price meanwhile: this call's update matches nothing and it uses theirs.
  const real = h.db.from;
  let swapped = false;
  h.db.from = (t: string) => {
    if (t === 'square_plan_variations' && h.created.length === 2 && !swapped) {
      swapped = true;
      h.tables.square_plan_variations[0] = { plan: 'solo', period: 'monthly', amount_cents: (h.sq.PLAN_CENTS as Row).solo.monthly, variation_id: 'THEIRS' };
    }
    return real(t);
  };
  assert.equal(await h.sq.ensureVariation(h.db, 'solo', 'monthly'), 'THEIRS');
  assert.equal(h.tables.square_plan_variations[0].variation_id, 'THEIRS');
});

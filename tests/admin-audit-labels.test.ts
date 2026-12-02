import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// The admin portal's Activity names each action (admin.json actions.<action>); one without a label showed as its raw
// code ("switch.set") in both languages. Every action written to admin_audit, by the admin function or by SQL, has one.

/** The actions the admin function writes: audit('x', …), and audit(action, …) under its case labels. */
function functionActions(): string[] {
  const src = readFileSync('supabase/functions/admin/index.ts', 'utf8');
  const out = new Set<string>();
  for (const m of src.matchAll(/\baudit\('([^']+)'/g)) out.add(m[1]);
  // audit(action, …): the action is the request's own, one of the case labels just above it.
  for (const m of src.matchAll(/((?:\s*case '[^']+':)+)\s*\{(?:(?!\n      case ')[\s\S])*?\baudit\(action,/g)) {
    for (const c of m[1].matchAll(/case '([^']+)'/g)) out.add(c[1]);
  }
  return [...out];
}

/** The actions SQL writes: the third value of every insert into admin_audit, in the migrations as they stand. */
function sqlActions(): string[] {
  const dir = 'supabase/migrations/';
  const out = new Set<string>();
  const all = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(dir + f, 'utf8')).join('\n');
  // The statuses an admin's review can set (review_listing): what 'listing.' || new.status can be.
  const review = all.match(/create or replace function public\.review_listing[\s\S]*?end \$\$;/g)?.at(-1) ?? '';
  const reviewStatuses = [...(review.match(/set status = case when p_approve then '(\w+)' else '(\w+)' end/) ?? []).slice(1)];
  assert.deepEqual(reviewStatuses.sort(), ['approved', 'rejected'], 'review_listing sets approved or rejected');
  const inserts = [...all.matchAll(/insert into admin_audit \(admin_user_id, admin_email, action, target_type, target_id, detail\)\s*values \(who, \(select email from app_admins where user_id = who\),([\s\S]*?),\s*'(\w+)',/g)];
  assert.ok(inserts.length >= 4, 'the SQL that writes admin_audit was found');
  for (const m of inserts) {
    const expr = m[1];
    if (/'listing\.' \|\| new\.status/.test(expr)) { for (const s of reviewStatuses) out.add(`listing.${s}`); continue; }
    const literals = [...expr.matchAll(/'([a-z_]+\.[a-zA-Z_.]+)'/g)].map((x) => x[1]);
    assert.ok(literals.length, `an admin_audit action this test can't read: ${expr.trim()}`);
    for (const l of literals) out.add(l);
  }
  return [...out];
}

test('admin Activity: every action written to admin_audit has a label in English and Spanish', () => {
  const fromFunction = functionActions();
  const fromSql = sqlActions();
  // The readers above see what they should.
  for (const a of ['member.update', 'practice.plan', 'account.ban', 'account.unban', 'account.delete', 'crisis.grantCredit']) assert.ok(fromFunction.includes(a), `function: ${a}`);
  for (const a of ['switch.set', 'switch.clear', 'listing.approved', 'listing.rejected', 'review.hide', 'review.show']) assert.ok(fromSql.includes(a), `sql: ${a}`);
  for (const l of ['en', 'es']) {
    const labels = JSON.parse(readFileSync(`src/locales/${l}/admin.json`, 'utf8')).actions as Record<string, string>;
    for (const a of [...fromFunction, ...fromSql]) assert.ok(typeof labels[a] === 'string' && labels[a].trim(), `${l}: actions.${a}`);
  }
});

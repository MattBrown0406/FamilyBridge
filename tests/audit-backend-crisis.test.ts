import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// Explicit opt-in: only the disposable, network-disabled audit container is permitted.
// Replay migrations first; see supabase/tests/audit-backend/README.md.
const enabled = process.env.FAMILYBRIDGE_AUDIT_DB === 'familybridge-audit-backend-db';
const args = ['exec', '-i', 'familybridge-audit-backend-db', 'psql', '-X', '-qAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'];
function sql(text: string) { return execFileSync('docker', args, { input: text, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim(); }
function fixture(premium = false) {
  const uid = randomUUID(), fid = randomUUID(), oid = randomUUID();
  sql(`insert into auth.users(id) values ('${uid}');
    insert into families(id,name) values ('${fid}','Audit');
    insert into family_members(family_id,user_id,name,role) values ('${fid}','${uid}','Audit','parent');
    insert into organizations(id,name,kind,is_crisis_line) values ('${oid}','Audit crisis','other',true);
    insert into crisis_credits(family_id,source) values ('${fid}','admin'),('${fid}','admin');
    ${premium ? `insert into family_subscriptions(family_id,active_until,period_start) values ('${fid}',now()+interval '30 days',now()-interval '1 day');` : ''}`);
  const asUser = `set local role authenticated; select set_config('request.jwt.claim.sub','${uid}',true); select set_config('request.jwt.claim.role','authenticated',true);`;
  return { uid, fid, oid, asUser, cleanup() { sql(`delete from families where id='${fid}'; delete from organizations where id='${oid}'; delete from auth.users where id='${uid}';`); } };
}
async function overlap(asUser: string, fid: string) {
  const first = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '', errors = '';
  const done = new Promise<void>((resolve, reject) => {
    first.stderr.on('data', c => { errors += c; });
    first.on('error', reject);
    first.on('close', code => code === 0 ? resolve() : reject(new Error(errors)));
  });
  const ready = new Promise<void>((resolve) => first.stdout.on('data', c => {
    output += c;
    if (output.includes('AUDIT_READY')) resolve();
  }));
  first.stdin.write(`begin; ${asUser} select start_crisis_session('${fid}'); select 'AUDIT_READY';\n`);
  await Promise.race([ready, done.then(() => { throw new Error('first transaction ended before ready'); })]);
  const second = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let secondErrors = '';
  const secondDone = new Promise<void>((resolve, reject) => {
    second.stderr.on('data', c => { secondErrors += c; });
    second.stdout.resume();
    second.on('error', reject);
    second.on('close', code => code === 0 ? resolve() : reject(new Error(secondErrors)));
  });
  second.stdin.end(`begin; ${asUser} set local application_name='audit_crisis_second'; select start_crisis_session('${fid}'); commit;`);
  try {
    // Wait for an actual lock wait, not a timing assumption. Baseline waits on the
    // unique link after consuming a second credit; the fix waits on the family.
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      if (sql("select count(*) from pg_stat_activity where application_name='audit_crisis_second' and wait_event_type='Lock'") === '1') { waiting = true; break; }
      await new Promise(r => setTimeout(r, 25));
    }
    assert.ok(waiting, 'second request reached a real database lock wait');
  } finally { first.stdin.end('commit;'); }
  await Promise.all([done, secondDone]);
}

for (const premium of [false, true]) {
  test(`concurrent SOS starts create one session (${premium ? 'included' : 'purchased'})`, { skip: !enabled }, async () => {
    const f = fixture(premium);
    try {
      await overlap(f.asUser, f.fid);
      assert.equal(sql(`select count(*) from crisis_sessions where family_id='${f.fid}'`), '1');
      assert.equal(sql(`select count(*) from crisis_credits where family_id='${f.fid}' and used_at is not null`), premium ? '0' : '1');
    } finally { f.cleanup(); }
  });
}
for (const status of ['revoked', 'expired']) {
  test(`new SOS does not resurrect ${status} consent`, { skip: !enabled }, () => {
    const f = fixture();
    try {
      sql(`insert into family_links(family_id,org_id,status,scopes,expires_at) values
        ('${f.fid}','${f.oid}','${status === 'revoked' ? 'revoked' : 'active'}','{"meds":true,"chat":true,"money":true,"tests":true}',now()-interval '1 day');
        begin; ${f.asUser} select start_crisis_session('${f.fid}'); commit;`);
      assert.equal(sql(`select exists(select 1 from family_links l, jsonb_each_text(l.scopes) s where l.family_id='${f.fid}' and s.value='true')`), 'f');
      sql(`insert into org_staff(org_id,user_id,name,role,status) values ('${f.oid}','${f.uid}','Audit staff','owner','active');`);
      assert.equal(sql(`begin; ${f.asUser} select pro_can_view('${f.fid}','meds'); rollback;`).split('\n').at(-1), 'f');
    } finally { f.cleanup(); }
  });
}
test('active practice connection keeps consent and costs nothing', { skip: !enabled }, () => {
  const f = fixture();
  try {
    sql(`insert into family_links(family_id,org_id,status,scopes) values ('${f.fid}','${f.oid}','active','{"meds":true}'); begin; ${f.asUser} select start_crisis_session('${f.fid}'); commit;`);
    assert.equal(sql(`select scopes->>'meds' from family_links where family_id='${f.fid}'`), 'true');
    assert.equal(sql(`select count(*) from crisis_sessions where family_id='${f.fid}'`), '0');
    assert.equal(sql(`select count(*) from crisis_credits where family_id='${f.fid}' and used_at is not null`), '0');
  } finally { f.cleanup(); }
});
test('RPC remains authenticated only and outsiders cannot consume credits', { skip: !enabled }, () => {
  assert.equal(sql("select has_function_privilege('anon','public.start_crisis_session(uuid)','execute')"), 'f');
  assert.equal(sql("select has_function_privilege('authenticated','public.start_crisis_session(uuid)','execute')"), 't');
  const f = fixture();
  try {
    assert.throws(() => sql(`begin; set local role authenticated; select start_crisis_session('${f.fid}'); commit;`), /not a member/);
    assert.equal(sql(`select count(*) from crisis_credits where family_id='${f.fid}' and used_at is not null`), '0');
  } finally { f.cleanup(); }
});

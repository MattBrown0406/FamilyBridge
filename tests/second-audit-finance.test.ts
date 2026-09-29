import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const enabled = process.env.FAMILYBRIDGE_AUDIT_DB === 'familybridge-audit-backend-db';
function sql(text: string) {
  return execFileSync('docker', ['exec', '-i', 'familybridge-audit-backend-db', 'psql', '-X', '-qAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: text, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
for (const kind of ['removed', 'pending', 'active']) {
  test(`second audit finance: ${kind} parent vote eligibility`, { skip: !enabled }, () => {
    const fid = randomUUID(), rid = randomUUID();
    const users = Array.from({ length: 4 }, () => randomUUID());
    const members = Array.from({ length: 4 }, () => randomUUID());
    const asUser = (i: number) => `set local role authenticated; select set_config('request.jwt.claim.sub','${users[i]}',true);`;
    try {
      sql(`insert into auth.users(id) values ${users.map(u => `('${u}')`).join(',')};
        insert into families(id,name,finance_rules) values ('${fid}','Audit','{"approvalsNeeded":2}');
        insert into family_members(id,family_id,user_id,name,role) values ${members.map((m,i) => `('${m}','${fid}','${users[i]}','Audit','${i ? 'parent' : 'recovery'}')`).join(',')};
        insert into finance_requests(id,family_id,requester_id,amount,purpose,pay_to,category) values ('${rid}','${fid}','${members[0]}',10,'Audit','vendor','other');
        begin; ${asUser(1)} update finance_requests set votes='{"${members[1]}":"yes"}' where id='${rid}'; commit;`);
      assert.equal(sql(`select status from finance_requests where id='${rid}'`), 'pending');
      if (kind === 'removed') sql(`begin; ${asUser(2)} select remove_member('${members[1]}'); commit;`);
      if (kind === 'pending') sql(`select admin_set_member('${members[1]}','pending',null);`);
      sql(`begin; ${asUser(2)} update finance_requests set votes='{"${members[2]}":"yes"}' where id='${rid}'; commit;`);
      assert.equal(sql(`select status from finance_requests where id='${rid}'`), kind === 'active' ? 'approved' : 'pending');
      if (kind !== 'active') {
        sql(`begin; ${asUser(3)} update finance_requests set votes='{"${members[3]}":"yes"}' where id='${rid}'; commit;`);
        assert.equal(sql(`select status from finance_requests where id='${rid}'`), 'approved');
      }
    } finally {
      sql(`delete from families where id='${fid}'; delete from auth.users where id in (${users.map(u => `'${u}'`).join(',')});`);
    }
  });
}

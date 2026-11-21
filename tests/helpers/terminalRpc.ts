// Contract double for handler tests only. kit_transactions.py exercises the real SQL.
import assert from 'node:assert/strict';
type Row = Record<string, any>;
export function terminalRpc(tables: Record<string, Row[]>, fail: () => string | undefined = () => undefined) {
  let seq = 0;
  return (name: string, args: Row) => {
    assert.equal(name, 'lab_terminal_transition');
    const code = fail();
    if (code) return { error: { code, message: 'synthetic database failure' } };
    const k = tables.lab_kits.find(k => k.id === args.p_kit && k.lab_id === args.p_lab && k.kit_code === args.p_code)!;
    const patch = JSON.parse(JSON.stringify(args.p_patch));
    let t = tables.drug_tests.find(t => t.lab_id === k.lab_id && t.external_ref === k.kit_code);
    if (t && (t.family_id !== k.family_id || t.member_id !== k.member_id)) return { data: { error: 'a result with this kit code belongs to another kit' } };
    const present = tables.family_members.some(m => m.id === k.member_id && m.family_id === k.family_id && !m.left_at);
    if (!present && !t) return { data: { error: 'tested person is no longer in this family' } };
    let notice;
    if (args.p_status === 'rejected') {
      if (k.status !== 'rejected') notice = 'rejected';
      tables.drug_tests = tables.drug_tests.filter(r => r !== t);
      k.test_id = null;
    } else {
      if (!t || !tables.lab_kits.some(other => other.test_id === t!.id)) notice = 'ready';
      else if (t.result !== patch.result) notice = 'changed';
      if (!t) {
        t = { id: `fixture-${++seq}`, lab_id: k.lab_id, external_ref: k.kit_code, family_id: k.family_id, member_id: k.member_id,
          day: args.p_insert_day, kind: 'saliva', substances: [], observed: false, note: null, report_url: null };
        tables.drug_tests.push(t);
      }
      Object.assign(t, patch);
      k.test_id = t.id;
    }
    k.status = args.p_status;
    return { data: { ok: true, id: k.test_id ?? k.id, notice: present ? notice : null } };
  };
}

"""Final-schema cases, called only from the isolated kit_transactions.py runner."""
import json
from concurrent.futures import ThreadPoolExecutor


def verify(sql, svc, cmd, kit, state):
    def call(status, patch=None):
        payload = json.dumps(patch or {'result': 'negative'})
        return (f"select public.lab_terminal_transition(lab_id,id,kit_code,'{status}',"
                f"'{payload}','2026-01-01') from lab_kits where {kit};")

    def run(status, patch=None):
        return json.loads(sql(svc + call(status, patch)))

    def overlap(first, second, expected):
        # Hold the first *actual RPC* open after it finishes. Release only after
        # pg_blocking_pids identifies that exact session blocking the other RPC.
        with sp.Popen(cmd + ['-U', 'postgres'], stdin=sp.PIPE, stdout=sp.PIPE, text=True) as a:
            assert a.stdin is not None and a.stdout is not None
            a.stdin.write(svc + ' begin; select pg_backend_pid();' + call(first) + '\n'); a.stdin.flush()
            pid = int(a.stdout.readline()); assert json.loads(a.stdout.readline())['ok']
            with ThreadPoolExecutor(1) as pool:
                b = pool.submit(sql, "set statement_timeout='12s'; set application_name='kit-tx-waiter';" + svc + call(second))
                try:
                    for _ in range(60):
                        if sql(f"select exists(select from pg_stat_activity where application_name='kit-tx-waiter' and wait_event_type='Lock' and {pid}=any(pg_blocking_pids(pid)))") == 't': break
                        time.sleep(.025)
                    else: raise AssertionError('no observed lock wait')
                finally:
                    a.stdin.write('commit;\n\\q\n'); a.stdin.flush()
                assert json.loads(b.result())['ok']
        assert sql(state) == expected
        if second == 'resulted':
            assert sql("select count(*) from lab_kits k join drug_tests t on (k.test_id,k.lab_id,k.kit_code,k.member_id,k.family_id)=(t.id,t.lab_id,t.external_ref,t.member_id,t.family_id) where k.kit_code='SYNTH-A'") == '1'
        print(f'{first} then {second}: observed lock wait; {expected}')

    import subprocess as sp
    import time
    assert sql(state) == 'rejected|t|1', 'installation must not rewrite legacy rows'
    saved = sql("select id from drug_tests where external_ref='SYNTH-A'")
    assert run('resulted', {'result':'positive','note':'fixture','observed':True,'kind':'urine','substances':['other']}) == {'ok':True,'notice':'ready','id':saved}
    assert run('resulted', {'result':'positive'})['notice'] is None
    assert sql(f"select kind,observed,note,substances,day from drug_tests where id='{saved}'") == 'urine|t|fixture|{other}|' + sql('select current_date')
    assert run('resulted', {'result':'negative','substances':[]})['notice'] == 'changed'
    assert sql(f"select cardinality(substances) from drug_tests where id='{saved}'") == '0'
    overlap('rejected','resulted','resulted|f|1')
    overlap('resulted','rejected','rejected|t|0')
    assert run('rejected')['notice'] is None
    assert run('resulted')['notice'] == 'ready'
    # Inject a kit update failure *after* deletion; the result and link must survive.
    sql("create function public.fixture_fail() returns trigger language plpgsql as $$begin if new.status='rejected' then raise exception 'fixture failure'; end if; return new; end$$; create trigger fixture_fail before update on lab_kits for each row execute function fixture_fail();")
    failed = sp.run(cmd + ['-U','postgres'],input=svc+call('rejected'),text=True,capture_output=True)
    assert failed.returncode and 'fixture failure' in failed.stderr
    assert sql(state) == 'resulted|f|1'
    sql('drop trigger fixture_fail on lab_kits; drop function public.fixture_fail();')
    sql("set familybridge.removing='on'; update family_members set left_at=now()")
    assert run('resulted', {'result':'positive'})['notice'] is None
    assert run('rejected')['notice'] is None
    assert run('resulted')['error'] == 'tested person is no longer in this family'
    assert sql(state) == 'rejected|t|0'
    assert sql("select has_function_privilege('service_role',oid,'execute'),has_function_privilege('authenticated',oid,'execute'),has_function_privilege('anon',oid,'execute') from pg_proc where proname='lab_terminal_transition'") == 't|f|f'
    # A same-code row for a different member must never be adopted or deleted.
    sql("insert into family_members(family_id,name,role,status) select id,'Other','parent','active' from families")
    other = sql(svc + "insert into drug_tests(family_id,member_id,lab_id,external_ref,day,kind,source,result) select m.family_id,m.id,k.lab_id,k.kit_code,current_date,'saliva','lab','negative' from family_members m cross join lab_kits k where m.name='Other' returning id")
    for status in ['resulted','rejected']:
        assert run(status)['error'] == 'a result with this kit code belongs to another kit'
        assert sql(f"select result from drug_tests where id='{other}'") == 'negative'
    print('PASS: legacy recovery, sparse corrections, notices, rollback, consent and RPC ACL')

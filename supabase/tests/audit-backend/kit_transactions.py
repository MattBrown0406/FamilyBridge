"""Local-only SQL regression. No external DB URL, ports, credentials or services."""
from pathlib import Path
import subprocess as sp
import time
import uuid
import sys

MIG = Path(__file__).resolve().parents[2] / 'migrations'
name = 'kit-tx-' + uuid.uuid4().hex
image = 'public.ecr.aws/supabase/postgres:17.6.1.143'
cmd = ['docker', 'exec', '-i', name, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres']
def sql(s, user='postgres'):
    return sp.run(cmd + ['-U', user], input=s, text=True, stdout=sp.PIPE, check=True).stdout.strip()

svc = "set role service_role; set request.jwt.claim.role='service_role'; "
kit = "kit_code='SYNTH-A'"
ins = "insert into drug_tests(family_id,member_id,lab_id,external_ref,day,kind,source,result) select family_id,member_id,lab_id,kit_code,current_date,'saliva','lab','negative' from lab_kits where " + kit + ' returning id'
state = "select status,test_id is null,(select count(*) from drug_tests where external_ref='SYNTH-A') from lab_kits where " + kit
sp.run(['docker','run','--pull=never','-d','--network','none','--name',name,'-e','POSTGRES_PASSWORD=local-only',image],check=True)
try:
    for _ in range(90):
        if not sp.run(['docker','exec',name,'pg_isready','-h','127.0.0.1'],capture_output=True).returncode: break
        time.sleep(1)
    else: raise RuntimeError('not ready')
    sql('create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text); create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,\'/\')$$; grant all on storage.buckets,storage.objects to postgres; alter table storage.objects owner to postgres;', 'supabase_admin')
    for p in sorted(MIG.glob('*.sql')):
        if 'lab_terminal_transition' not in p.name: sql(p.read_text())
    sql("insert into families(name) values ('Synthetic'); insert into family_members(family_id,name,role,status) select id,'Fixture','parent','active' from families; insert into lab_partners(name,slug,key_hash) values ('Synthetic','synthetic','unused'); insert into lab_kits(family_id,member_id,lab_id,kit_code) select m.family_id,m.id,l.id,'SYNTH-A' from family_members m cross join lab_partners l;")
    # Each old PostgREST write committed separately. Pause rejection after its delete.
    old = sql(svc + ins)
    sql(svc + f"update lab_kits set status='resulted',test_id='{old}' where {kit}")
    sql(svc + f"delete from drug_tests using lab_kits k where drug_tests.id='{old}' and drug_tests.family_id=k.family_id and drug_tests.member_id=k.member_id and k.{kit}")
    assert sql(state) == 'resulted|t|0'
    fresh = sql(svc + ins)
    sql(svc + f"update lab_kits set status='resulted',test_id='{fresh}' where {kit}")
    assert sql(state) == 'resulted|f|1'
    assert sql(svc + f"update lab_kits set status='rejected',test_id=null where {kit} returning status") == 'rejected'
    assert sql(state) == 'rejected|t|1'
    print('BASELINE: rejection write succeeded; rejected/null with 1 fresh result', flush=True)
    if '--baseline-only' not in sys.argv:
        sql(next(MIG.glob('*lab_terminal_transition.sql')).read_text())
        from kit_final_cases import verify
        verify(sql, svc, cmd, kit, state)
finally:
    sp.run(['docker','rm','-fv',name],check=True)

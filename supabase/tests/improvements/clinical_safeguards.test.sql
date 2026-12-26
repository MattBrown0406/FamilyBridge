begin;
-- Throwaway data only. No real organization, clinical event, push or network call.
create function pg_temp.cid(n int) returns uuid language sql immutable as $$
  select ('cb000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) select pg_temp.cid(n) from generate_series(1,5) n;
set local session_replication_role=replica;
insert into families(id,name) values (pg_temp.cid(10),'Synthetic');
insert into family_members(id,family_id,user_id,name,role,status)
  select pg_temp.cid(10+n),pg_temp.cid(10),pg_temp.cid(n),'Demo '||n,
    case when n=1 then 'recovery' else 'parent' end,'active' from generate_series(1,3) n;
insert into organizations(id,name,kind) values (pg_temp.cid(20),'Test','outpatient'),(pg_temp.cid(21),'Other','treatment_center');
insert into org_staff(id,org_id,user_id,name,role,status) values
  (pg_temp.cid(30),pg_temp.cid(20),pg_temp.cid(4),'Reviewer','owner','active'),
  (pg_temp.cid(31),pg_temp.cid(21),pg_temp.cid(5),'Other reviewer','owner','active');
insert into family_links(id,family_id,org_id,status,kind,connected_at)
  values(pg_temp.cid(40),pg_temp.cid(10),pg_temp.cid(20),'active','ongoing',now()-interval '1 day');
insert into info_releases(id,family_id,signer_id,org_id,provider,recipients,recipient_names,info,purpose,expires_on,signed_name)
  select pg_temp.cid(n),pg_temp.cid(10),pg_temp.cid(11),pg_temp.cid(20),'Test',array[pg_temp.cid(12)],
   'Demo 2',array['appointments','progress','substance_use'],'Support',current_date+30,'Demo 1' from generate_series(50,54) n;
set local session_replication_role=origin;

do $$ begin
  if has_table_privilege('authenticated','public.clinical_audit','SELECT') or
     has_table_privilege('service_role','public.clinical_audit','UPDATE,INSERT,DELETE') or
     has_table_privilege('service_role','public.clinical_bindings','INSERT,UPDATE,DELETE') or
     has_function_privilege('authenticated','begin_clinical_check(uuid,uuid,text,boolean)','EXECUTE') or
     not has_function_privilege('service_role','finish_clinical_check(uuid,text,uuid,uuid,text,timestamptz)','EXECUTE')
     then raise exception 'unexpected clinical permissions'; end if;
end $$;
insert into clinical_clearances(id,org_id,baa_evidence,part2_review,privacy_approval,expires_at)
 values(pg_temp.cid(60),pg_temp.cid(20),pg_temp.cid(61),pg_temp.cid(62),pg_temp.cid(63),now()+interval '30 days');
insert into clinical_bindings(clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,expires_at)
  select pg_temp.cid(60),pg_temp.cid(n),pg_temp.cid(40),pg_temp.cid(1),pg_temp.cid(12),pg_temp.cid(2),
    pg_temp.cid(70),pg_temp.cid(n+100),'appointments',now()+interval '1 day' from generate_series(50,54) n;

create function pg_temp.start_read(n int, u int default 2, t text default 'appointments', push boolean default false)
returns uuid language sql as $$
  select (begin_clinical_check(pg_temp.cid(n),pg_temp.cid(u),t,push)->>'request')::uuid
$$;
create function pg_temp.finish_read(ticket uuid,staff int default 30,code text default 'appointment_scheduled')
returns jsonb language sql as $$
  select finish_clinical_check(ticket,'verified',pg_temp.cid(80),pg_temp.cid(staff),code,now()+interval '1 day')
$$;
do $$ begin
  if pg_temp.start_read(50) is not null then raise exception 'default enabled'; end if;
end $$;
insert into feature_switches(key,scope,enabled) values('clinical_updates','global',true);
do $$
declare
  t uuid;
  r jsonb;
begin
  if pg_temp.start_read(50,3) is not null or pg_temp.start_read(50,1) is not null or
     pg_temp.start_read(50,4) is not null or pg_temp.start_read(50,2,'progress') is not null or
     pg_temp.start_read(50,2,'substance_use') is not null then raise exception 'wrong recipient or topic'; end if;
  t:=pg_temp.start_read(50);
  if t is null then raise exception 'valid recipient missing'; end if;
  r:=pg_temp.finish_read(t);
  if r#>>'{scope,purpose}' is distinct from 'Support' or r#>>'{scope,topic}' is distinct from 'appointments'
    or r->>'mode' is distinct from 'disclosed' or r->>'notice' is distinct from
    '42 CFR part 2 prohibits unauthorized use or disclosure of these records.' then raise exception 'notice missing'; end if;
  if pg_temp.finish_read(t) is not null or pg_temp.finish_read(pg_temp.start_read(50),31) is not null
    or pg_temp.finish_read(pg_temp.start_read(50),30,'phase_completed') is not null then raise exception 'invalid approval'; end if;
  if pg_temp.finish_read(pg_temp.start_read(50,2,'appointments',true))->>'mode' is distinct from 'notification_authorized'
    then raise exception 'signal failed'; end if;
  if pg_temp.finish_read(pg_temp.start_read(50,2,'appointments',true)) is not null then raise exception 'duplicate signal'; end if;
  if finish_clinical_check(pg_temp.start_read(50),'verified',pg_temp.cid(81),pg_temp.cid(30),
    'appointment_scheduled',now()-interval '1 second') is not null then raise exception 'expired authority'; end if;
  t:=pg_temp.start_read(54);
  update feature_switches set enabled=false where key='clinical_updates';
  if pg_temp.finish_read(t) is not null then raise exception 'paused connector'; end if;
  update feature_switches set enabled=true where key='clinical_updates';
  t:=pg_temp.start_read(51);
  update info_releases set revoked_at=clock_timestamp() where id=pg_temp.cid(51);
  if pg_temp.finish_read(t) is not null or pg_temp.start_read(51) is not null then raise exception 'revocation'; end if;
  perform finish_clinical_check(pg_temp.start_read(52),'revoked',null,null,null,null);
  if pg_temp.start_read(52) is not null then raise exception 'source revocation'; end if;
  t:=pg_temp.start_read(53);
  update family_links set status='revoked',ended_by='practice',revoked_at=now() where id=pg_temp.cid(40);
  if pg_temp.finish_read(t) is not null or exists(select 1 from clinical_bindings where revoked_at is null)
    then raise exception 'still bound after care'; end if;
  update family_links set status='active',ended_by=null,revoked_at=null,connected_at=now()
    where id=pg_temp.cid(40);
  if pg_temp.start_read(53) is not null then raise exception 'old consent resumed'; end if;
  insert into clinical_bindings(clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,expires_at)
    values(pg_temp.cid(60),pg_temp.cid(54),pg_temp.cid(40),pg_temp.cid(1),pg_temp.cid(12),pg_temp.cid(2),
      pg_temp.cid(71),pg_temp.cid(155),'appointments',now()+interval '1 day');
  t:=pg_temp.start_read(54);
  if t is null then raise exception 'fixture missing for agreement test'; end if;
  update clinical_clearances set revoked_at=clock_timestamp() where id=pg_temp.cid(60);
  if pg_temp.finish_read(t) is not null or pg_temp.start_read(54) is not null then raise exception 'agreement withdrawn'; end if;
  -- Withdrawing a clearance must retire its grants. Re-approval alone cannot
  -- restore them, and a fresh verification must be able to replace them.
  insert into clinical_clearances(id,org_id,baa_evidence,part2_review,privacy_approval,expires_at)
    values(pg_temp.cid(64),pg_temp.cid(20),pg_temp.cid(65),pg_temp.cid(66),pg_temp.cid(67),now()+interval '1 day');
  if pg_temp.start_read(54) is not null then raise exception 'old verification resumed'; end if;
  insert into clinical_bindings(clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,expires_at)
    values(pg_temp.cid(64),pg_temp.cid(54),pg_temp.cid(40),pg_temp.cid(1),pg_temp.cid(12),pg_temp.cid(2),
      pg_temp.cid(72),pg_temp.cid(156),'appointments',now()+interval '1 day');
  if pg_temp.start_read(54) is null then raise exception 'cannot renew clearance'; end if;
  begin
    insert into clinical_bindings(clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,expires_at)
      values(pg_temp.cid(64),pg_temp.cid(54),pg_temp.cid(40),pg_temp.cid(1),pg_temp.cid(12),pg_temp.cid(2),
        pg_temp.cid(73),pg_temp.cid(157),'appointments',now()+interval '1 day');
    raise exception 'overwrote current verification';
  exception when unique_violation then null;
  end;
  -- No scheduled cleanup is required after a natural expiration.
  insert into clinical_clearances(org_id,baa_evidence,part2_review,privacy_approval,approved_at,expires_at)
    values(pg_temp.cid(21),pg_temp.cid(65),pg_temp.cid(66),pg_temp.cid(67),now()-interval '2 days',now()-interval '1 day');
  insert into clinical_clearances(org_id,baa_evidence,part2_review,privacy_approval,expires_at)
    values(pg_temp.cid(21),pg_temp.cid(65),pg_temp.cid(66),pg_temp.cid(67),now()+interval '1 day');
  insert into clinical_bindings(clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,verified_at,expires_at)
    values(pg_temp.cid(64),pg_temp.cid(54),pg_temp.cid(40),pg_temp.cid(1),pg_temp.cid(12),pg_temp.cid(2),
      pg_temp.cid(74),pg_temp.cid(158),'progress',now()-interval '2 days',now()-interval '1 day');
  if pg_temp.start_read(54,2,'progress') is not null then raise exception 'expired verification'; end if;
  insert into clinical_bindings(clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,expires_at)
    values(pg_temp.cid(64),pg_temp.cid(54),pg_temp.cid(40),pg_temp.cid(1),pg_temp.cid(12),pg_temp.cid(2),
      pg_temp.cid(75),pg_temp.cid(159),'progress',now()+interval '1 day');
  if pg_temp.start_read(54,2,'progress') is null then raise exception 'cannot renew verification'; end if;
  if (select count(*) from clinical_audit where action='disclosed')<>1 or
     not exists(select 1 from clinical_audit where action='disclosed' and recipient_user=pg_temp.cid(2)
       and source_event=pg_temp.cid(80) and revision=pg_temp.cid(150) and release_id=pg_temp.cid(50)
       and code='appointment_scheduled' and reviewer_id=pg_temp.cid(30)) then raise exception 'audit mismatch'; end if;
end $$;
rollback;

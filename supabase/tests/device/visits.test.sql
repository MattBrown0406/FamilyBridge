begin;
grant select, insert, update, delete on all tables in schema public to authenticated;

create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;
-- Act as a signed-in user (null: back to the migration's role).
create function pg_temp.be(u text) returns void language plpgsql as $$
begin
  if u is null then
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
  else
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || u, true);
    set local role authenticated;
  end if;
end $$;
grant execute on all functions in schema pg_temp to authenticated;
insert into auth.users(id) select ('00000000-0000-0000-0000-0000000000' || x)::uuid from unnest(array['01','02','03','04','05','06','07','08','09','10','11','21','22','23','24','25','26']) x;
\set fa '''00000000-0000-0000-0000-0000000000f1'''
\set fb '''00000000-0000-0000-0000-0000000000f2'''
\set fc '''00000000-0000-0000-0000-0000000000f3'''
insert into families(id, name, insights_enabled, finance_rules) values
  (:fa, 'Family A', true, '{"approvalsNeeded": 2}'), (:fb, 'Family B', true, '{"approvalsNeeded": 2}'), (:fc, 'Family C', true, '{"approvalsNeeded": 1}');
insert into family_members(id, family_id, user_id, name, role, relation, status, created_at) values
  ('00000000-0000-0000-0000-0000000001a1', :fa, '00000000-0000-0000-0000-000000000001', 'Mom', 'parent', 'mom', 'active', now() - interval '9 days'),
  ('00000000-0000-0000-0000-0000000001a2', :fa, '00000000-0000-0000-0000-000000000002', 'Dad', 'spouse', 'dad', 'active', now() - interval '8 days');
select pg_temp.be('01');
select public.claim_push_with_privacy('ExpoPushToken[demoDevice1]', 'ios', 'es', true);
select public.claim_push_token('ExpoPushToken[demoDevice1]', 'ios', 'en');
insert into appointments(id, family_id, member_id, kind, title, at)
values ('10000000-0000-0000-0000-000000000001', :fa, '00000000-0000-0000-0000-0000000001a1', 'therapy','Original',now());
insert into appointments(id, family_id, member_id, kind, title, at, replaces_id)
values ('10000000-0000-0000-0000-000000000002', :fa, '00000000-0000-0000-0000-0000000001a1', 'therapy','Moved',now()+interval '7 days','10000000-0000-0000-0000-000000000001');
select pg_temp.ok((select status = 'rescheduled' from appointments where title='Original'), 'move closes original');
select pg_temp.be('02');
do $$ begin
  begin
    insert into appointments(family_id,member_id,kind,title,at,replaces_id)
    select family_id, member_id,kind,'Wrong person', at+interval '2 days',id from appointments where title='Moved';
    raise exception 'unauthorized reschedule';
  exception when others then
    if sqlerrm <> 'Appointment changed or unavailable' then raise; end if;
  end;
end $$;
select pg_temp.be('01');
update appointments set status='attended' where title='Moved';
do $$ begin
  begin
    insert into appointments(family_id,member_id,kind,title,at,replaces_id)
    select family_id, member_id,kind,'Stale', at+interval '2 days',id from appointments where title='Moved';
    raise exception 'stale reschedule';
  exception when others then
    if sqlerrm <> 'Appointment changed or unavailable' then raise; end if;
  end;
end $$;
select pg_temp.ok((select count(*)=2 from appointments), 'failed moves leave no replacement');
select pg_temp.be(null);
select pg_temp.ok((select private_previews and locale='en' from push_tokens where token='ExpoPushToken[demoDevice1]'), 'language change keeps previews private');
rollback;

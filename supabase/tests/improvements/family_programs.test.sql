begin;
-- Exercise the same per-person RPC used on phones. Only disposable users in this transaction.
insert into auth.users(id) select ('90000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1,5) n;
set local session_replication_role = replica;
insert into public.families(id,name) values ('91000000-0000-0000-0000-000000000001','Programs');
insert into public.family_members(id,family_id,user_id,name,role,status)
 select ('92000000-0000-0000-0000-00000000000'||n)::uuid, '91000000-0000-0000-0000-000000000001',
   ('90000000-0000-0000-0000-00000000000'||n)::uuid, 'Program helper '||n,
   case n when 4 then 'recovery' else 'parent' end, case n when 5 then 'pending' else 'active' end
 from generate_series(1,5) n;
set local session_replication_role = origin;

create function pg_temp.act(n int, command jsonb) returns jsonb language plpgsql as $$
declare uid text := '90000000-0000-0000-0000-00000000000'||n;
begin
  perform set_config('request.jwt.claim.sub', uid, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  return public.helper_programs('91000000-0000-0000-0000-000000000001',
    ('92000000-0000-0000-0000-00000000000'||n)::uuid,current_date,command);
end $$;
set local role authenticated;
do $$
declare
  k text := to_char(current_date,'YYYY-MM')||':money';
  vote jsonb := jsonb_build_object('op','answer','key',k,'value',0);
  support jsonb := jsonb_build_object('op','endorse','key',k,'value',2);
  load_key text := 'load:'||current_date;
  shift jsonb := jsonb_build_object('day',current_date,'slot','morning','task','calls','owner','92000000-0000-0000-0000-000000000001');
  res jsonb;
  blocked boolean;
begin
  for n in 4..5 loop
    blocked := false;
    begin perform pg_temp.act(n,'{"op":"read"}'); exception when raise_exception then blocked := sqlerrm = 'helper required'; end;
    if not blocked then raise exception 'unexpected program access'; end if;
  end loop;
  perform pg_temp.act(1,'{"op":"set","key":"reset1","value":"talking"}');
  perform pg_temp.act(1,'{"op":"set","key":"home2","value":"done"}');
  res := pg_temp.act(1,jsonb_build_object('op','set','key',load_key,'value','8'));
  if res->'steps'->>load_key is distinct from '8' or res#>>'{steps,home2}' is distinct from 'done'
    then raise exception 'missing personal progress'; end if;
  blocked := false;
  begin perform pg_temp.act(1,'{"op":"set","key":"road1","value":"done"}');
  exception when raise_exception then blocked := sqlerrm = 'plus required'; end;
  if not blocked then raise exception 'unexpected Plus'; end if;
  perform pg_temp.act(1,vote);
  res := pg_temp.act(2,'{"op":"read"}');
  if res->'steps' <> '{}' or res->'votes' <> '{}' then raise exception 'answers should be private'; end if;
  res := pg_temp.act(2,vote || '{"value":1}');
  if res->'votes'->k->'counts' is distinct from '[1,1,0]'::jsonb then raise exception 'wrong comparison'; end if;
  res := pg_temp.act(2,vote);
  if res->'votes'->k->>'answer' is distinct from '1' then raise exception 'first choice changed'; end if;
  perform pg_temp.act(2,support);
  res := pg_temp.act(1,support);
  if res->'votes'->k->'support' is distinct from '[0,0,2]'::jsonb then raise exception 'no agreement'; end if;

  perform pg_temp.act(1,shift || '{"op":"request"}');
  perform pg_temp.act(2,shift || '{"op":"take"}');
  blocked := false;
  begin perform pg_temp.act(2,shift || '{"op":"request"}');
  exception when raise_exception then blocked := sqlerrm = 'already scheduled'; end;
  if not blocked then raise exception 'volunteer requested the same time off'; end if;
  blocked := false;
  begin perform pg_temp.act(3,shift || '{"op":"take"}');
  exception when raise_exception then blocked := sqlerrm = 'shift changed'; end;
  if not blocked then raise exception 'double claim'; end if;
  perform pg_temp.act(2,shift || '{"op":"release"}');
  perform pg_temp.act(3,shift || '{"op":"take"}');
  res := pg_temp.act(1,'{"op":"read"}');
  if res#>>'{shifts,0,volunteer}' is distinct from '92000000-0000-0000-0000-000000000003'
    then raise exception 'wrong volunteer'; end if;
end $$;
-- Parent 1 is still signed in after the last read. Use the same removal operation as the app.
select public.remove_member('92000000-0000-0000-0000-000000000003');
reset role;
do $$
begin
  if exists(select 1 from helper_breaks where family_id = '91000000-0000-0000-0000-000000000001' and volunteer is not null)
    then raise exception 'shift should reopen'; end if;
  perform pg_temp.act(1,jsonb_build_object('op','cancel','slot','morning','day',current_date));
  if exists(select 1 from helper_breaks where family_id = '91000000-0000-0000-0000-000000000001')
    then raise exception 'cancel failed'; end if;
end $$;
rollback;

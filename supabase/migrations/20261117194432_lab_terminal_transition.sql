-- One transaction per terminal partner update. No backfill or change to the lab adapter.
create function public.lab_terminal_transition(p_lab uuid, p_kit uuid, p_code text,
  p_status text, p_patch jsonb, p_insert_day date) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare
  k public.lab_kits%rowtype;
  t public.drug_tests%rowtype;
  v public.drug_tests%rowtype;
  present boolean;
  notice text;
begin
  select * into k from public.lab_kits where id=p_kit and lab_id=p_lab and kit_code=p_code for update;
  if not found then return jsonb_build_object('error','unknown kit (not registered in FamilyBridge)'); end if;
  perform 1 from public.family_members where id=k.member_id and family_id=k.family_id and left_at is null for share;
  present := found;

  -- Includes legacy results whose separate link write never committed.
  select * into t from public.drug_tests where lab_id=k.lab_id and external_ref=k.kit_code for update;
  if (k.test_id is not null and k.test_id is distinct from t.id) or
     (t.id is not null and (t.member_id <> k.member_id or t.family_id <> k.family_id)) then
    return jsonb_build_object('error','a result with this kit code belongs to another kit');
  end if;
  if not present and t.id is null then return jsonb_build_object('error','tested person is no longer in this family'); end if;

  if p_status='rejected' then
    if k.status <> 'rejected' then notice := 'rejected'; end if;
    delete from public.drug_tests where id=t.id;
    t.id := null;
  elsif p_status='resulted' and p_patch->>'result' in ('negative','positive','dilute') then
    -- Populate only explicitly supplied correction fields; defaults apply to inserts only.
    v := jsonb_populate_record(t, p_patch);
    if k.test_id is null and not exists(select from public.lab_kits where test_id=t.id) then notice := 'ready';
    elsif t.result is distinct from v.result then notice := 'changed'; end if;
    if t.id is null then
      insert into public.drug_tests(family_id,member_id,lab_id,external_ref,source,result,day,kind,substances,observed,note,report_url)
      values(k.family_id,k.member_id,k.lab_id,k.kit_code,'lab',v.result,p_insert_day,coalesce(v.kind,'saliva'),coalesce(v.substances,'{}'),coalesce(v.observed,false),v.note,v.report_url)
      returning id into t.id;
    else
      update public.drug_tests set result=v.result,day=v.day,kind=v.kind,substances=v.substances,
        observed=v.observed,note=v.note,report_url=v.report_url where id=t.id;
    end if;
  else raise exception 'invalid terminal update' using errcode='22023'; end if;
  update public.lab_kits set test_id=t.id,status=p_status,status_at=clock_timestamp() where id=k.id;
  return jsonb_build_object('ok',true,'notice',case when present then notice end,'id',coalesce(t.id,k.id));
end $$;
revoke all on function public.lab_terminal_transition(uuid,uuid,text,text,jsonb,date) from public, anon, authenticated;
grant execute on function public.lab_terminal_transition(uuid,uuid,text,text,jsonb,date) to service_role;

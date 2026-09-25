-- App Store 5.1.2: people must agree before their data goes to an outside AI service.
-- Per-person consent lives in auth user metadata (ai_consent_at), checked by every AI function.
-- Family Insights reads the whole family's chat, so it also needs a family-level switch that a helper
-- turns on (after agreeing); the evening run only covers families that switched it on.

alter table public.families add column if not exists insights_enabled boolean not null default false;
alter table public.families add column if not exists insights_enabled_by uuid references public.family_members(id) on delete set null;

create or replace function public.set_insights_enabled(p_family uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := my_member_id(p_family);
begin
  if me is null or i_am_recovery(p_family) then raise exception 'family helpers only'; end if;
  if p_on and ((auth.jwt() -> 'user_metadata' ->> 'ai_consent_at') is null) then raise exception 'ai consent required'; end if;
  update families set insights_enabled = coalesce(p_on, false), insights_enabled_by = case when p_on then me else null end where id = p_family;
end $$;
revoke all on function public.set_insights_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_insights_enabled(uuid, boolean) to authenticated;

create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql stable security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                group by f.id)
  select l.id from last l
  where l.at < now() - interval '20 hours'
    and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
      or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
      or exists (select 1 from check_ins k where k.family_id = l.id and k.day > (l.at)::date)
      or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at))
    and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
  order by l.at
  limit p_limit;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- Deleting an account clears references to it (on delete set null). Those automatic updates arrive
-- from a foreign-key action (one trigger level deeper), so the "who may change what" guards let them through.
create or replace function public.guard_task_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  if not pro_linked(old.family_id, old.org_id) then
    if new.title <> old.title or new.detail is distinct from old.detail or new.due_day is distinct from old.due_day
       or new.assigned_member_id is distinct from old.assigned_member_id or new.family_id <> old.family_id or new.org_id <> old.org_id then
      raise exception 'only the professional can change a task';
    end if;
    if new.done_at is not null and old.done_at is null then
      new.done_by_member_id := my_member_id(old.family_id);
      new.done_at := now();
    elsif new.done_at is null then
      new.done_by_member_id := null;
    end if;
  end if;
  return new;
end $$;

create or replace function public.guard_drug_test()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'UPDATE' then
    new.family_id := old.family_id;
    new.logged_by_member := old.logged_by_member;
    new.logged_by_staff := old.logged_by_staff;
    new.lab_id := old.lab_id;
    new.external_ref := old.external_ref;
    new.report_url := old.report_url;
    new.created_at := old.created_at;
  else
    new.created_at := now();
    if coalesce(auth.role(), '') <> 'service_role' then
      new.lab_id := null;
      new.external_ref := null;
      new.report_url := null;
    end if;
  end if;
  new.substances := coalesce(new.substances, '{}');
  if new.result <> 'positive' then new.substances := '{}'; end if;
  return new;
end $$;

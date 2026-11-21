-- Location stays between a person and their family's helpers, and a quiet family is still checked.
--
-- 1. Someone added to a family with the role "professional" (a counsellor or sponsor in the family's own list) is not
--    one of its helpers for location: they do not read the family's check-ins and cannot ask where anyone is. Every
--    other helpers-only rule in the app already leaves that role out, and the privacy policy says professionals cannot
--    see location. Their own check-ins stay theirs to make and to read.
-- 2. The daily "what changed lately" check picked only families with something logged in the last 14 days, so a
--    family where everything stopped was looked at once and never again. It now looks back 28 days.

drop policy if exists location_checkins_read on public.location_checkins;
create policy location_checkins_read on public.location_checkins for select using (
  member_id = public.my_member_id(family_id)
  or (public.is_family_helper(family_id) and not public.i_am_family_professional(family_id)));

drop policy if exists location_requests_insert on public.location_requests;
create policy location_requests_insert on public.location_requests for insert with check (
  requester_id = public.my_member_id(family_id) and public.is_family_helper(family_id)
  and not public.i_am_family_professional(family_id));

-- The same guard as before, with the one added refusal (it runs ahead of the policy above, and answers first).
create or replace function public.guard_location_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Only the app's own writes are checked (is_app_write); a merge of two entries for one person moves rows as they are.
  if not is_app_write() or coalesce(current_setting('familybridge.merging', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    -- First, before anything below can say a word about anyone: this runs ahead of the insert policy, and with
    -- definer rights, so a refusal here must not tell someone who may not ask whether another person has sharing on,
    -- is being asked, or has been asked today.
    if new.requester_id is distinct from my_member_id(new.family_id) or not is_family_helper(new.family_id)
       or i_am_family_professional(new.family_id) then
      raise exception 'you can only ask as yourself, as one of the family''s helpers';
    end if;
    if not exists (select 1 from family_members m where m.id = new.target_id and m.family_id = new.family_id
                   and m.status = 'active' and m.user_id is not null and m.left_at is null) then
      raise exception 'that person is not in this family';
    end if;
    if not exists (select 1 from location_sharing s where s.member_id = new.target_id and s.family_id = new.family_id) then
      raise exception 'location_off: that person has not turned location sharing on';
    end if;
    if exists (select 1 from location_requests r where r.target_id = new.target_id and r.requester_id = new.requester_id
               and r.status = 'pending' and r.expires_at > now()) then
      raise exception 'location_waiting: you already have a request waiting for an answer';
    end if;
    if (select count(*) from location_asks a where a.target_id = new.target_id and a.at > now() - interval '24 hours') >= 6 then
      raise exception 'location_limit: that person has been asked enough for one day';
    end if;
    insert into location_asks (family_id, requester_id, target_id) values (new.family_id, new.requester_id, new.target_id);
    new.status := 'pending';
    new.created_at := now();
    new.expires_at := now() + interval '2 hours';
    new.responded_at := null;
    new.lat := null; new.lng := null; new.accuracy_m := null; new.place := null;
    new.notified_at := null; new.answer_notified_at := null;
    return new;
  end if;
  -- An answer: once, by the person asked, while the request is still open.
  new.family_id := old.family_id; new.requester_id := old.requester_id; new.target_id := old.target_id;
  new.note := old.note; new.created_at := old.created_at; new.expires_at := old.expires_at;
  new.notified_at := old.notified_at; new.answer_notified_at := old.answer_notified_at;
  if old.status <> 'pending' then raise exception 'location_answered: this request was already answered'; end if;
  if old.expires_at <= now() then raise exception 'location_expired: this request has expired'; end if;
  if new.status = 'shared' then
    if new.lat is null or new.lng is null then raise exception 'a shared answer needs a location'; end if;
  elsif new.status = 'declined' then
    new.lat := null; new.lng := null; new.accuracy_m := null; new.place := null;
  else
    raise exception 'answer by sharing or declining';
  end if;
  new.responded_at := now();
  return new;
end $$;

-- The same picker as before, looking back four weeks instead of two.
create or replace function public.families_due_shift_check(p_limit int default 60)
returns table (family_id uuid) language sql volatile security definer set search_path = public as $$
  with picked as materialized (
    select f.id, a.checked_at from families f
      left join family_shift_alerts a on a.family_id = f.id
     where (a.checked_at is null or a.checked_at < now() - interval '20 hours')
       and exists (select 1 from family_members m where m.family_id = f.id and m.status = 'active' and m.role <> 'recovery'
                   and m.user_id is not null and m.left_at is null)
       and (exists (select 1 from check_ins k where k.family_id = f.id and k.day >= current_date - 28)
         or exists (select 1 from meeting_logs g where g.family_id = f.id and g.date >= current_date - 28)
         or exists (select 1 from chat_messages c where c.family_id = f.id and c.at >= now() - interval '28 days')
         or exists (select 1 from dose_logs d where d.family_id = f.id and d.day >= current_date - 28)
         or exists (select 1 from appointments a where a.family_id = f.id and a.at between now() - interval '28 days' and now())
         or exists (select 1 from finance_requests r where r.family_id = f.id and r.created_at >= now() - interval '28 days'))
     order by a.checked_at nulls first, f.id
     limit greatest(1, least(p_limit, 200))),
  claimed as (
    insert into family_shift_alerts (family_id, checked_at) select p.id, now() from picked p
    on conflict (family_id) do update set checked_at = now()
      where family_shift_alerts.checked_at is null or family_shift_alerts.checked_at < now() - interval '20 hours'
    returning family_shift_alerts.family_id)
  select c.family_id from claimed c;
$$;
revoke all on function public.families_due_shift_check(int) from public, anon, authenticated;
grant execute on function public.families_due_shift_check(int) to service_role;

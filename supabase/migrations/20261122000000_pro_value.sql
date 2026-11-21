-- Reasons for a practice to subscribe (Matt, November 20): a morning list of the families that need each professional,
-- AI progress-note drafts (the pro-assistant function; nothing here), and a taste of the paid plan during the trial.

-- 1) The morning list. Each active professional at a paying practice gets, once a day, how many of the families they're
--    responsible for need them, and why (counts only: nothing about a family on a lock screen or in an inbox). Families
--    with nobody responsible go to the practice owner. Only what the practice can see counts.
alter table public.org_staff add column if not exists digest boolean not null default true;

create table if not exists public.pro_digest_sent (
  staff_id uuid not null references public.org_staff(id) on delete cascade,
  day date not null,
  sent_at timestamptz not null default now(),
  primary key (staff_id, day)
);
alter table public.pro_digest_sent enable row level security;
revoke all on public.pro_digest_sent from anon, authenticated;
grant all on public.pro_digest_sent to service_role;

create or replace function public.pro_digest_items()
returns table (staff_id uuid, user_id uuid, org_id uuid, family_id uuid, reasons text[])
language sql stable security definer set search_path = public as $$
  with live as (
    select l.*, (l.kind = 'ongoing' and org_plan_active(l.org_id)) as licensed
      from family_links l
     where l.status = 'active' and (l.expires_at is null or l.expires_at > now()) and org_plan_active(l.org_id)
  ),
  who as (
    -- The person responsible, or (nobody responsible, or they're no longer active) the practice's owner.
    select l.*, coalesce(
             (select s.id from org_staff s where s.id = l.lead_staff_id and s.org_id = l.org_id and s.status = 'active' and s.user_id is not null),
             (select s.id from org_staff s where s.org_id = l.org_id and s.role = 'owner' and s.status = 'active' and s.user_id is not null order by s.created_at limit 1)
           ) as responsible
      from live l
  ),
  items as (
    select w.responsible, w.org_id, w.family_id, array_remove(array[
      -- A family message to the practice in the last week with no reply from the practice after it.
      case when exists (select 1 from care_messages m where m.family_id = w.family_id and m.org_id = w.org_id and m.sender_member_id is not null
                          and m.at > now() - interval '7 days'
                          and not exists (select 1 from care_messages r where r.family_id = w.family_id and r.org_id = w.org_id
                                            and r.sender_staff_id is not null and r.at > m.at)) then 'reply' end,
      case when exists (select 1 from care_tasks t where t.family_id = w.family_id and t.org_id = w.org_id and t.done_at is null
                          and t.due_day < current_date) then 'task' end,
      case when exists (select 1 from care_sessions c where c.family_id = w.family_id and c.org_id = w.org_id and c.status = 'upcoming'
                          and c.at >= now() and c.at < now() + interval '24 hours') then 'session' end,
      case when (w.licensed or scope_on(w.scopes, 'tests'))
            and exists (select 1 from drug_tests d where d.family_id = w.family_id and d.result in ('positive', 'missed', 'refused', 'dilute')
                          and d.day >= current_date - 2) then 'test' end,
      case when (w.licensed or scope_on(w.scopes, 'appointments'))
            and exists (select 1 from appointments a where a.family_id = w.family_id and a.status = 'missed'
                          and a.at > now() - interval '2 days') then 'appointment' end,
      -- Someone with an account who hasn't answered the release (a "no" is an answer: it doesn't come back daily).
      case when w.licensed and exists (
             select 1 from family_members m
              where m.family_id = w.family_id and m.status = 'active' and m.left_at is null and m.user_id is not null
                and not exists (select 1 from chat_releases r where r.member_id = m.id and r.org_id = w.org_id and r.ended_at is null
                                  and r.answered_at >= coalesce(w.connected_at, w.created_at))) then 'release' end
    ], null) as reasons
      from who w
     where w.responsible is not null
  )
  select i.responsible, s.user_id, i.org_id, i.family_id, i.reasons
    from items i join org_staff s on s.id = i.responsible
   where cardinality(i.reasons) > 0 and s.digest and s.user_id is not null;
$$;
revoke all on function public.pro_digest_items() from public, anon, authenticated;
grant execute on function public.pro_digest_items() to service_role;

do $$
begin
  if to_regclass('cron.job') is null then return; end if;
  if exists (select 1 from cron.job where jobname = 'pro-digest') then perform cron.unschedule('pro-digest'); end if;
  -- 15:00 UTC: 7 AM Pacific and 10 AM Eastern in winter, 8 AM and 11 AM in summer. One send per person per day (pro_digest_sent); the second run picks up
  -- anyone the first ran out of time for.
  perform cron.schedule('pro-digest', '0,30 15 * * *', $cron$ select public.call_edge('pro-digest', '{}'::jsonb) $cron$);
end $$;

-- 3) A taste of the paid plan: a practice on the free trial gets 5 AI Assistant answers in all. Counted on the practice,
--    and only through these two functions (an owner's own update of the practice can't reset it).
alter table public.organizations add column if not exists trial_ai_used int not null default 0 check (trial_ai_used >= 0);

create or replace function public.guard_org_update()
returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user in ('authenticated', 'anon') then
    new.white_label_until := old.white_label_until;
    new.is_crisis_line := old.is_crisis_line;
    new.connect_code := old.connect_code;
    new.staff_code := old.staff_code;
    new.plan := old.plan;
    new.plan_until := old.plan_until;
    new.billing_period := old.billing_period;
    new.trial_ai_used := old.trial_ai_used;
  end if;
  if new.brand_logo_path is not null and new.brand_logo_path not like new.id::text || '/%' then
    raise exception 'logo must live in the practice''s own folder';
  end if;
  return new;
end $$;

-- One trial answer: how many are left after it, or -1 when none were left. Server only: the AI Assistant function counts
-- after checking the caller is active at the practice, and gives it back when no answer came.
create or replace function public.use_trial_ai(p_org uuid)
returns int language plpgsql security definer set search_path = public as $$
declare used int;
begin
  update organizations set trial_ai_used = trial_ai_used + 1
   where id = p_org and trial_ai_used < 5
  returning trial_ai_used into used;
  return case when used is null then -1 else 5 - used end;
end $$;
revoke all on function public.use_trial_ai(uuid) from public, anon, authenticated;
grant execute on function public.use_trial_ai(uuid) to service_role;

-- The answer didn't come (the AI failed): the trial answer goes back.
create or replace function public.refund_trial_ai(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update organizations set trial_ai_used = trial_ai_used - 1 where id = p_org and trial_ai_used > 0;
end $$;
revoke all on function public.refund_trial_ai(uuid) from public, anon, authenticated;
grant execute on function public.refund_trial_ai(uuid) to service_role;

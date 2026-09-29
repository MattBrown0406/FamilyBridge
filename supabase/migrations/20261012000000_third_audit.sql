-- Third audit (2026-09-29).

-- 1) Push tokens: a device belongs to whoever signed in on it last.
-- The old per-user RLS upsert could not take over a token still registered to the previous person (for example
-- after they signed out offline), so the device kept receiving that person's family notifications.
create or replace function public.claim_push_token(p_token text, p_platform text, p_locale text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[^\]]{8,200}\]$' then raise exception 'bad token'; end if;
  insert into push_tokens (token, user_id, platform, locale, updated_at)
  values (p_token, auth.uid(), case when p_platform in ('ios', 'android') then p_platform else 'ios' end,
          case when p_locale = 'es' then 'es' else 'en' end, now())
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, locale = excluded.locale, updated_at = now();
end $$;
revoke all on function public.claim_push_token(text, text, text) from public, anon;
grant execute on function public.claim_push_token(text, text, text) to authenticated;

-- Signing out stops pushes to this device. Holding the token proves the device, so this works without a session
-- (the app retries on its next launch when sign-out happened offline or after the session expired).
create or replace function public.release_push_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from push_tokens where token = p_token;
$$;
revoke all on function public.release_push_token(text) from public;
grant execute on function public.release_push_token(text) to anon, authenticated;

-- 2) Account deletion: leaving a family and deleting the family when you're its last account, in one step.
-- Two members deleting at the same moment each saw the other and left the family behind with nobody in it.
create or replace function public.delete_account_membership(p_member uuid)
returns text language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  select family_id into fid from family_members where id = p_member;
  if fid is null then return 'gone'; end if;
  perform 1 from families where id = fid for update;
  if not exists (select 1 from family_members where family_id = fid and id <> p_member and user_id is not null) then
    delete from families where id = fid;
    return 'family';
  end if;
  -- Their own words leave with them; shared family records they're part of are removed by cascade.
  delete from chat_messages where member_id = p_member;
  delete from care_messages where sender_member_id = p_member;
  delete from family_members where id = p_member;
  return 'member';
end $$;
revoke all on function public.delete_account_membership(uuid) from public, anon, authenticated;
grant execute on function public.delete_account_membership(uuid) to service_role;

-- 3) Practice a conversation: the daily limit counts sessions, so people must not be able to delete them
-- (nothing in the app does; account deletion still removes them by cascade).
drop policy if exists rehearsal_own_delete on public.rehearsal_sessions;
-- A reply in progress: a retry waits for it instead of answering from a transcript that's missing a line.
alter table public.rehearsal_sessions add column if not exists pending_at timestamptz;

-- 4) Care messages: a practice can remove a staff member (or a staff member delete their account) even after they've
-- written to families. Removing the sender used to break the one-sender rule and the whole removal failed.
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.care_messages'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%sender_member_id%' and pg_get_constraintdef(oid) ilike '%sender_staff_id%'
             and conname <> 'care_messages_one_sender'
  loop
    execute format('alter table public.care_messages drop constraint %I', c);
  end loop;
end $$;
alter table public.care_messages drop constraint if exists care_messages_one_sender;
alter table public.care_messages add constraint care_messages_one_sender check (sender_member_id is null or sender_staff_id is null);

-- 5) Someone who was removed (or left) is not a no-account placeholder: nobody else can act for them or see
-- their private medications.
alter table public.family_members add column if not exists left_at timestamptz;

create or replace function public.can_act_for(p_member uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_members m
    where m.id = p_member
      and (m.user_id = auth.uid() or (m.user_id is null and m.left_at is null and is_family_member(m.family_id)))
  );
$$;

create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
declare
  overriding boolean := coalesce(current_setting('familybridge.approving', true), '') = 'on';
  removing boolean := coalesce(current_setting('familybridge.removing', true), '') = 'on';
begin
  if new.family_id <> old.family_id then raise exception 'cannot reassign a family member account'; end if;
  if new.user_id is distinct from old.user_id and not (removing and new.user_id is null) then
    raise exception 'cannot reassign a family member account';
  end if;
  if new.left_at is distinct from old.left_at and not removing then
    raise exception 'use remove_member to remove someone';
  end if;
  if new.role <> old.role and old.user_id is not null and not overriding then
    raise exception 'roles are set when someone joins and cannot be changed';
  end if;
  if new.status <> old.status and not overriding then
    raise exception 'use approve_member to change membership status';
  end if;
  return new;
end $$;

create or replace function public.remove_member(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare target family_members;
begin
  select * into target from family_members where id = p_member;
  if target.id is null or target.user_id is null then raise exception 'no such member'; end if;
  if target.user_id <> auth.uid() and not is_family_approver(target.family_id) then
    raise exception 'only a parent or partner can remove someone';
  end if;
  perform set_config('familybridge.removing', 'on', true);
  update family_members set user_id = null, left_at = now() where id = p_member;
  delete from push_tokens where user_id = target.user_id
    and not exists (select 1 from family_members m where m.user_id = target.user_id and m.status = 'active')
    and not exists (select 1 from org_staff o where o.user_id = target.user_id and o.status = 'active');
end $$;
revoke all on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;

-- 6) With no parent/partner account left, other family members stand in — but never the person in recovery
-- (they'd be approving their own money requests and new members).
create or replace function public.is_family_approver(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid() and status = 'active'
                 and (role in ('parent', 'spouse', 'grandparent')
                      or (role <> 'recovery'
                          and not exists (select 1 from family_members a where a.family_id = fid and a.status = 'active'
                                          and a.user_id is not null and a.role in ('parent', 'spouse', 'grandparent')))));
$$;

create or replace function public.approve_member(p_member uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  target family_members;
begin
  select * into target from family_members where id = p_member;
  if target.id is null or target.status <> 'pending' then raise exception 'no pending request'; end if;
  if my_member_id(target.family_id) is null then raise exception 'not a member of this family'; end if;
  -- Parents/partners approve. If the family has none with an account, other members can (not the person in recovery).
  if not is_family_approver(target.family_id) then
    raise exception 'only a parent or partner can approve new members';
  end if;
  if p_approve then
    perform set_config('familybridge.approving', 'on', true);
    update family_members set status = 'active' where id = p_member;
  else
    delete from family_members where id = p_member;
  end if;
end $$;
revoke all on function public.approve_member(uuid, boolean) from public, anon;
grant execute on function public.approve_member(uuid, boolean) to authenticated;

-- 7) Money requests: the person asking must be in the family, and nobody can log a request as another parent/partner
-- (that removed the second approval: Mom logs "Dad asked", then Mom's yes alone approves it).
create or replace function public.guard_finance_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.family_id);
  k text;
  approvers int;
  needed int;
  yes int;
  no int;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from family_members where id = new.requester_id and family_id = new.family_id) then
      raise exception 'the person asking must be in this family';
    end if;
    -- Logging a request "for" another parent/partner would take their vote away; they log their own.
    if me is not null and new.requester_id <> me and exists (
      select 1 from family_members where id = new.requester_id and user_id is not null and status = 'active'
        and role in ('parent', 'spouse', 'grandparent')) then
      raise exception 'a parent or partner logs their own money requests';
    end if;
    new.status := 'pending';
    new.votes := '{}';
    new.receipt_confirmed := false;
    new.decided_at := null;
    return new;
  end if;

  -- Request details are fixed once created.
  new.requester_id := old.requester_id;
  new.amount := old.amount;
  new.purpose := old.purpose;
  new.pay_to := old.pay_to;
  new.category := old.category;
  new.created_at := old.created_at;

  -- Only the caller's own vote is taken from the update; everyone else's votes come from the database.
  -- (Two parents voting at once from stale copies then both count, instead of one being rejected.)
  if (old.votes -> me::text) is distinct from (new.votes -> me::text) then
    if me is null then raise exception 'you can only cast your own vote'; end if;
    if me = old.requester_id then raise exception 'you cannot vote on your own request'; end if;
    if not exists (select 1 from family_members where id = me and role in ('parent','spouse','grandparent')) then
      raise exception 'only parents or partners vote on money';
    end if;
  end if;
  new.votes := case
    when me is null then old.votes
    when new.votes ? me::text then (old.votes - me::text) || jsonb_build_object(me::text, new.votes -> me::text)
    else old.votes - me::text
  end;

  if old.status = 'pending' then
    select count(*) into approvers from family_members
      where family_id = new.family_id and role in ('parent','spouse','grandparent') and id <> new.requester_id
        and status = 'active' and user_id is not null;
    select greatest(1, least(coalesce((f.finance_rules ->> 'approvalsNeeded')::int, 2), greatest(approvers, 1))) into needed
      from families f where f.id = new.family_id;
    select count(*) filter (where v.value = 'yes'), count(*) filter (where v.value = 'no') into yes, no
      from jsonb_each_text(new.votes) v
      join family_members m on m.id::text = v.key and m.role in ('parent','spouse','grandparent') and m.id <> new.requester_id
        and m.family_id = new.family_id and m.status = 'active' and m.user_id is not null;
    new.status := case when yes >= needed then 'approved' when no > approvers - needed then 'declined' else 'pending' end;
    new.decided_at := case when new.status <> 'pending' then now() else null end;
  else
    new.status := old.status;
    new.decided_at := old.decided_at;
    new.votes := old.votes;
  end if;
  return new;
end $$;

-- 8) Family Plus per subscriber. family_subscriptions keeps one row per family (what the app reads); the webhook now
-- derives it from every active member's own subscription, so one parent's cancellation or refund doesn't end Plus
-- while another parent is still paying. Written only by the RevenueCat webhook (service role).
create table if not exists public.plus_subscribers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  product_id text,
  active_until timestamptz,
  period_start timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.plus_subscribers enable row level security;
insert into public.plus_subscribers (user_id, product_id, active_until, period_start, updated_at)
select distinct on (subscriber_user_id) subscriber_user_id, product_id, active_until, period_start, updated_at
  from public.family_subscriptions
 where subscriber_user_id is not null
 order by subscriber_user_id, active_until desc nulls last
on conflict (user_id) do nothing;

-- 9) Medications backfilled from their first dose were stamped at UTC midnight, which is the evening before in US time
-- zones, so adherence counted a day before the first dose. Move those to noon UTC (the same calendar day everywhere
-- in the Americas).
update public.medications m set created_at = m.created_at + interval '12 hours'
 where m.created_at = date_trunc('day', m.created_at at time zone 'UTC') at time zone 'UTC'
   and exists (select 1 from public.dose_logs d where d.med_id = m.id and d.day = (m.created_at at time zone 'UTC')::date);

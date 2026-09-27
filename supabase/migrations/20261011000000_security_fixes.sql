-- Security and data-integrity fixes from the 2026-09 review.

-- 1) Family settings: only parents/partners (approvers) may change the money rules, name or invite code, and
--    Family Insights can only be switched through set_insights_enabled. Everyone can still update the shared
--    relapse plan, next family meeting and recovery start day.
create or replace function public.guard_family_update()
returns trigger language plpgsql as $$
begin
  -- Only direct app writes are checked (security-definer RPCs and the service role run as other roles).
  if current_user in ('authenticated', 'anon') then
    if new.insights_enabled is distinct from old.insights_enabled or new.insights_enabled_by is distinct from old.insights_enabled_by then
      raise exception 'use set_insights_enabled to change Family Insights';
    end if;
    if not is_family_approver(old.id)
       and (new.finance_rules is distinct from old.finance_rules or new.name is distinct from old.name or new.invite_code is distinct from old.invite_code) then
      raise exception 'only a parent or partner can change family settings';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_family_update on public.families;
create trigger guard_family_update before update on public.families for each row execute function public.guard_family_update();

-- 2) Money votes: at least one approval is always needed, and only approvers with an account count
--    (a no-account placeholder can never vote, so counting them could block every request).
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

  for k in select key from jsonb_each_text(new.votes) loop
    if (old.votes -> k) is distinct from (new.votes -> k) then
      if k <> me::text then raise exception 'you can only cast your own vote'; end if;
      if me = old.requester_id then raise exception 'you cannot vote on your own request'; end if;
      if not exists (select 1 from family_members where id = me and role in ('parent','spouse','grandparent')) then
        raise exception 'only parents or partners vote on money';
      end if;
    end if;
  end loop;
  for k in select key from jsonb_each_text(old.votes) loop
    if not (new.votes ? k) and k <> me::text then raise exception 'you can only remove your own vote'; end if;
  end loop;

  if old.status = 'pending' then
    select count(*) into approvers from family_members
      where family_id = new.family_id and role in ('parent','spouse','grandparent') and id <> new.requester_id
        and status = 'active' and user_id is not null;
    select greatest(1, least(coalesce((f.finance_rules ->> 'approvalsNeeded')::int, 2), greatest(approvers, 1))) into needed
      from families f where f.id = new.family_id;
    select count(*) filter (where v.value = 'yes'), count(*) filter (where v.value = 'no') into yes, no
      from jsonb_each_text(new.votes) v
      join family_members m on m.id::text = v.key and m.role in ('parent','spouse','grandparent') and m.id <> new.requester_id;
    new.status := case when yes >= needed then 'approved' when no > approvers - needed then 'declined' else 'pending' end;
    new.decided_at := case when new.status <> 'pending' then now() else null end;
  else
    new.status := old.status;
    new.decided_at := old.decided_at;
    new.votes := old.votes;
  end if;
  return new;
end $$;

-- Decided money requests are part of the family's record: only a parent/partner may delete them
-- (the requester can still withdraw their own pending request).
create or replace function public.guard_finance_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return old; end if; -- cascades (family/account deletion)
  if current_user not in ('authenticated', 'anon') then return old; end if;
  if old.status = 'pending' and old.requester_id = my_member_id(old.family_id) then return old; end if;
  if is_family_approver(old.family_id) then return old; end if;
  raise exception 'only a parent or partner can delete a money request';
end $$;
drop trigger if exists guard_finance_delete on public.finance_requests;
create trigger guard_finance_delete before delete on public.finance_requests for each row execute function public.guard_finance_delete();

-- 3) Crisis reports: track which sessions have been reported, so reports keep coming after the 20th.
alter table public.crisis_sessions add column if not exists reported_at timestamptz;
update public.crisis_sessions s set reported_at = coalesce(s.reported_at, now())
  where exists (select 1 from crisis_session_reports r where r.session_id = s.id);

-- 4) Removing people.
-- Family: a parent/partner can remove a member (or anyone can leave). The member's history stays, as a
-- no-account name, but their account loses access.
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
  update family_members set user_id = null where id = p_member;
  delete from push_tokens where user_id = target.user_id
    and not exists (select 1 from family_members m where m.user_id = target.user_id and m.status = 'active')
    and not exists (select 1 from org_staff o where o.user_id = target.user_id and o.status = 'active');
end $$;
revoke all on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;

-- Practice: the owner can remove a staff member (not themselves).
create or replace function public.remove_staff(p_staff uuid)
returns void language plpgsql security definer set search_path = public as $$
declare target org_staff;
begin
  select * into target from org_staff where id = p_staff;
  if target.id is null then raise exception 'no such staff member'; end if;
  if not is_org_owner(target.org_id) then raise exception 'only the practice owner can remove staff'; end if;
  if target.user_id = auth.uid() then raise exception 'you cannot remove yourself'; end if;
  delete from org_staff where id = p_staff;
end $$;
revoke all on function public.remove_staff(uuid) from public, anon;
grant execute on function public.remove_staff(uuid) to authenticated;

-- 5) Family chat: only known message kinds, the respect filter applies to every one, and pause notices
--    (posted without a sender) must come from a family member.
create or replace function public.guard_chat_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare so uuid;
begin
  if new.kind not in ('message', 'pause', 'win') then raise exception 'unknown message kind'; end if;
  if new.sender_staff_id is not null then
    -- A professional posting as themselves, in a family that shares chat with their practice.
    select org_id into so from org_staff where id = new.sender_staff_id and user_id = auth.uid() and status = 'active';
    if so is null then raise exception 'you can only post as yourself'; end if;
    if not exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = so and l.status = 'active'
                   and (l.expires_at is null or l.expires_at > now()) and coalesce((l.scopes ->> 'chat')::boolean, false)) then
      raise exception 'this family has not shared chat with your practice';
    end if;
    new.org_id := so;
    new.member_id := null;
    new.kind := 'message';
  elsif new.member_id is null then
    if new.kind <> 'pause' then raise exception 'system messages are pause notices only'; end if;
    if my_member_id(new.family_id) is null then raise exception 'you can only post in your own family'; end if;
    new.org_id := null;
  elsif new.member_id <> my_member_id(new.family_id) then
    raise exception 'you can only post as yourself';
  else
    new.org_id := null;
  end if;
  if new.reply_to is not null and not exists (select 1 from chat_messages m where m.id = new.reply_to and m.family_id = new.family_id) then
    new.reply_to := null;
  end if;
  if chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;

-- 6) Practice: conversation practice voice use is counted atomically.
alter table public.rehearsal_sessions add column if not exists spoken integer not null default 0;

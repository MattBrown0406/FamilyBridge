-- Two phones editing at once: merge each person's own change instead of letting the last write win.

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

-- Boundaries: each person's agreement is theirs to set (or a no-account member's, set on their behalf);
-- everyone else's agreements are kept from the database.
create or replace function public.merge_boundary_agreements()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare
  me uuid := my_member_id(new.family_id);
  merged jsonb := old.agreements;
  k text;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  for k in select key from jsonb_each(new.agreements) union select key from jsonb_each(old.agreements) loop
    if k = me::text or exists (select 1 from family_members m where m.id::text = k and m.family_id = new.family_id and m.user_id is null) then
      merged := case when new.agreements ? k then merged || jsonb_build_object(k, new.agreements -> k) else merged - k end;
    end if;
  end loop;
  new.agreements := merged;
  return new;
end $$;
drop trigger if exists merge_boundary_agreements on public.boundaries;
create trigger merge_boundary_agreements before update on public.boundaries for each row execute function public.merge_boundary_agreements();

-- Wins: a cheer is yours to add or remove; others' cheers are kept.
create or replace function public.merge_win_cheers()
returns trigger language plpgsql set search_path = public as $$  -- runs as the caller, so it can tell app writes apart
declare me uuid := my_member_id(new.family_id);
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  new.cheers := array(select x from unnest(old.cheers) x where x is distinct from me)
                || case when me = any(new.cheers) then array[me] else '{}'::uuid[] end;
  return new;
end $$;
drop trigger if exists merge_win_cheers on public.wins;
create trigger merge_win_cheers before update on public.wins for each row execute function public.merge_win_cheers();

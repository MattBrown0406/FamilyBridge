-- Server-side enforcement of the accountability rules, plus realtime + coach limits.

-- Members can act for themselves, or for a placeholder member (no account, e.g. a younger child).
create or replace function public.can_act_for(p_member uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from family_members m
    where m.id = p_member
      and (m.user_id = auth.uid() or (m.user_id is null and is_family_member(m.family_id)))
  );
$$;

-- family_members: add placeholder members; update names/goals; never hijack another account.
drop policy if exists members_insert_placeholder on public.family_members;
create policy members_insert_placeholder on public.family_members for insert
  with check (public.is_family_member(family_id) and user_id is null);
drop policy if exists members_update_self on public.family_members;
drop policy if exists members_update on public.family_members;
create policy members_update on public.family_members for update
  using (public.is_family_member(family_id)) with check (public.is_family_member(family_id));

create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
begin
  if new.user_id is distinct from old.user_id or new.family_id <> old.family_id then
    raise exception 'cannot reassign a family member account';
  end if;
  if new.role <> old.role and old.user_id is not null and old.user_id <> auth.uid() then
    raise exception 'only that person can change their own role';
  end if;
  return new;
end $$;
drop trigger if exists guard_member_update on public.family_members;
create trigger guard_member_update before update on public.family_members
  for each row execute function public.guard_member_update();

-- Money: votes are per-person, requester can't approve their own request, status is computed here.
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
      where family_id = new.family_id and role in ('parent','spouse','grandparent') and id <> new.requester_id;
    select least(coalesce((f.finance_rules ->> 'approvalsNeeded')::int, 2), greatest(approvers, 1)) into needed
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
drop trigger if exists guard_finance_request on public.finance_requests;
create trigger guard_finance_request before insert or update on public.finance_requests
  for each row execute function public.guard_finance_request();

-- Medications: owner (or placeholder) manages; others only see shared ones.
drop policy if exists meds_write on public.medications;
create policy meds_write on public.medications for all
  using (public.can_act_for(member_id)) with check (public.can_act_for(member_id) and public.is_family_member(family_id));

alter table public.dose_logs enable row level security;
drop policy if exists family_rw on public.dose_logs;
drop policy if exists doses_read on public.dose_logs;
create policy doses_read on public.dose_logs for select using (
  exists (select 1 from medications m where m.id = med_id and public.is_family_member(m.family_id)
          and (m.share_with_family or public.can_act_for(m.member_id))));
drop policy if exists doses_write on public.dose_logs;
create policy doses_write on public.dose_logs for all
  using (exists (select 1 from medications m where m.id = med_id and public.can_act_for(m.member_id)))
  with check (exists (select 1 from medications m where m.id = med_id and m.family_id = dose_logs.family_id and public.can_act_for(m.member_id)));

-- Chat: same respect filter as the app (src/lib/moderation.ts), enforced on insert.
create or replace function public.chat_is_abusive(p text)
returns boolean language plpgsql immutable as $$
declare t text := lower(p);
begin
  t := regexp_replace(t, '\m([a-z0-9@$!*])[.\-_* ]', '\1', 'g');
  t := translate(t, '013457@$!', 'oieastasi');
  t := regexp_replace(t, '\*', '', 'g');
  t := regexp_replace(t, '([a-z])\1{2,}', '\1', 'g');
  return t ~ '\m(f+u+c*k+\w*|fck\w*|fuk\w*|motherf\w*|sh+i+t+(s|ty|ting|head|show|bag)?|bullshit|b+i+t+c+h+(es|y|ing)?|bastard\w*|a+s+s+h+o+l+e+\w*|dick(head)?s?|cunt\w*|whore\w*|slut\w*|twat\w*|stfu|gtfo|wtf)\M'
      or t ~ '\m(junkie|junky|crackhead|crack\s*head|tweaker|pillhead|druggie|drunkard|dope\s*fiend)s?\M'
      or t ~ '\m(you(''| a)?re|your|ur|you|such an?)\s+(a\s+|an\s+|so\s+|such\s+a\s+)?(worthless|pathetic|loser|idiot|stupid|moron|disgusting|useless|failure|disgrace|liar|embarrassment|psycho|retard\w*|trash|garbage)\M'
      or t ~ '\m(i(''| a)?ll|i will|i''m going to|im going to|gonna|going to)\s+(kill|hurt|beat|hit|punch|slap|destroy|end)\s+(you|u|him|her|them)\M'
      or t ~ '\m(kill|hurt) (yourself|urself)\M|\mkys\M|\mwatch your back\M'
      or t ~ '\m(shut up|shut your mouth|nobody (cares|loves you|wants you)|no one (cares|loves you|wants you)|i hate you|go to hell|drop dead|you disgust me|you make me sick)\M';
end $$;

create or replace function public.guard_chat_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.member_id is null then
    if new.kind <> 'pause' then raise exception 'system messages are pause notices only'; end if;
  elsif new.member_id <> my_member_id(new.family_id) then
    raise exception 'you can only post as yourself';
  end if;
  if new.kind = 'message' and chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;
drop trigger if exists guard_chat_message on public.chat_messages;
create trigger guard_chat_message before insert on public.chat_messages
  for each row execute function public.guard_chat_message();
-- Messages are a record: no editing or deleting by clients.
drop policy if exists family_rw on public.chat_messages;
drop policy if exists chat_read on public.chat_messages;
create policy chat_read on public.chat_messages for select using (public.is_family_member(family_id));
drop policy if exists chat_insert on public.chat_messages;
create policy chat_insert on public.chat_messages for insert with check (public.is_family_member(family_id));

-- Coach: authenticated only, 60 questions per person per day.
create table if not exists public.coach_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.coach_usage enable row level security;

create or replace function public.bump_coach_usage(p_limit int default 60)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then return false; end if;
  insert into coach_usage(user_id, day, count) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = coach_usage.count + 1
  returning count into n;
  return n <= p_limit;
end $$;
revoke all on function public.bump_coach_usage(int) from public, anon;
grant execute on function public.bump_coach_usage(int) to authenticated;

-- Live updates across the family's phones.
do $$
declare t text;
begin
  foreach t in array array['families','family_members','finance_requests','meeting_logs','appointments','medications','dose_logs','chat_messages','boundaries','goals','agenda_items','wins','check_ins','care_contacts'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

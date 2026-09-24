-- 1) Member approval: people who join with the invite code wait until a parent/partner approves them.
alter table public.family_members add column if not exists status text not null default 'active'
  check (status in ('active', 'pending'));

create or replace function public.is_family_member(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid() and status = 'active');
$$;

create or replace function public.my_member_id(fid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select id from family_members where family_id = fid and user_id = auth.uid() and status = 'active' limit 1;
$$;

-- Pending people can see their own row and the family's name (to show "waiting for approval").
drop policy if exists members_read_self on public.family_members;
create policy members_read_self on public.family_members for select using (user_id = auth.uid());
drop policy if exists families_read_pending on public.families;
create policy families_read_pending on public.families for select
  using (exists (select 1 from family_members m where m.family_id = families.id and m.user_id = auth.uid()));

create or replace function public.join_family(p_code text, p_member_name text, p_role text, p_relation text)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into fid from families where invite_code = upper(trim(p_code));
  if fid is null then raise exception 'invalid invite code'; end if;
  insert into family_members(family_id, user_id, name, role, relation, status)
  values (fid, auth.uid(), p_member_name, p_role, p_relation, 'pending')
  on conflict (family_id, user_id) do nothing;
  return fid;
end $$;

-- Status only changes through approve_member.
create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
begin
  if new.user_id is distinct from old.user_id or new.family_id <> old.family_id then
    raise exception 'cannot reassign a family member account';
  end if;
  if new.role <> old.role and old.user_id is not null then
    raise exception 'roles are set when someone joins and cannot be changed';
  end if;
  if new.status <> old.status and coalesce(current_setting('familybridge.approving', true), '') <> 'on' then
    raise exception 'use approve_member to change membership status';
  end if;
  return new;
end $$;

create or replace function public.approve_member(p_member uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  target family_members;
  me family_members;
  approver_count int;
begin
  select * into target from family_members where id = p_member;
  if target.id is null or target.status <> 'pending' then raise exception 'no pending request'; end if;
  select * into me from family_members where family_id = target.family_id and user_id = auth.uid() and status = 'active';
  if me.id is null then raise exception 'not a member of this family'; end if;
  select count(*) into approver_count from family_members
    where family_id = target.family_id and status = 'active' and user_id is not null and role in ('parent', 'spouse', 'grandparent');
  -- Parents/partners approve. If the family has none with an account yet, any active member can.
  if approver_count > 0 and me.role not in ('parent', 'spouse', 'grandparent') then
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

-- 2) Receipt photos: private bucket, one folder per family.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/heic', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists receipts_read on storage.objects;
create policy receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.is_family_member(((storage.foldername(name))[1])::uuid));
drop policy if exists receipts_insert on storage.objects;
create policy receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.is_family_member(((storage.foldername(name))[1])::uuid));

-- 3) Push tokens (one row per device).
create table if not exists public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null default 'ios',
  updated_at timestamptz not null default now()
);
alter table public.push_tokens enable row level security;
drop policy if exists push_tokens_own on public.push_tokens;
create policy push_tokens_own on public.push_tokens for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 4) Subscriptions: one subscriber unlocks the whole family. Written only by the RevenueCat webhook.
create table if not exists public.family_subscriptions (
  family_id uuid primary key references public.families(id) on delete cascade,
  subscriber_user_id uuid references auth.users(id) on delete set null,
  product_id text,
  active_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.family_subscriptions enable row level security;
drop policy if exists subs_read on public.family_subscriptions;
create policy subs_read on public.family_subscriptions for select using (public.is_family_member(family_id));

create or replace function public.family_is_premium(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_subscriptions where family_id = fid and active_until > now());
$$;

-- Coach: 10 questions/day free, 60/day with a family subscription.
create or replace function public.bump_coach_usage(p_limit int default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n int;
  premium boolean;
  lim int;
begin
  if auth.uid() is null then return false; end if;
  select coalesce(bool_or(family_is_premium(family_id)), false) into premium
    from family_members where user_id = auth.uid() and status = 'active';
  lim := case when premium then 60 else 10 end;
  insert into coach_usage(user_id, day, count) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = coach_usage.count + 1
  returning count into n;
  return n <= lim;
end $$;
revoke all on function public.bump_coach_usage(int) from public, anon;
grant execute on function public.bump_coach_usage(int) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'family_subscriptions') then
    alter publication supabase_realtime add table public.family_subscriptions;
  end if;
end $$;

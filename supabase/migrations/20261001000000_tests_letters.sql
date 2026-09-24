-- Drug test tracking + intervention letters.

-- New sharing area "tests". Existing links inherit whatever they chose for appointments
-- (drug tests used to be logged as an appointment kind).
alter table public.family_links alter column scopes set default
  '{"money":true,"meetings":true,"appointments":true,"meds":true,"plan":true,"checkins":true,"tests":true,"chat":false}';
update public.family_links
   set scopes = scopes || jsonb_build_object('tests', coalesce((scopes ->> 'appointments')::boolean, false))
 where not (scopes ? 'tests');

/* ---------- Drug tests ---------- */
create table if not exists public.drug_tests (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('urine', 'saliva', 'breath', 'hair', 'blood', 'patch')),
  source text not null default 'home' check (source in ('home', 'lab', 'program')),
  result text not null check (result in ('negative', 'positive', 'dilute', 'missed', 'refused', 'pending')),
  substances text[] not null default '{}',
  observed boolean not null default false,
  note text check (char_length(note) <= 1000),
  logged_by_member uuid references public.family_members(id) on delete set null,
  logged_by_staff uuid references public.org_staff(id) on delete set null,
  created_at timestamptz not null default now(),
  check (logged_by_member is null or logged_by_staff is null)
);
create index if not exists drug_tests_family_day on public.drug_tests(family_id, day desc);
alter table public.drug_tests enable row level security;

-- Staff ids that belong to the signed-in professional.
create or replace function public.is_my_staff_id(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_staff where id = sid and user_id = auth.uid() and status = 'active');
$$;

create policy tests_read on public.drug_tests for select
  using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'tests'));

-- Families log as themselves; professionals log as themselves on families that share "tests".
create policy tests_insert on public.drug_tests for insert with check (
  (logged_by_staff is null and logged_by_member = public.my_member_id(family_id))
  or (logged_by_member is null and public.is_my_staff_id(logged_by_staff) and public.pro_can_view(family_id, 'tests')));

-- Accountability: only whoever logged a result can correct or remove it.
-- A result a professional logged can't be changed by the family.
create policy tests_update on public.drug_tests for update
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff)))
  with check ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff)));
create policy tests_delete on public.drug_tests for delete
  using ((logged_by_member is not null and logged_by_member = public.my_member_id(family_id))
         or (logged_by_staff is not null and public.is_my_staff_id(logged_by_staff)));

-- Nobody can re-assign who logged a result, or move it to another family.
create or replace function public.guard_drug_test()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.family_id := old.family_id;
    new.logged_by_member := old.logged_by_member;
    new.logged_by_staff := old.logged_by_staff;
    new.created_at := old.created_at;
  else
    new.created_at := now();
  end if;
  new.substances := coalesce(new.substances, '{}');
  if new.result <> 'positive' then new.substances := '{}'; end if;
  return new;
end $$;
drop trigger if exists guard_drug_test on public.drug_tests;
create trigger guard_drug_test before insert or update on public.drug_tests
  for each row execute function public.guard_drug_test();

/* ---------- Intervention letters ---------- */
create table if not exists public.intervention_letters (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  author_id uuid not null references public.family_members(id) on delete cascade,
  recipient text not null default '' check (char_length(recipient) <= 80),
  body text not null default '' check (char_length(body) <= 20000),
  status text not null default 'draft' check (status in ('draft', 'ready')),
  share_family boolean not null default false,
  share_pro boolean not null default false,
  feedback jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists letters_family on public.intervention_letters(family_id);
alter table public.intervention_letters enable row level security;

-- Is the signed-in person the one in recovery? Letters are written *to* them, so they never see them.
create or replace function public.i_am_recovery(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where family_id = fid and user_id = auth.uid() and role = 'recovery');
$$;

create policy letters_read on public.intervention_letters for select using (
  author_id = public.my_member_id(family_id)
  or (share_family and public.is_family_member(family_id) and not public.i_am_recovery(family_id))
  or (share_pro and public.pro_can_view(family_id, null)));
create policy letters_insert on public.intervention_letters for insert
  with check (author_id = public.my_member_id(family_id) and not public.i_am_recovery(family_id));
create policy letters_update on public.intervention_letters for update
  using (author_id = public.my_member_id(family_id))
  with check (author_id = public.my_member_id(family_id));
create policy letters_delete on public.intervention_letters for delete
  using (author_id = public.my_member_id(family_id));

create or replace function public.touch_letter()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.family_id := old.family_id;
    new.author_id := old.author_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists touch_letter on public.intervention_letters;
create trigger touch_letter before insert or update on public.intervention_letters
  for each row execute function public.touch_letter();

revoke all on function public.is_my_staff_id(uuid) from public, anon;
revoke all on function public.i_am_recovery(uuid) from public, anon;
grant execute on function public.is_my_staff_id(uuid) to authenticated;
grant execute on function public.i_am_recovery(uuid) to authenticated;

-- Live updates.
do $$
declare t text;
begin
  foreach t in array array['drug_tests', 'intervention_letters'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

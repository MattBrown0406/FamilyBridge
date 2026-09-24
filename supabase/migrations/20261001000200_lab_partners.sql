-- Lab partner integration: families register a saliva/urine kit, the lab sends the result to the
-- lab-results function when it's final, and it appears in Drug Tests as a locked, lab-verified result.

create table if not exists public.lab_partners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  -- sha256 hex of the key the lab sends in the x-lab-key header. The key itself is never stored.
  key_hash text not null,
  active boolean not null default false,
  kit_kinds text[] not null default '{saliva}',
  created_at timestamptz not null default now()
);
alter table public.lab_partners enable row level security;
-- Families only need to know which labs are live (never the key hash).
create or replace function public.active_labs()
returns table (id uuid, name text, slug text, kit_kinds text[]) language sql stable security definer set search_path = public as $$
  select id, name, slug, kit_kinds from lab_partners where active order by name;
$$;
revoke all on function public.active_labs() from public, anon;
grant execute on function public.active_labs() to authenticated;

-- Lab-verified results: not logged by a family member or professional.
alter table public.drug_tests add column if not exists lab_id uuid references public.lab_partners(id) on delete set null;
alter table public.drug_tests add column if not exists external_ref text;
alter table public.drug_tests add column if not exists report_url text;
create unique index if not exists drug_tests_lab_ref on public.drug_tests(lab_id, external_ref) where lab_id is not null;

create table if not exists public.lab_kits (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  lab_id uuid not null references public.lab_partners(id) on delete cascade,
  kit_code text not null check (kit_code ~ '^[A-Za-z0-9-]{4,40}$'),
  status text not null default 'registered' check (status in ('registered', 'collected', 'received', 'resulted', 'rejected')),
  registered_by uuid references public.family_members(id) on delete set null,
  test_id uuid references public.drug_tests(id) on delete set null,
  status_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (lab_id, kit_code)
);
create index if not exists lab_kits_family on public.lab_kits(family_id);
alter table public.lab_kits enable row level security;

create policy kits_read on public.lab_kits for select using (public.is_family_member(family_id) or public.pro_can_view(family_id, 'tests'));
-- Registering a kit ties the lab's result to this family. Status and results only ever come from the lab.
create or replace function public.register_lab_kit(p_family uuid, p_member uuid, p_lab uuid, p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare kid uuid;
begin
  if my_member_id(p_family) is null then raise exception 'not a member of this family'; end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and status = 'active') then raise exception 'unknown member'; end if;
  if not exists (select 1 from lab_partners where id = p_lab and active) then raise exception 'lab not available'; end if;
  insert into lab_kits(family_id, member_id, lab_id, kit_code, registered_by)
  values (p_family, p_member, p_lab, upper(trim(p_code)), my_member_id(p_family))
  returning id into kid;
  return kid;
exception when unique_violation then
  raise exception 'kit already registered';
end $$;
revoke all on function public.register_lab_kit(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.register_lab_kit(uuid, uuid, uuid, text) to authenticated;

-- A registered kit that hasn't been used yet can be removed by whoever registered it.
create policy kits_delete on public.lab_kits for delete using (status = 'registered' and registered_by = public.my_member_id(family_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'lab_kits') then
    alter publication supabase_realtime add table public.lab_kits;
  end if;
end $$;

-- Lab fields can't be changed after the fact.
create or replace function public.guard_drug_test()
returns trigger language plpgsql as $$
begin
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
  end if;
  new.substances := coalesce(new.substances, '{}');
  if new.result <> 'positive' then new.substances := '{}'; end if;
  return new;
end $$;

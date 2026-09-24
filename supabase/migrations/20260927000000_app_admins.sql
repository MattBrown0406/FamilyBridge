-- FamilyBridge app administrators (account management) + an audit trail of everything they do.
-- Admins are granted by user id (not email) because sign-ups are auto-confirmed.

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
drop policy if exists admins_self on public.app_admins;
create policy admins_self on public.app_admins for select using (user_id = auth.uid());

create or replace function public.is_app_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where user_id = auth.uid());
$$;
revoke all on function public.is_app_admin() from public, anon;
grant execute on function public.is_app_admin() to authenticated;

create table if not exists public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid references auth.users(id) on delete set null,
  admin_email text,
  action text not null,
  target_type text not null,
  target_id text,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
alter table public.admin_audit enable row level security;
drop policy if exists audit_read on public.admin_audit;
create policy audit_read on public.admin_audit for select using (is_app_admin());
-- Writes happen only in the admin edge function (service role); no client insert/update/delete.

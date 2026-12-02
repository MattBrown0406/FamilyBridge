-- FamilyBridge 7.0: feature switches (track B). Turn a feature on or off without a new build: for everyone (global),
-- for families at one stage (stage), or for one family (family). The app reads its resolved set at launch and when its
-- family changes (my_feature_switches), keeps a copy for offline, and falls back to the defaults coded in the app
-- (src/lib/featureSwitches.ts) for any key without a row. Crisis and help features are coded to stay on whatever a
-- row says, so no switch, old copy or missing network can hide them.
--
-- Additive only: a new table and new functions. Older app builds never read them.
--
-- Matt flips switches in the admin portal (Settings → Feature switches), or in SQL:
--   select admin_set_feature_switch('talk_tab', 'global', null, null, false);           -- off for everyone
--   select admin_set_feature_switch('talk_tab', 'stage', 'recovery', null, true);         -- on for families in recovery
--   select admin_set_feature_switch('talk_tab', 'family', null, '<family uuid>', true);   -- on for one family
--   select admin_clear_feature_switch('talk_tab', 'family', null, '<family uuid>');       -- back to the stage/global value
-- (as an app admin; with the service role, insert/update/delete feature_switches rows directly).

create table if not exists public.feature_switches (
  id uuid primary key default gen_random_uuid(),
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,47}$'),
  scope text not null check (scope in ('global', 'stage', 'family')),
  stage text check (stage is null or stage in ('active', 'treatment', 'recovery')),
  family_id uuid references public.families(id) on delete cascade,
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint feature_switches_scope_shape check (
    (scope = 'global' and stage is null and family_id is null)
    or (scope = 'stage' and stage is not null and family_id is null)
    or (scope = 'family' and stage is null and family_id is not null))
);
-- One row per key and target (a global row, a row per stage, a row per family).
create unique index if not exists feature_switches_one_per_target
  on public.feature_switches (key, scope, coalesce(stage, ''), coalesce(family_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists feature_switches_family on public.feature_switches (family_id) where family_id is not null;
create index if not exists feature_switches_updated_by on public.feature_switches (updated_by);

alter table public.feature_switches enable row level security;
-- Members read the global and stage rows and their own family's rows; admins read every row. Nobody writes from the
-- app (the admin functions below and the service role do).
drop policy if exists feature_switches_read on public.feature_switches;
create policy feature_switches_read on public.feature_switches for select to authenticated
  using (scope in ('global', 'stage') or is_family_member(family_id) or is_app_admin());
revoke insert, update, delete, truncate on public.feature_switches from anon, authenticated;
revoke all on public.feature_switches from anon;

/** The switches for a family as one object {key: on}: its family row beats its stage row beats the global row. */
create or replace function public.feature_switches_for(p_family uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(x.key, x.enabled), '{}'::jsonb) from (
    select distinct on (s.key) s.key, s.enabled
      from feature_switches s
      left join families f on f.id = p_family
     where s.scope = 'global'
        or (s.scope = 'stage' and s.stage = f.stage)
        or (s.scope = 'family' and p_family is not null and s.family_id = p_family)
     order by s.key, case s.scope when 'family' then 0 when 'stage' then 1 else 2 end
  ) x;
$$;
revoke all on function public.feature_switches_for(uuid) from public, anon, authenticated;

/**
 * The caller's resolved switches: { family, stage, switches: {key: on} }. A family member gets their family's set; an
 * account with no family (a practice, someone setting up) gets the global rows. Keys without a row are left out: the
 * app's coded default applies to them.
 */
create or replace function public.my_feature_switches()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare fid uuid; st text;
begin
  if auth.uid() is null then raise exception 'not allowed'; end if;
  select m.family_id, f.stage into fid, st
    from family_members m join families f on f.id = m.family_id
   where m.user_id = auth.uid() and m.status = 'active'
   order by m.created_at limit 1;
  return jsonb_build_object('family', fid, 'stage', st, 'switches', feature_switches_for(fid));
end $$;
revoke all on function public.my_feature_switches() from public, anon;
grant execute on function public.my_feature_switches() to authenticated;

/** For the server (edge functions, cron): is `p_key` on for this family, or `p_default` when no row says. */
create or replace function public.feature_on(p_key text, p_family uuid, p_default boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((feature_switches_for(p_family) ->> p_key)::boolean, p_default);
$$;
revoke all on function public.feature_on(text, uuid, boolean) from public, anon, authenticated;

/** Admins: set a switch (insert or change), on the record in admin_audit. */
create or replace function public.admin_set_feature_switch(p_key text, p_scope text, p_stage text, p_family uuid, p_enabled boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; who uuid := auth.uid();
begin
  if not is_app_admin() then raise exception 'admins only'; end if;
  if p_enabled is null then raise exception 'say on or off'; end if;
  select id into rid from feature_switches
   where key = p_key and scope = p_scope and stage is not distinct from p_stage and family_id is not distinct from p_family
   for update;
  if rid is null then
    insert into feature_switches (key, scope, stage, family_id, enabled, updated_by)
    values (p_key, p_scope, p_stage, p_family, p_enabled, who) returning id into rid;
  else
    update feature_switches set enabled = p_enabled, updated_at = now(), updated_by = who where id = rid;
  end if;
  insert into admin_audit (admin_user_id, admin_email, action, target_type, target_id, detail)
  values (who, (select email from app_admins where user_id = who), 'switch.set', 'switch', p_key,
          jsonb_strip_nulls(jsonb_build_object('scope', p_scope, 'stage', p_stage, 'family', p_family, 'on', p_enabled)));
  return rid;
end $$;
revoke all on function public.admin_set_feature_switch(text, text, text, uuid, boolean) from public, anon;
grant execute on function public.admin_set_feature_switch(text, text, text, uuid, boolean) to authenticated;

/** Admins: remove a stage or family row (the next wider row, or the app's default, applies again). */
create or replace function public.admin_clear_feature_switch(p_key text, p_scope text, p_stage text, p_family uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int; who uuid := auth.uid();
begin
  if not is_app_admin() then raise exception 'admins only'; end if;
  delete from feature_switches
   where key = p_key and scope = p_scope and stage is not distinct from p_stage and family_id is not distinct from p_family;
  get diagnostics n = row_count;
  if n > 0 then
    insert into admin_audit (admin_user_id, admin_email, action, target_type, target_id, detail)
    values (who, (select email from app_admins where user_id = who), 'switch.clear', 'switch', p_key,
            jsonb_strip_nulls(jsonb_build_object('scope', p_scope, 'stage', p_stage, 'family', p_family)));
  end if;
  return n > 0;
end $$;
revoke all on function public.admin_clear_feature_switch(text, text, text, uuid) from public, anon;
grant execute on function public.admin_clear_feature_switch(text, text, text, uuid) to authenticated;

/** Admins: every row, with the family's name for family rows (the admin portal's list). */
create or replace function public.admin_feature_switches()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_app_admin() then raise exception 'admins only'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('key', s.key, 'scope', s.scope, 'stage', s.stage, 'family', s.family_id,
                                        'familyName', f.name, 'on', s.enabled, 'updatedAt', s.updated_at)
                     order by s.key, s.scope, s.stage, f.name)
      from feature_switches s left join families f on f.id = s.family_id), '[]'::jsonb);
end $$;
revoke all on function public.admin_feature_switches() from public, anon;
grant execute on function public.admin_feature_switches() to authenticated;

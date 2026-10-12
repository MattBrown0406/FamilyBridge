-- HELD BACK (fourth audit, items 5–6): apply only once no App Store build still reads `families` directly as a
-- professional or selects `organizations` with '*'. Builds 6.0 (1)–(3) do both, so applying this earlier breaks their
-- Professional Hub (including App Review's practice account).
-- To apply: copy into supabase/migrations/ with a new timestamp, then `supabase db push`.

-- 5) Professionals get the family row only through pro_family() (scoped by what the family shares).
drop policy if exists pro_read on public.families;

-- 6) The staff code is the owner's alone (org_staff_code()); every other column stays readable under org_read.
--    NOTE: a column added to organizations later must be granted here too, or selects naming it will fail.
revoke select on public.organizations from public, anon, authenticated;
grant select (id, name, kind, connect_code, created_at, is_crisis_line, brand_name, brand_logo_path, brand_primary,
              brand_accent, white_label_until, plan, plan_until, billing_period) on public.organizations to authenticated;
grant all on public.organizations to service_role;

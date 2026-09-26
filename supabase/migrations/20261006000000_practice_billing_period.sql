-- How often a practice pays for its plan: monthly, quarterly or annual. Billed outside the app and set by an admin;
-- null means it hasn't been recorded (trials, or plans granted before this existed).
alter table public.organizations add column if not exists billing_period text
  check (billing_period in ('monthly', 'quarterly', 'annual'));

-- Plan fields are admin-only, like white label.
create or replace function public.guard_org_update()
returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user in ('authenticated', 'anon') then
    new.white_label_until := old.white_label_until;
    new.is_crisis_line := old.is_crisis_line;
    new.connect_code := old.connect_code;
    new.staff_code := old.staff_code;
    new.plan := old.plan;
    new.plan_until := old.plan_until;
    new.billing_period := old.billing_period;
  end if;
  if new.brand_logo_path is not null and new.brand_logo_path not like new.id::text || '/%' then
    raise exception 'logo must live in the practice''s own folder';
  end if;
  return new;
end $$;

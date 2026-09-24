-- The plan/codes guard applies to app users; the admin function (service role) and database
-- maintenance (postgres) can still change them.
create or replace function public.guard_org_update()
returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user in ('authenticated', 'anon') then
    new.white_label_until := old.white_label_until;
    new.is_crisis_line := old.is_crisis_line;
    new.connect_code := old.connect_code;
    new.staff_code := old.staff_code;
  end if;
  if new.brand_logo_path is not null and new.brand_logo_path not like new.id::text || '/%' then
    raise exception 'logo must live in the practice''s own folder';
  end if;
  return new;
end $$;

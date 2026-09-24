-- Admin-only overrides. Executable by the service role only (the admin edge function), never by app users.

create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
declare overriding boolean := coalesce(current_setting('familybridge.approving', true), '') = 'on';
begin
  if new.user_id is distinct from old.user_id or new.family_id <> old.family_id then
    raise exception 'cannot reassign a family member account';
  end if;
  if new.role <> old.role and old.user_id is not null and not overriding then
    raise exception 'roles are set when someone joins and cannot be changed';
  end if;
  if new.status <> old.status and not overriding then
    raise exception 'use approve_member to change membership status';
  end if;
  return new;
end $$;

create or replace function public.admin_set_member(p_member uuid, p_status text, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('familybridge.approving', 'on', true);
  update family_members set status = coalesce(p_status, status), role = coalesce(p_role, role) where id = p_member;
  if not found then raise exception 'member not found'; end if;
end $$;

create or replace function public.admin_set_staff(p_staff uuid, p_status text, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('familybridge.approving', 'on', true);
  update org_staff set status = coalesce(p_status, status), role = coalesce(p_role, role) where id = p_staff;
  if not found then raise exception 'staff not found'; end if;
end $$;

create or replace function public.admin_regenerate_codes(p_org uuid)
returns void language sql security definer set search_path = public as $$
  update organizations set
    connect_code = upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 8)),
    staff_code = upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 8))
  where id = p_org;
$$;

do $$
declare f text;
begin
  foreach f in array array['admin_set_member(uuid,text,text)', 'admin_set_staff(uuid,text,text)', 'admin_regenerate_codes(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

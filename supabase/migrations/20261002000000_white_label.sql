-- White label: a subscribed practice's families see the practice's logo, name and colors.
-- Practice owners edit their branding any time; it only shows to families while white_label_until
-- is in the future, which only a FamilyBridge admin (service role) can set.

alter table public.organizations add column if not exists brand_name text check (char_length(brand_name) <= 40);
alter table public.organizations add column if not exists brand_logo_path text;
alter table public.organizations add column if not exists brand_primary text check (brand_primary ~ '^#[0-9A-Fa-f]{6}$');
alter table public.organizations add column if not exists brand_accent text check (brand_accent ~ '^#[0-9A-Fa-f]{6}$');
alter table public.organizations add column if not exists white_label_until timestamptz;

-- Owners can't grant themselves the plan (or flip the crisis line, or rotate codes by hand).
create or replace function public.guard_org_update()
returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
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
drop trigger if exists guard_org_update on public.organizations;
create trigger guard_org_update before update on public.organizations
  for each row execute function public.guard_org_update();

-- Logos are public images (they're shown on families' phones), written only by the practice owner.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists branding_insert on storage.objects;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.is_org_owner(((storage.foldername(name))[1])::uuid));
drop policy if exists branding_update on storage.objects;
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.is_org_owner(((storage.foldername(name))[1])::uuid));
drop policy if exists branding_delete on storage.objects;
create policy branding_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and public.is_org_owner(((storage.foldername(name))[1])::uuid));

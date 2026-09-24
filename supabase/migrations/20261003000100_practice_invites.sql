-- "Invite to become a client": a practice in a 24-hour SOS session (or any live connection) invites
-- the family to continue as ongoing clients. It's a handoff from the practice to itself, so the
-- family approves it the same way and chooses what to share; accepting makes the link ongoing.

alter table public.care_handoffs add column if not exists kind text not null default 'handoff' check (kind in ('handoff', 'invite'));

create or replace function public.invite_to_practice(p_family uuid, p_org uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare o record; hid uuid;
begin
  if not is_org_staff(p_org) or not exists (
    select 1 from family_links where family_id = p_family and org_id = p_org and status = 'active' and (expires_at is null or expires_at > now())) then
    raise exception 'not your family';
  end if;
  if exists (select 1 from family_links where family_id = p_family and org_id = p_org and status = 'active' and kind = 'ongoing') then
    raise exception 'already a client';
  end if;
  if exists (select 1 from care_handoffs where family_id = p_family and to_org = p_org and status = 'pending') then raise exception 'already pending'; end if;
  select id, coalesce(brand_name, name) display, kind into o from organizations where id = p_org;
  insert into care_handoffs(family_id, from_org, to_org, from_org_name, to_org_name, to_org_kind, created_by_staff, note, include_history, include_notes, end_my_care, kind)
  values (p_family, p_org, p_org, o.display, o.display, o.kind, my_staff_id(p_org), left(trim(coalesce(p_note, '')), 4000), false, false, false, 'invite')
  returning id into hid;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_request', 'id', hid, 'internal', true));
  return hid;
end $$;
revoke all on function public.invite_to_practice(uuid, uuid, text) from public, anon;
grant execute on function public.invite_to_practice(uuid, uuid, text) to authenticated;

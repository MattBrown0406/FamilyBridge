-- Roles decide who can approve money, so an account holder's role is fixed once they join.
-- (Otherwise the person in recovery could switch themselves to "parent" and approve their own requests.)
create or replace function public.guard_member_update()
returns trigger language plpgsql as $$
begin
  if new.user_id is distinct from old.user_id or new.family_id <> old.family_id then
    raise exception 'cannot reassign a family member account';
  end if;
  if new.role <> old.role and old.user_id is not null then
    raise exception 'roles are set when someone joins and cannot be changed';
  end if;
  return new;
end $$;

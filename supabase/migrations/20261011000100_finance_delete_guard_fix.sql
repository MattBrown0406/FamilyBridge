-- The delete guard must run as the caller (not security definer) so it can tell app writes from system ones.
create or replace function public.guard_finance_delete()
returns trigger language plpgsql set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return old; end if; -- cascades (family/account deletion)
  if current_user not in ('authenticated', 'anon') then return old; end if;
  if old.status = 'pending' and old.requester_id = my_member_id(old.family_id) then return old; end if;
  if is_family_approver(old.family_id) then return old; end if;
  raise exception 'only a parent or partner can delete a money request';
end $$;

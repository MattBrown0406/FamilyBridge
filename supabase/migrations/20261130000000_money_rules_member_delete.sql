-- Deleting a family member or an account works again (November 30; fixes two triggers from 20261127000000_money_proof).
--
--   * F2: families.finance_rules_changed_by references family_members(id) ON DELETE SET NULL. Deleting the member who
--     last changed the money rules makes Postgres set it to null, but guard_money_rules (BEFORE UPDATE on families) put
--     the old member id back because finance_rules itself didn't change, so the delete failed on the foreign key. That
--     broke delete_account_membership (in-app Delete account) for that parent, and removing their member row any other
--     way. Now the guard lets changed_by go to null only when that member row no longer exists, which is exactly the
--     foreign key's own action. Everything else is as before: a signed-in user still can't set or clear changed_by by
--     hand (an unchanged rule keeps the old value; a changed rule records the caller).
--   * F1: deleting an auth user (dashboard, auth.admin.deleteUser) while a family_members row still pointed at them
--     failed: ON DELETE SET NULL on family_members.user_id fired keep_former_account, which inserted the user being
--     deleted into money_former_accounts (user_id references auth.users). When that account no longer exists there is
--     nothing to remember (its money_former_accounts rows go with it, ON DELETE CASCADE), so the trigger skips it.
-- Both functions are otherwise unchanged. Safe to run again.

create or replace function public.guard_money_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me uuid := my_member_id(new.id);
begin
  if new.finance_rules is not distinct from old.finance_rules then
    -- The foreign key clearing a deleted member (and only that): keep the null, and when it happened.
    if new.finance_rules_changed_by is null and old.finance_rules_changed_by is not null
       and not exists (select 1 from family_members m where m.id = old.finance_rules_changed_by) then
      new.finance_rules_changed_at := old.finance_rules_changed_at;
      return new;
    end if;
    new.finance_rules_changed_by := old.finance_rules_changed_by;
    new.finance_rules_changed_at := old.finance_rules_changed_at;
    return new;
  end if;
  if me is not null and coalesce(new.finance_rules ->> 'requireReceipt', 'true') = 'false'
     and coalesce(old.finance_rules ->> 'requireReceipt', 'true') <> 'false'
     and money_receipt_owing(new.id, me, true) is not null then
    raise exception 'receipt owed: you still owe a receipt, so you can''t turn off Receipt required';
  end if;
  new.finance_rules_changed_by := me;
  new.finance_rules_changed_at := now();
  return new;
end $$;
revoke all on function public.guard_money_rules() from public, anon, authenticated;

create or replace function public.keep_former_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- The account itself is being deleted: nothing to keep (its rows here would cascade away anyway).
  if not exists (select 1 from auth.users u where u.id = old.user_id) then
    return new;
  end if;
  insert into money_former_accounts (member_id, family_id, user_id) values (old.id, old.family_id, old.user_id)
  on conflict (member_id) do update set user_id = excluded.user_id;
  return new;
end $$;
revoke all on function public.keep_former_account() from public, anon, authenticated;

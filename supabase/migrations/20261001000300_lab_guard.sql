-- Only the lab-results function (service role) can mark a result as lab-verified.
create or replace function public.guard_drug_test()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.family_id := old.family_id;
    new.logged_by_member := old.logged_by_member;
    new.logged_by_staff := old.logged_by_staff;
    new.lab_id := old.lab_id;
    new.external_ref := old.external_ref;
    new.report_url := old.report_url;
    new.created_at := old.created_at;
  else
    new.created_at := now();
    if coalesce(auth.role(), '') <> 'service_role' then
      new.lab_id := null;
      new.external_ref := null;
      new.report_url := null;
    end if;
  end if;
  new.substances := coalesce(new.substances, '{}');
  if new.result <> 'positive' then new.substances := '{}'; end if;
  return new;
end $$;

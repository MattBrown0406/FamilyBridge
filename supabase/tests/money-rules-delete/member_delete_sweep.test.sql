-- Every ON DELETE SET NULL foreign key to family_members, auth.users, org_staff or organizations survives the delete:
-- one member, two accounts, one staff member and one practice are referenced from EVERY such column, then deleted the
-- way the server does it. A guard trigger that puts an old value back (the bug fixed in 20261130000000 and
-- 20261130000100) makes a delete fail here. A new SET NULL column without a fixture row fails the coverage check, so
-- add one below when you add such a foreign key.
-- Runs in one transaction and rolls back. Local database only.
begin;
create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', what; end if;
end $$;

-- Doomed: member Mx (account Ux), account U1 (owner S1 of practice O1 keeps the row), staff S2, practice O2.
-- Kept: member My (parent, account Uy), Ray (recovery), practice O1, lab L.
\set fam '''00000000-0000-0000-0000-0000000840f1'''
\set mx '''00000000-0000-0000-0000-0000000841a1'''
\set my '''00000000-0000-0000-0000-0000000841a2'''
\set ray '''00000000-0000-0000-0000-0000000841a3'''
\set ux '''00000000-0000-0000-0000-0000000840a1'''
\set uy '''00000000-0000-0000-0000-0000000840a2'''
\set ur '''00000000-0000-0000-0000-0000000840a3'''
\set u1 '''00000000-0000-0000-0000-0000000840b1'''
\set u2 '''00000000-0000-0000-0000-0000000840b2'''
\set o1 '''00000000-0000-0000-0000-0000000842c1'''
\set o2 '''00000000-0000-0000-0000-0000000842c2'''
\set s1 '''00000000-0000-0000-0000-0000000843d1'''
\set s2 '''00000000-0000-0000-0000-0000000843d2'''
\set s3 '''00000000-0000-0000-0000-0000000843d3'''

insert into auth.users(id) values (:ux), (:uy), (:ur), (:u1), (:u2);
set local session_replication_role = replica;
insert into families(id, name, finance_rules_changed_by, insights_enabled_by) values (:fam, 'Sweep', :mx, :mx);
insert into family_members(id, family_id, user_id, name, role, status) values
  (:mx, :fam, :ux, 'Max', 'sibling', 'active'), (:my, :fam, :uy, 'May', 'parent', 'active'), (:ray, :fam, :ur, 'Ray', 'recovery', 'active');
insert into organizations(id, name, kind) values (:o1, 'Kept practice', 'therapist'), (:o2, 'Closing practice', 'coach');
insert into org_staff(id, org_id, user_id, name, role, status) values
  (:s1, :o1, :u1, 'Owner One', 'owner', 'active'), (:s2, :o1, :u2, 'Staff Two', 'staff', 'active'), (:s3, :o2, null, 'Owner Three', 'owner', 'active');
insert into family_links(id, family_id, org_id, status, kind, connected_by, lead_staff_id) values
  ('00000000-0000-0000-0000-0000000844e1', :fam, :o1, 'active', 'ongoing', :mx, :s2);
insert into lab_partners(id, name, slug, key_hash) values ('00000000-0000-0000-0000-0000000844b1', 'Sweep lab', 'sweep-lab', 'x');

-- family_members: Mx
insert into helper_breaks(family_id, member_id, day, slot, task, volunteer) values (:fam, :my, current_date, 'morning', 'calls', :mx);
insert into finance_requests(id, family_id, requester_id, amount, purpose, category, pay_to, status, decided_at,
                             logged_by, receipt_accepted_by, receipt_accepted_at, receipt_retake_by, receipt_retake_at, receipt_waived_by, receipt_waived_at)
  values ('00000000-0000-0000-0000-0000000845e1', :fam, :ray, 10, 'p', 'other', 'vendor', 'approved', now(), :mx, :mx, now(), :mx, now(), :mx, now());
insert into chat_messages(id, family_id, member_id, text) values ('00000000-0000-0000-0000-0000000845e2', :fam, :mx, 'hi');
insert into agenda_items(id, family_id, added_by, text) values ('00000000-0000-0000-0000-0000000845e3', :fam, :mx, 'item');
insert into care_contacts(id, family_id, for_member_id, name) values ('00000000-0000-0000-0000-0000000845e4', :fam, :mx, 'Dr');
insert into care_tasks(id, family_id, org_id, title, assigned_member_id, done_by_member_id, created_by_staff_id) values
  ('00000000-0000-0000-0000-0000000845e5', :fam, :o1, 'task', :mx, :mx, :s2);
insert into care_messages(id, family_id, org_id, text, sender_member_id, answers_member) values
  ('00000000-0000-0000-0000-0000000845e6', :fam, :o1, 'from Max', :mx, :mx);
insert into care_messages(id, family_id, org_id, text, sender_staff_id) values ('00000000-0000-0000-0000-0000000845e7', :fam, :o1, 'from staff', :s2);
insert into crisis_sessions(id, family_id, ends_at, source, started_by) values ('00000000-0000-0000-0000-0000000845e8', :fam, now() + interval '1 day', 'included', :mx);
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_member) values ('00000000-0000-0000-0000-0000000845e9', :fam, :ray, current_date, 'urine', 'negative', :mx);
insert into drug_tests(id, family_id, member_id, day, kind, result, logged_by_staff, logged_by_org) values
  ('00000000-0000-0000-0000-0000000845ea', :fam, :ray, current_date, 'urine', 'negative', :s2, :o2);
insert into lab_kits(id, family_id, member_id, lab_id, kit_code, registered_by) values
  ('00000000-0000-0000-0000-0000000845eb', :fam, :ray, '00000000-0000-0000-0000-0000000844b1', 'SWEEP-0001', :mx);
insert into care_handoffs(id, family_id, to_org, from_org, from_org_name, to_org_name, to_org_kind, decided_by, created_by_staff) values
  ('00000000-0000-0000-0000-0000000845ec', :fam, :o1, :o2, 'Closing practice', 'Kept practice', 'therapist', :mx, :s2);
insert into family_pacts(id, family_id, updated_by) values ('00000000-0000-0000-0000-0000000845ed', :fam, :mx);
insert into family_scripts(id, family_id, situation, words, created_by) values ('00000000-0000-0000-0000-0000000845ee', :fam, 's', 'w', :mx);
insert into trust_steps(id, family_id, title, created_by) values ('00000000-0000-0000-0000-0000000845ef', :fam, 'Keys', :mx);
insert into family_meetings(id, family_id, created_by) values ('00000000-0000-0000-0000-0000000845f0', :fam, :mx);
insert into naloxone_kits(id, family_id, created_by, holder_id) values ('00000000-0000-0000-0000-0000000845f1', :fam, :mx, :mx);
-- auth.users: Ux (and U1 for org_staff.user_id)
insert into family_subscriptions(family_id, subscriber_user_id) values (:fam, :ux);
insert into admin_audit(id, admin_user_id, action, target_type) values ('00000000-0000-0000-0000-0000000846e1', :ux, 'test', 'family');
insert into crisis_credits(id, family_id, purchased_by) values ('00000000-0000-0000-0000-0000000846e2', :fam, :ux);
insert into practice_checkouts(id, org_id, plan, period, amount_cents, created_by) values ('00000000-0000-0000-0000-0000000846e3', :o1, 'solo', 'monthly', 100, :ux);
insert into pro_listings(id, staff_id, org_id, roles, no_kickbacks_at, telehealth, languages, reviewed_by) values
  ('00000000-0000-0000-0000-0000000846e4', :s1, :o1, array['interventionist'], now(), true, array['en'], :ux);
insert into intake_templates(org_id, updated_by) values (:o1, :ux);
insert into feature_switches(id, key, scope, family_id, enabled, updated_by) values ('00000000-0000-0000-0000-0000000846e5', 'sweep_switch', 'family', :fam, true, :ux);
-- org_staff: S2 (and organizations: O2)
insert into chat_messages(id, family_id, sender_staff_id, org_id, text) values ('00000000-0000-0000-0000-0000000847e1', :fam, :s2, :o2, 'from a practice');
insert into care_sessions(id, family_id, org_id, at, staff_id) values ('00000000-0000-0000-0000-0000000847e2', :fam, :o1, now(), :s2);
insert into pro_notes(id, family_id, org_id, body, author_staff_id) values ('00000000-0000-0000-0000-0000000847e3', :fam, :o1, 'note', :s2);
insert into access_log(id, family_id, org_id, action, staff_id) values ('00000000-0000-0000-0000-0000000847e4', :fam, :o1, 'view', :s2);
insert into report_authorizations(id, family_id, org_id, member_id, recipient, sections, expires_on, requested_by) values
  ('00000000-0000-0000-0000-0000000847e5', :fam, :o1, :ray, 'Court', array['meetings'], current_date + 30, :s2);
insert into report_log(id, family_id, org_id, authorization_id, recipient, sections, from_day, to_day, staff_id) values
  ('00000000-0000-0000-0000-0000000847e6', :fam, :o1, '00000000-0000-0000-0000-0000000847e5', 'Court', array['meetings'], current_date - 7, current_date, :s2);
insert into crisis_session_reports(id, session_id, family_id, started_at, ended_at, org_id) values
  ('00000000-0000-0000-0000-0000000847e7', '00000000-0000-0000-0000-0000000845e8', :fam, now() - interval '1 hour', now(), :o2);
insert into info_releases(id, family_id, signer_id, provider, recipients, recipient_names, info, expires_on, signed_name, org_id) values
  ('00000000-0000-0000-0000-0000000847e8', :fam, :ray, 'Closing practice', array[:my]::uuid[], 'May', array['attendance'], current_date + 30, 'Ray R', :o2);
set local session_replication_role = origin;

-- Every SET NULL column (single-column foreign keys to the four tables) and the fixture rows pointing at a doomed id.
create temp table doomed(id uuid primary key);
insert into doomed values (:mx), (:ux), (:u1), (:s2), (:o2);
create temp table fk_cols as
select c.conrelid::regclass::text as tbl, a.attname::text as col, c.confrelid::regclass::text as ref,
       (select string_agg(pa.attname, ',') from pg_constraint p join pg_attribute pa on pa.attrelid = p.conrelid and pa.attnum = any(p.conkey)
         where p.conrelid = c.conrelid and p.contype = 'p') as pk
  from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
 where c.contype = 'f' and c.confdeltype = 'n' and array_length(c.conkey, 1) = 1
   and c.confrelid in ('public.family_members'::regclass, 'auth.users'::regclass, 'public.org_staff'::regclass, 'public.organizations'::regclass)
   and c.connamespace = 'public'::regnamespace;
create temp table refs(tbl text, col text, pk text);
do $$ declare r record; begin
  for r in select * from fk_cols loop
    execute format('insert into refs select %L, %L, %I::text from public.%I where %I in (select id from doomed)', r.tbl, r.col, r.pk, r.tbl, r.col);
  end loop;
end $$;
select pg_temp.ok(not exists (select 1 from fk_cols f where not exists (select 1 from refs r where r.tbl = f.tbl and r.col = f.col)),
  'fixture covers every SET NULL column; missing: ' || coalesce((select string_agg(f.tbl || '.' || f.col, ', ') from fk_cols f
    where not exists (select 1 from refs r where r.tbl = f.tbl and r.col = f.col)), ''));

-- The deletes, as the server does them (each must simply work).
delete from auth.users where id = :ux;                    -- Max's account (dashboard / auth.admin.deleteUser)
delete from family_members where id = :mx;                -- Max's member row (delete_account_membership / admin)
delete from org_staff where id = :s2;                     -- a staff member (remove_staff)
delete from organizations where id = :o2;                 -- a practice
delete from auth.users where id = :u1;                    -- the kept practice owner's account

-- Every referencing row is still there (unless it is itself one of the deleted rows) and no longer points at a deleted
-- id: empty, or (family_links.lead_staff_id, fill_sole_lead) handed to the practice's remaining staff member.
do $$ declare r record; n int; bad text := ''; begin
  for r in select * from refs where pk not in (select id::text from doomed) loop
    execute format('select count(*) from public.%I where %I::text = $1 and (%I is null or %I not in (select id from doomed))',
                   r.tbl, (select pk from fk_cols f where f.tbl = r.tbl and f.col = r.col limit 1), r.col, r.col)
      into n using r.pk;
    if n <> 1 then bad := bad || r.tbl || '.' || r.col || ' '; end if;
  end loop;
  if bad <> '' then raise exception 'FAIL: rows lost or column not cleared: %', bad; end if;
end $$;
select pg_temp.ok((select lead_staff_id = '00000000-0000-0000-0000-0000000843d1' from family_links where id = '00000000-0000-0000-0000-0000000844e1'),
                  'the link''s lead goes to the practice''s remaining staff member');
select pg_temp.ok((select count(*) from refs) >= (select count(*) from fk_cols), 'at least one row per column checked');

rollback;

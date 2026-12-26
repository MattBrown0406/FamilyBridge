-- FamilyBridge permission matrix, machine-readable. THE one source the tests in this folder read (each \ir's this file
-- inside its own transaction; the temp tables roll back with it). docs/7.0/PERMISSIONS.md is the human view of the same
-- rules, derived from supabase/migrations as of 20261127000000_money_proof.
--
-- Adding a table, a SECURITY DEFINER function or a storage bucket in a migration? Add its row here (and to
-- PERMISSIONS.md), or rls_and_definers.test.sql / functions.test.sql fail on purpose.
--
-- Roles in perm_read / perm_write (family A is the fixture family; see family_smoke.test.sql):
--   parent          active 'parent' of family A (a parent/partner is an approver)
--   helper          active 'sibling' of family A (a helper: any member who is not the person in recovery)
--   recovery        active 'recovery' member of family A (the person in recovery)
--   pending         'sibling' of family A whose join request is still pending
--   outsider        active parent of family B
--   staff_linked    owner of a practice with an active ongoing link to family A, scopes plan + tests only, no paid plan
--   staff_unlinked  owner of a practice with no link to family A
--   anon            signed out
-- service_role bypasses RLS and is not tested here (Edge Functions only; it must never reach the app).

create temp table perm_tables (name text primary key, area text not null
  check (area in ('family', 'practice', 'directory', 'user', 'admin', 'config', 'server')));
-- area 'server': RLS on and NO policy, so only service_role / SECURITY DEFINER code reaches the rows.
insert into perm_tables(name, area) values
  -- added by 20261128 (money_final, server_final) and 7.0 tracks B/C (20261201*)
  ('helper_steps', 'server'),
  ('helper_decisions', 'server'),
  ('helper_breaks', 'server'),
  ('ai_attempts', 'server'),
  ('crisis_check_usage', 'server'),
  ('code_misses', 'server'),  -- 20261202: wrong codes per account per hour (preview_org counts, the code RPCs check)
  ('family_stage_changes', 'family'),
  ('feature_switches', 'config'),
  ('lab_kit_registrations', 'server'),
  ('push_claims', 'server'),
  ('usage_event_names', 'server'),
  ('usage_events', 'server'),
  ('usage_daily_counts', 'server'),
  ('access_log', 'practice'),
  ('admin_audit', 'admin'),
  ('agenda_items', 'family'),
  ('alignment_responses', 'family'),
  ('app_admins', 'user'),
  ('app_config', 'config'),
  ('appointments', 'family'),
  ('asks', 'family'),
  ('boundaries', 'family'),
  ('care_contacts', 'family'),
  ('care_handoffs', 'practice'),
  ('care_history_access', 'practice'),
  ('care_messages', 'practice'),
  ('care_sessions', 'practice'),
  ('care_tasks', 'practice'),
  ('chat_messages', 'family'),
  ('chat_releases', 'practice'),
  ('check_ins', 'family'),
  ('coach_usage', 'server'),
  ('conversation_logs', 'family'),
  ('crisis_credits', 'family'),
  ('crisis_participants', 'server'),
  ('crisis_session_reports', 'practice'),
  ('crisis_sessions', 'family'),
  ('directory_requests', 'directory'),
  ('dose_logs', 'family'),
  ('drug_tests', 'family'),
  ('families', 'family'),
  ('family_change_events', 'family'),
  ('family_documents', 'family'),
  ('family_insights', 'family'),
  ('family_insights_cleared', 'server'),
  ('family_links', 'practice'),
  ('family_meetings', 'family'),
  ('family_members', 'family'),
  ('family_moments', 'family'),
  ('family_pacts', 'family'),
  ('family_scripts', 'family'),
  ('family_shift_alerts', 'server'),
  ('family_subscriptions', 'family'),
  ('finance_requests', 'family'),
  ('free_ai_usage', 'server'),
  ('goals', 'family'),
  ('info_releases', 'practice'),
  ('intake_responses', 'practice'),
  ('intake_templates', 'practice'),
  ('intervention_letters', 'family'),
  ('lab_kits', 'family'),
  ('lab_partners', 'server'),
  ('listing_views', 'server'),
  ('live_coach_usage', 'server'),
  ('location_asks', 'server'),
  ('location_checkins', 'family'),
  ('location_requests', 'family'),
  ('location_sharing', 'family'),
  ('medications', 'family'),
  ('meeting_logs', 'family'),
  ('money_former_accounts', 'server'),
  ('money_proof_checks', 'server'),
  ('money_proof_files', 'server'),
  ('naloxone_kits', 'family'),
  ('org_staff', 'practice'),
  ('organizations', 'practice'),
  ('outreach_messages', 'family'),
  ('pact_signatures', 'family'),
  ('plus_subscribers', 'server'),
  ('practice_billing', 'server'),
  ('practice_checkouts', 'server'),
  ('pro_digest_sent', 'server'),
  ('pro_listings', 'directory'),
  ('pro_monthly_sent', 'server'),
  ('pro_notes', 'practice'),
  ('pro_reviews', 'directory'),
  ('pro_usage', 'server'),
  ('program_progress', 'family'),
  ('push_tokens', 'user'),
  ('rehearsal_sessions', 'user'),
  ('report_authorizations', 'practice'),
  ('report_log', 'practice'),
  ('review_blocks', 'server'),
  ('review_reports', 'server'),
  ('safety_training', 'family'),
  ('square_plan_variations', 'server'),
  ('treatment_plans', 'family'),
  ('trust_steps', 'family'),
  ('warning_observations', 'family'),
  ('wins', 'family');

create temp table perm_functions (signature text primary key, access text not null
  check (access in ('server', 'authenticated', 'anon', 'trigger')));
-- Every SECURITY DEFINER function in public, by who may EXECUTE it.
insert into perm_functions(signature, access) values
  -- added by 20261128 (money_final, server_final) and 7.0 tracks B/C (20261201*)
  ('bump_ai_attempt(p_user uuid, p_kind text)', 'server'),
  ('claim_push(p_event text, p_key text)', 'server'),
  ('release_push_claim(p_event text, p_key text)', 'server'),
  ('feature_on(p_key text, p_family uuid, p_default boolean)', 'server'),
  ('feature_switches_for(p_family uuid)', 'server'),
  ('admin_clear_feature_switch(p_key text, p_scope text, p_stage text, p_family uuid)', 'authenticated'),  -- admins only, checked inside
  ('admin_feature_switches()', 'authenticated'),                                                          -- admins only, checked inside
  ('admin_set_feature_switch(p_key text, p_scope text, p_stage text, p_family uuid, p_enabled boolean)', 'authenticated'),  -- admins only
  ('admin_usage_report(p_weeks integer)', 'authenticated'),                                               -- admins only, checked inside
  ('bump_crisis_check()', 'authenticated'),
  ('my_family_had_link_to(oid uuid)', 'authenticated'),
  ('my_feature_switches()', 'authenticated'),
  ('track_usage(p_install uuid, p_version text, p_platform text, p_events jsonb)', 'anon'),  -- signed-out analytics; see F12
  ('record_stage_change()', 'trigger'),
  ('pro_sees_stage_change(fid uuid, p_at timestamp with time zone)', 'authenticated'),  -- stage history policy: live ongoing link, since it connected
  -- server: only service_role (Edge Functions, cron) and other SECURITY DEFINER code may run these.
  ('admin_regenerate_codes(p_org uuid)', 'server'),
  ('admin_remove_member(p_member uuid)', 'server'),
  ('admin_set_member(p_member uuid, p_status text, p_role text)', 'server'),
  ('admin_set_staff(p_staff uuid, p_status text, p_role text)', 'server'),
  -- 20261202000700 (billing): a checkout's plan step and a renewal's extension, each one statement, for the Edge Functions.
  ('apply_checkout_plan(p_checkout uuid, p_claimed_at timestamp with time zone, p_expect_plan text, p_expect_until timestamp with time zone, p_plan text, p_plan_until timestamp with time zone, p_billing_period text, p_renewal_start timestamp with time zone)', 'server'),
  ('extend_practice_plan(p_org uuid, p_until timestamp with time zone)', 'server'),
  ('assert_org_capacity(oid uuid, fid uuid)', 'server'),
  ('assert_code_tries()', 'server'),
  ('note_code_miss()', 'server'),
  ('call_edge(fn text, payload jsonb)', 'server'),
  ('care_message_audience(fid uuid, oid uuid, p_sender uuid, p_urgent boolean, p_at timestamp with time zone, p_choice text, p_answers uuid, OUT hidden boolean, OUT answers uuid)', 'server'),
  ('charge_free_insights(p_family uuid, p_period date)', 'server'),
  ('claim_receipt_push(p_request uuid, p_path text, p_review boolean)', 'server'),
  ('clear_family_insights(p_family uuid)', 'server'),
  ('clear_old_locations()', 'server'),
  ('crisis_cycle(fid uuid, OUT cycle_start timestamp with time zone, OUT cycle_end timestamp with time zone)', 'server'),
  ('delete_account_membership(p_member uuid)', 'server'),
  ('directory_matches(p_state text, p_stage text, p_help text[], p_telehealth boolean, p_in_person boolean, p_spanish boolean, p_insurance boolean)', 'server'),
  ('families_due_shift_check(p_limit integer)', 'server'),
  ('families_needing_insights(p_limit integer)', 'server'),
  ('family_all_released(fid uuid, oid uuid)', 'server'),
  ('family_approver_ids(fid uuid)', 'server'),
  ('family_is_premium(fid uuid)', 'server'),
  ('family_sponsor(fid uuid)', 'server'),
  ('free_ai_limit(p_kind text)', 'server'),
  ('listing_live(l pro_listings)', 'server'),
  ('member_declined(member uuid, oid uuid)', 'server'),
  ('money_approval_blocked(p_family uuid, p_requester uuid, p_logged_by uuid)', 'server'),
  ('money_file_exists(p_path text)', 'server'),
  ('money_file_sender(p_path text)', 'server'),
  ('money_person_rows(p_family uuid, p_member uuid)', 'server'),
  ('money_receipt_owing(p_family uuid, p_member uuid, p_logged boolean)', 'server'),
  ('move_apple_plan(p_from_org uuid, p_to_org uuid, p_user uuid, p_old_ends timestamp with time zone, p_square_stopped boolean, p_stale_notes text[])', 'server'),
  ('org_can_list(p_org uuid)', 'server'),
  ('org_family_count(oid uuid)', 'server'),
  ('org_family_limit(oid uuid)', 'server'),
  ('org_plan_active(oid uuid)', 'server'),
  ('pro_digest_items()', 'server'),
  ('pro_monthly_items(p_from date, p_to date)', 'server'),
  ('record_money_check(p_request uuid, p_kind text, p_path text, p_check jsonb, p_only_if_none boolean)', 'server'),
  ('refund_free_ai(p_kind text, p_scope uuid, p_period date)', 'server'),
  ('refund_live_usage(p_user uuid, p_kind text)', 'server'),
  ('refund_trial_ai(p_org uuid)', 'server'),
  ('sole_active_staff(p_org uuid)', 'server'),
  ('take_money_check(p_family uuid, p_request uuid, p_cap integer)', 'server'),
  ('use_trial_ai(p_org uuid)', 'server'),
  -- authenticated: any signed-in user may call these RPCs (each checks who is asking inside); never anon.
  ('active_labs()', 'authenticated'),
  ('ai_allowance(p_family uuid)', 'authenticated'),
  ('helper_programs(p_family uuid, p_member uuid, p_day date, p_command jsonb)', 'authenticated'),
  ('retire_helper_programs()', 'trigger'),
  ('alignment_map(p_family uuid)', 'authenticated'),
  ('answer_chat_release(p_family uuid, p_org uuid, p_answer text, p_name text, p_version integer, p_language text)', 'authenticated'),
  ('answer_directory_request(p_request uuid, p_accept boolean, p_note text)', 'authenticated'),
  ('answer_report_authorization(p_id uuid, p_sign boolean, p_signed_name text)', 'authenticated'),
  ('approve_member(p_member uuid, p_approve boolean)', 'authenticated'),
  ('approve_staff(p_staff uuid, p_approve boolean)', 'authenticated'),
  ('ask_for_help(p_family uuid, p_note text)', 'authenticated'),
  ('block_review_author(p_review uuid)', 'authenticated'),
  ('bump_coach_usage(p_limit integer)', 'authenticated'),
  ('bump_live_usage(p_kind text)', 'authenticated'),
  ('bump_pro_usage()', 'authenticated'),
  ('can_read_history(fid uuid, source uuid, notes boolean, row_at timestamp with time zone)', 'authenticated'),
  ('cancel_handoff(p_handoff uuid)', 'authenticated'),
  ('cancel_pending_request()', 'authenticated'),
  ('claim_push_token(p_token text, p_platform text, p_locale text)', 'authenticated'),
  ('claim_push_with_privacy(p_token text, p_platform text, p_locale text, p_private boolean)', 'authenticated'),
  ('complete_care(p_link uuid, p_note text)', 'authenticated'),
  ('connect_org(p_family uuid, p_code text, p_scopes jsonb)', 'authenticated'),
  ('create_family(p_name text, p_member_name text, p_role text, p_relation text)', 'authenticated'),
  ('create_handoff(p_family uuid, p_from_org uuid, p_to_code text, p_note text, p_history boolean, p_notes boolean, p_end boolean)', 'authenticated'),
  ('create_org(p_name text, p_kind text, p_staff_name text, p_title text)', 'authenticated'),
  ('crisis_line_status(p_family uuid)', 'authenticated'),
  ('crisis_link_open_to_me(lid uuid)', 'authenticated'),
  ('decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)', 'authenticated'),
  ('directory_has_listings()', 'authenticated'),
  ('directory_reviews(p_staff uuid)', 'authenticated'),
  ('directory_search(p_state text, p_stage text, p_help text[], p_telehealth boolean, p_in_person boolean, p_spanish boolean, p_insurance boolean)', 'authenticated'),
  ('document_file_unclaimed(p_name text)', 'authenticated'),
  ('family_insights_on(fid uuid)', 'authenticated'),
  ('family_plan_status(p_family uuid)', 'authenticated'),
  ('handoff_org_paid(p_handoff uuid)', 'authenticated'),
  ('hide_review(p_review uuid, p_hidden boolean, p_note text)', 'authenticated'),
  ('i_am_family_professional(fid uuid)', 'authenticated'),
  ('i_am_recovery(fid uuid)', 'authenticated'),
  ('invite_to_practice(p_family uuid, p_org uuid, p_note text)', 'authenticated'),
  ('is_app_admin()', 'authenticated'),
  ('is_family_helper(fid uuid)', 'authenticated'),
  ('is_my_staff_id(sid uuid)', 'authenticated'),
  ('join_family(p_code text, p_member_name text, p_role text, p_relation text)', 'authenticated'),
  ('join_org(p_code text, p_staff_name text, p_title text)', 'authenticated'),
  ('log_access(p_family uuid, p_org uuid, p_action text)', 'authenticated'),
  ('log_report(p_authorization uuid, p_sections text[], p_from date, p_to date)', 'authenticated'),
  ('merge_placeholder_member(p_from uuid, p_to uuid)', 'authenticated'),
  ('money_locks(p_family uuid)', 'authenticated'),
  ('money_owed_by_joining(p_family uuid)', 'authenticated'),
  ('money_receipt_action(p_request uuid, p_action text, p_note text, p_path text)', 'authenticated'),
  ('my_family_linked_to(oid uuid)', 'authenticated'),
  ('my_listing_reviews(p_staff uuid)', 'authenticated'),
  ('my_pending_family()', 'authenticated'),
  ('org_at_capacity(oid uuid)', 'authenticated'),
  ('org_staff_code(oid uuid)', 'authenticated'),
  ('preview_org(p_code text)', 'authenticated'),
  ('pro_can_post_chat(fid uuid)', 'authenticated'),
  ('pro_can_view_all(fid uuid, p_scopes text[])', 'authenticated'),
  ('pro_family(fid uuid)', 'authenticated'),
  ('pro_has_ongoing_link(fid uuid)', 'authenticated'),
  ('pro_licensed(fid uuid)', 'authenticated'),
  ('pro_member_released(fid uuid, member uuid, written timestamp with time zone)', 'authenticated'),
  ('pro_org_can_view(fid uuid, oid uuid, scope text)', 'authenticated'),
  ('pro_sees_chat_item(fid uuid, author uuid, written timestamp with time zone, from_org uuid)', 'authenticated'),
  ('pro_sees_medication(fid uuid, owner uuid)', 'authenticated'),
  ('radar_is_shared(fid uuid)', 'authenticated'),
  ('regenerate_family_code(p_family uuid)', 'authenticated'),
  ('regenerate_staff_code(p_org uuid)', 'authenticated'),
  ('register_lab_kit(p_family uuid, p_member uuid, p_lab uuid, p_code text)', 'authenticated'),
  ('remove_member(p_member uuid)', 'authenticated'),
  ('remove_staff(p_staff uuid)', 'authenticated'),
  ('reply_review(p_review uuid, p_reply text)', 'authenticated'),
  ('report_review(p_review uuid)', 'authenticated'),
  ('request_report_authorization(p_family uuid, p_member uuid, p_recipient text, p_purpose text, p_sections text[], p_expires_on date)', 'authenticated'),
  ('review_listing(p_listing uuid, p_approve boolean, p_note text, p_seen timestamp with time zone)', 'authenticated'),
  ('reviewable_professionals(p_family uuid)', 'authenticated'),
  ('revoke_link(p_link uuid)', 'authenticated'),
  ('revoke_report_authorization(p_id uuid)', 'authenticated'),
  ('save_intake_template(p_questions jsonb, p_agreement text, p_policy text)', 'authenticated'),
  ('save_my_listing(p_roles text[], p_credentials text, p_license_number text, p_licensed_states text[], p_serves_states text[], p_telehealth boolean, p_in_person boolean, p_city text, p_languages text[], p_insurance boolean, p_fee_note text, p_bio text, p_no_kickbacks boolean)', 'authenticated'),
  ('save_review(p_family uuid, p_staff uuid, p_rating integer, p_body text, p_state text)', 'authenticated'),
  ('send_directory_request(p_family uuid, p_staff uuid, p_state text, p_answers jsonb, p_message text)', 'authenticated'),
  ('set_insights_enabled(p_family uuid, p_on boolean)', 'authenticated'),
  ('set_link_ai(p_link uuid, p_allowed boolean)', 'authenticated'),
  ('set_link_guidance(p_link uuid, p_guidance text, p_lead uuid, p_fields text[])', 'authenticated'),
  ('set_my_listing_paused(p_paused boolean)', 'authenticated'),
  ('start_crisis_session(p_family uuid)', 'authenticated'),
  ('submit_intake(p_family uuid, p_org uuid, p_answers jsonb, p_signed_name text, p_version integer)', 'authenticated'),
  ('unblock_review_authors()', 'authenticated'),
  ('undo_boundary_log(p_boundary uuid, p_day text, p_held boolean)', 'authenticated'),
  ('unshare_letter(p_letter uuid)', 'authenticated'),
  ('update_link_scopes(p_link uuid, p_scopes jsonb)', 'authenticated'),
  ('use_free_ai(p_kind text, p_family uuid)', 'authenticated'),
  ('user_has_plus()', 'authenticated'),
  ('withdraw_directory_request(p_request uuid)', 'authenticated'),
  -- anon: signed-out callers may run these. The is_*/my_*/pro_*/can_act_for helpers are what RLS policies with
  -- role PUBLIC call, so they must stay executable; each answers false/null without a signed-in user.
  -- release_push_token is Finding F6.
  ('can_act_for(p_member uuid)', 'anon'),
  ('is_family_approver(fid uuid)', 'anon'),
  ('is_family_member(fid uuid)', 'anon'),
  ('is_org_owner(oid uuid)', 'anon'),
  ('is_org_staff(oid uuid)', 'anon'),
  ('my_member_id(fid uuid)', 'anon'),
  ('my_staff_id(oid uuid)', 'anon'),
  ('pro_can_view(fid uuid, scope text)', 'anon'),
  ('pro_linked(fid uuid, oid uuid)', 'anon'),
  ('release_push_token(p_token text)', 'anon'),
  -- trigger: trigger functions (some still carry the default EXECUTE grant, but Postgres refuses to call a trigger
  -- function outside a trigger, so PostgREST /rpc can't run them).
  ('alert_from_db()', 'trigger'),
  ('alert_pro_chat()', 'trigger'),
  ('announce_family_delete()', 'trigger'),
  ('announce_share_withdrawn()', 'trigger'),
  ('audit_listing_decision()', 'trigger'),
  ('audit_review_decision()', 'trigger'),
  ('drop_meeting_checkins()', 'trigger'),
  ('end_crisis_session_with_link()', 'trigger'),
  ('end_releases_with_link()', 'trigger'),
  ('fill_sole_lead()', 'trigger'),
  ('guard_chat_message()', 'trigger'),
  ('guard_finance_request()', 'trigger'),
  ('guard_info_release()', 'trigger'),
  ('guard_insight_after_clear()', 'trigger'),
  ('guard_location_checkin()', 'trigger'),
  ('guard_location_request()', 'trigger'),
  ('guard_money_rules()', 'trigger'),
  ('guard_task_update()', 'trigger'),
  ('keep_former_account()', 'trigger'),
  ('lock_pending_money_before_delete()', 'trigger'),
  ('note_practice_full()', 'trigger'),
  ('pact_signature_version()', 'trigger'),
  ('recheck_pending_money()', 'trigger'),
  ('refill_sole_leads()', 'trigger'),
  ('set_care_message_audience()', 'trigger'),
  ('tidy_after_member_left()', 'trigger'),
  ('verify_member_family()', 'trigger');

create temp table perm_buckets (id text primary key, public boolean not null);
insert into perm_buckets(id, public) values
  ('branding', true),    -- practice logos; public URLs. Write: the practice owner (folder = org id).
  ('documents', false),  -- family documents; read follows family_documents' audience rules. Write: a family member.
  ('receipts', false);   -- money proofs and receipts; read/write: any active member of the family (folder = family id).

-- Can this role read family A's fixture row in this table? (y = sees it, n = doesn't, or gets an error.)
create temp table perm_read (tbl text, role text, allowed boolean, primary key (tbl, role));
insert into perm_read(tbl, role, allowed)
select t.tbl, r.role, substr(t.cells, r.n, 1) = 'y'
  from (values
    --                       parent, helper, recovery, pending, outsider, staff_linked, staff_unlinked, anon
    ('families',             'yyynnnnn'),  -- staff: only through pro_family() (pro_read dropped 20261202)
    ('family_members',       'yyynnynn'),  -- the parent's row; pending sees only their own row
    ('check_ins',            'yynnnnnn'),  -- the parent's check-in with a note: recovery sees others' only without a note
    ('finance_requests',     'yyynnnnn'),  -- recovery's request; staff need the money scope
    ('chat_messages',        'yyynnnnn'),  -- staff read chat only by each member's chat release
    ('boundaries',           'yyynnynn'),
    ('medications',          'nnynnnnn'),  -- recovery's own, not shared with family
    ('intervention_letters', 'yynnnnnn'),  -- the parent's letter shared with family, not with the practice
    ('conversation_logs',    'yynnnnnn'),
    ('treatment_plans',      'yynnnynn'),
    ('family_scripts',       'yynnnynn'),
    ('family_insights',      'yynnnnnn'),  -- Insights on; staff need every scope
    ('crisis_sessions',      'yynnnnnn'),  -- started by the parent; recovery sees only sessions they started
    ('location_checkins',    'yyynnnnn'),  -- recovery's check-in; staff only with recovery's release
    ('warning_observations', 'yynnnynn'),  -- the parent's observation; radar not shared with recovery
    ('drug_tests',           'yyynnynn'),
    ('meeting_logs',         'yyynnnnn'),  -- staff need the meetings scope
    ('pro_notes',            'nnnnnynn'),  -- practice notes are the practice's only
    ('family_links',         'yyynnynn'),
    ('alignment_responses',  'ynnnnnnn'),  -- each helper's own answers
    ('asks',                 'yynnnynn'),
    ('outreach_messages',    'yynnnnnn'),
    ('trust_steps',          'yyynnynn'),
    ('wins',                 'yyynnynn'),
    ('crisis_credits',       'yynnnnnn'),
    ('family_stage_changes', 'yyynnynn'),  -- staff: a live ongoing link, changes since it connected (not SOS links)
    ('feature_switches',     'yyynnnnn')   -- a family-scope switch for family A
  ) t(tbl, cells)
  cross join (values (1, 'parent'), (2, 'helper'), (3, 'recovery'), (4, 'pending'), (5, 'outsider'),
                     (6, 'staff_linked'), (7, 'staff_unlinked'), (8, 'anon')) r(n, role);

-- Can this role make this write? The statements are in family_smoke.test.sql under the same id.
create temp table perm_write (id text primary key, role text not null, tbl text not null,
  op text not null check (op in ('insert', 'update', 'delete')), allowed boolean not null, rule text not null);
insert into perm_write(id, role, tbl, op, allowed, rule) values
  ('w01', 'recovery',       'intervention_letters', 'insert', false, 'the person in recovery writes no letters'),
  ('w02', 'helper',         'intervention_letters', 'insert', true,  'a helper writes their own letter'),
  ('w03', 'recovery',       'treatment_plans',      'update', false, 'treatment plan: helpers only'),
  ('w04', 'helper',         'treatment_plans',      'update', true,  'treatment plan: helpers only'),
  ('w05', 'recovery',       'conversation_logs',    'insert', false, 'conversation logs: not the person in recovery'),
  ('w06', 'recovery',       'check_ins',            'insert', true,  'anyone checks in for themselves'),
  ('w07', 'recovery',       'check_ins',            'insert', false, 'not for another member who has an account'),
  ('w08', 'outsider',       'check_ins',            'insert', false, 'not into another family'),
  ('w09', 'pending',        'chat_messages',        'insert', false, 'pending members can''t post'),
  ('w10', 'parent',         'chat_messages',        'insert', true,  'members post to the family chat'),
  ('w11', 'parent',         'families',             'update', true,  'a parent/partner renames the family'),
  ('w12', 'helper',         'families',             'update', false, 'family settings: approvers only (guard_family_update)'),
  ('w13', 'recovery',       'families',             'update', false, 'stage/program: helpers only (guard_family_update)'),
  ('w14', 'helper',         'families',             'update', true,  'stage/program: helpers'),
  ('w15', 'recovery',       'family_members',       'update', false, 'roles are fixed once someone joins (guard_member_update)'),
  ('w16', 'outsider',       'boundaries',           'update', false, 'not another family''s rows'),
  ('w17', 'helper',         'boundaries',           'delete', false, 'only the owner or an approver deletes a boundary'),
  ('w18', 'parent',         'wins',                 'delete', true,  'an approver deletes any win'),
  ('w19', 'staff_linked',   'pro_notes',            'insert', true,  'a linked practice writes notes'),
  ('w20', 'staff_unlinked', 'pro_notes',            'insert', false, 'not without a link'),
  ('w21', 'parent',         'families',             'insert', false, 'families are created by create_family()'),
  ('w22', 'anon',           'families',             'insert', false, 'signed out: nothing'),
  ('w23', 'recovery',       'family_scripts',       'insert', false, 'scripts: helpers only'),
  ('w24', 'recovery',       'alignment_responses',  'insert', false, 'alignment: helpers only'),
  ('w25', 'staff_linked',   'families',             'update', false, 'practices read families, never write them'),
  ('w26', 'helper',         'medications',          'insert', false, 'not for a member who has their own account'),
  ('w27', 'recovery',       'medications',          'insert', true,  'their own medication'),
  ('w28', 'staff_linked',   'drug_tests',           'insert', true,  'tests scope: the practice logs a test'),
  ('w29', 'staff_linked',   'finance_requests',     'update', false, 'money: practices only read (and only with the scope)'),
  ('w30', 'anon',           'chat_messages',        'insert', false, 'signed out: nothing');

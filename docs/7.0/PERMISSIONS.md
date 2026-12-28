# FamilyBridge permissions: who can read and write what

One place for every access rule in the database, **as the migrations implement it today** (through
`20261201000300_crisis_check_usage.sql`, 61 files: main through `20261128000100_server_final.sql` plus the 7.0 track
B/C migrations `20261201*`; updated for `20261202000000_invite_pro_hardening.sql` and `20261202000300_server_fixes.sql`). Nothing here is a proposal: where a rule looks wrong it is listed under
[Findings](#findings) and left as it is.

- **Machine-readable copy:** `supabase/tests/permissions/matrix.sql`. The SQL tests read only that file. If you add a
  table, a SECURITY DEFINER function or a storage bucket, add it there and here, or CI fails on purpose.
- **Tests:** `supabase/tests/permissions/` (run with `scripts/sql-tests.sh`; CI runs them on every PR):
  - `rls.test.sql`: RLS is on for every public table; every table is in the matrix; server-only tables have no policy;
    no policy lets anon see rows unconditionally; no views skip RLS; the buckets match.
  - `definers.test.sql`: every SECURITY DEFINER function pins `search_path`, is in the matrix, and anon/authenticated
    can EXECUTE only what the matrix allows.
  - `family_smoke.test.sql`: two families, a linked and an unlinked practice, eight roles played like PostgREST does
    (`set role` + `request.jwt.claims`): 27 tables x 8 roles of reads and 30 writes compared with the matrix.
- `supabase/tests/permissions/invite_pro_hardening.test.sql`: the two holes fixed in 20261202 (a practice reading the
  `families` row, anyone who could see a practice reading its staff code), code formats, the code-guessing limit.
- `supabase/tests/server-fixes/server_fixes.test.sql`: the 20261202000300 fixes (a lapsed report authorization request
  asked again, `remove_member` on a pending request, names kept to 80 characters, the morning list's weekly release
  reminder, lab kits that stopped moving, a practice's "full" mark, an index for every foreign key, and the one-off
  removal of requests to join that no account stands behind).
- `supabase/tests/7.0/money_locks.test.sql`: `money_locks` answers as the insert check decides, and says which half
  holds a member (`sender_only`: a receipt owed on a request they logged for someone with no account stops them
  sending, not a parent logging one for them).
- The held-back `supabase/pending/lock_pro_family_and_staff_code.sql` is applied by `20261202000000_invite_pro_hardening.sql`
  (with the columns added since) and was removed.
- `20261202000700_billing_sos_fixes.sql` changes no access rule: two server-only functions for the Edge Functions
  (`apply_checkout_plan`: a paid checkout's plan step and its record on the checkout in one statement;
  `extend_practice_plan`: a renewal's `plan_until = greatest(...)`), two columns on the server-only
  `practice_checkouts` (`plan_applied_at`, `renewal_start`), and `start_crisis_session` uses a credit before it asks
  for Plus (same signature and grants). Tested in `supabase/tests/billing-sos/billing_sos_fixes.test.sql`.
- `20261202000100_pro_fixes.sql` changes no access rule: it redefines `reviewable_professionals`, `save_review`,
  `decide_handoff`, `submit_intake` and `pro_monthly_items` with the same signatures and grants (reviews once care has
  ended and the professional held a session or wrote to the family, never on being the responsible person alone; a
  handoff's fallback switches from a paying practice; intake answers past the respect filter; the monthly email's
  rows). Test: `supabase/tests/pro-fixes/pro_fixes.test.sql`.

## Roles

| Role | Who | How the database knows |
|---|---|---|
| **anon** | signed out | `anon` role, no `auth.uid()` |
| **Member (M)** | anyone with an *active* row in `family_members` for the family | `is_family_member(fid)` |
| **Helper (H)** | an active member who is **not** the person in recovery (parent, spouse, sibling, child, grandparent, professional) | `is_family_helper(fid)` |
| **Approver (A)** | parent/spouse/grandparent with an account; if the family has none, any non-recovery account holder; if only recovery accounts, the earliest one | `is_family_approver(fid)` via `family_approver_ids` |
| **Recovery (R)** | the person in recovery (`role = 'recovery'`) | `i_am_recovery(fid)` (any status) |
| **Family professional** | a member with `role = 'professional'` inside the family | `i_am_family_professional(fid)` |
| **Pending** | joined with a code, not approved yet | status `pending`: not a Member anywhere; sees only their own `family_members` row |
| **self / act-for** | *self*: the row's member is me (`my_member_id`). *act-for*: me, or a member with no account who hasn't left (`can_act_for`) | |
| **Practice staff** | active `org_staff` of a practice | `is_org_staff(org)`, `is_org_owner(org)` |
| **Pro(linked)** | staff of a practice with an active, unexpired `family_links` row to the family | `pro_linked(fid, org)` |
| **Pro(scope)** | Pro(linked) whose link has that scope on. A paid ongoing plan turns on money, meetings, appointments, tests, plan, check-ins; medications and chat then go by each person's own release | `pro_can_view(fid, scope)` |
| **Admin** | a row in `app_admins` | `is_app_admin()` |
| **service_role** | Edge Functions and cron only; bypasses RLS | never shipped to the app |

## Roles x data at a glance

R = read, W = write (insert/update/delete; details per table below). "own" = rows about or by themselves.

| Data | Approver | Helper | Recovery | Pending | Practice (linked) | Other family / anon |
|---|---|---|---|---|---|---|
| Family row, members | R, W (settings) | R, W (stage/program) | R, W (own name/color) | own member row | R (any link) | none |
| Check-ins | R, W own/act-for | same | R own + others' with no note; W own | none | R with checkins scope | none |
| Money requests | R, W (guarded votes, approvals, receipts) | R, W (guarded) | R, W own requests (guarded) | none | R with money scope | none |
| Family chat | R, W | R, W | R, W | none | R by each member's chat release; W only via `pro_can_post_chat` | none |
| Boundaries, goals, wins, trust ladder, pact | R, W | R, W | R, W (guarded: own content only; trust steps need helpers) | none | R with plan scope | none |
| Treatment plan, scripts, conversation logs, outreach, asks, moments, alignment, crisis credits | R, W | R, W | **none** | none | R with plan scope (scripts, plan, asks, moments); logs/outreach by chat release | none |
| Letters | own + shared-with-family | same | own only (cannot write any) | none | shared-with-practice, ongoing link | none |
| Medications, doses | shared ones + act-for | same | own + shared | none | shared + the person's release | none |
| Location check-ins | R (not family professional) | same | own | none | the person's release | none |
| Drug tests, lab kits | R, W own logs | same | R, W own logs | none | R/W with tests scope | none |
| Insights | R if Insights on | same | **none** | none | R only with all seven scopes | none |
| Practice notes | none | none | none | none | R/W | none |
| Crisis (SOS) sessions | R | R | only sessions they started | none | none (reports: crisis line staff) | none |

Pending members and anon get nothing beyond the above in any table. Practice staff of an **unlinked** practice get
nothing about the family.

## Tables

Legend: M, H, A, R, self, act-for, Pro(...) as above. "RPC only" = no policy for that operation; the app goes through
the named SECURITY DEFINER function (or the server does it). "Guard" = a BEFORE trigger that refuses or undoes column
changes for `authenticated`/`anon` (the real rule when the policy is broad).

### Family data (area `family`)

| Table | Read | Insert | Update | Delete | Guard / notes |
|---|---|---|---|---|---|
| `families` | M. A practice reads it only through `pro_family()` (what the family shares); `pro_read` was dropped in 20261202 | RPC only (`create_family`) | M, then guard | none | `guard_family_update`: name, invite code, money rules, radar sharing: A only; stage, program, outreach rotation, risk dates, came-home, focus, first step, recovery start: H or A; Insights only via `set_insights_enabled`; `radar_alert_at`/`insights_tried_at` server only. `guard_money_rules`: can't turn off "Receipt required" while you owe one. `limit_family_name` (20261202): a new or changed name is cut to 80 characters |
| `family_members` | M (all rows); own row (also pending); Pro(linked): active rows | M, placeholders only (`user_id` null); joining via `join_family` | M, then guard | RPC only (`remove_member`, `delete_account_membership`, admin RPCs) | `guard_member_update`: family/account can't change; `left_at` only via `remove_member`; role fixed once someone has an account; status only via `approve_member`; others' name/relation/color kept. `limit_member_name` (20261202): a new or changed name or relation is cut to 80 characters. `remove_member` on a pending request (their own, or by A) deletes the row, as `cancel_pending_request` does (20261202) |
| `agenda_items` | M, except R for `helpers_only` items; Pro(plan) | same as read | same | same | |
| `alignment_responses` | self and H (each helper sees only their own answers) | self and H | self and H | self and H | family view via `alignment_map` RPC |
| `appointments` | M; Pro(appointments) | M and (act-for, family professional, or status `upcoming`) | M and (act-for or family professional) | M and (act-for or A) | `verify_member_family` |
| `asks` | H; Pro(plan) | self and H | self | self | |
| `boundaries` | M; Pro(plan) | M and act-for(owner) | M, then guard | M and (act-for(owner) or A) | `protect_boundary`: only the owner changes the words; agreements merged per member |
| `care_contacts` | M; Pro(plan) | M | M | M | |
| `check_ins` | M, but R sees others' only when the note is empty; Pro(checkins) | M and act-for | M and act-for | M and act-for | |
| `chat_messages` | M; Pro by each author's chat release (`pro_sees_chat_item`) | M; staff of a practice allowed by `pro_can_post_chat` | none | none | `guard_chat_message` (author, abuse filter) |
| `conversation_logs` | H; Pro by chat release | self and not R | self | self | |
| `crisis_credits` | M and not R | none (server) | none | none | |
| `crisis_sessions` | M; R only sessions they started | RPC only (`start_crisis_session`) | none | none | |
| `dose_logs` | M when the medication is shared or act-for; Pro: shared + release | act-for the medication's person | same | same | |
| `drug_tests` | M; Pro(tests) | self as logger; or staff with Pro(tests) | the logger (member self, or staff/practice with tests) | logger; or A for family-logged rows whose logger left (never lab rows) | `guard_drug_test` |
| `family_change_events` | M | none (triggers) | none | none | |
| `family_documents` | uploader; audience `family`: M; `helpers`: H; not `mine` + `share_pro`: ongoing practice; not `mine`: licensed practice; `mine`: practice with the uploader's release | uploader self (`helpers` audience needs H) | uploader | uploader; A for non-`mine` | `guard_family_document`; anon has no table grant |
| `family_insights` | Insights on AND (M not R, or practice with all seven scopes) | none (server) | none | none | `guard_insight_after_clear` |
| `family_meetings` | M; Pro(plan) | M | M | M | |
| `family_moments` | H; Pro(plan) | self and H | self | self | |
| `family_pacts` | M; Pro(plan) | H | H | none | `pact_versioning` |
| `family_scripts` | H; Pro(plan) | H | H | H | |
| `family_subscriptions` | M | none (RevenueCat webhook) | none | none | |
| `finance_requests` | M; Pro(money) | M, then guard | M, then guard | M, then guard | `guard_finance_request`: you log for yourself, the person in recovery or a no-account member; approvers never log for another approver; receipt-owed lock; bill proof; votes only from approvers, never on their own request; receipts/acceptance via `money_receipt_action`. `guard_finance_delete` |
| `goals` | M; Pro(plan) | M | M | M | |
| `intervention_letters` | author; shared with family: M not R; shared with practice: ongoing link | self and not R | author | author; A when the author left | |
| `lab_kits` | M; Pro(tests) | RPC only (`register_lab_kit`) | none | registered kits: registrant self, or A when the registrant left | `register_lab_kit`: at most 5 kits waiting for a result per family, counting only kits whose status changed in the last 30 days (20261202), and 5 registrations a day per account |
| `location_checkins` | self; H except a family professional; Pro: the person's release (in and out times) | self | self | self | `guard_location_checkin` |
| `location_requests` | requester or target | self as requester, H, not family professional | target (answers) | requester while pending | `guard_location_request` |
| `location_sharing` | M | self | none | self | |
| `medications` | M when shared or act-for; Pro: shared + `pro_sees_medication` | act-for and M | act-for and M | act-for and M | |
| `meeting_logs` | M; Pro(meetings) | M, for any member of the family | M, then guard | M and (act-for or A) | `guard_meeting_log_update`: only act-for changes the meeting itself |
| `naloxone_kits` | M; Pro(plan) | M | M | M | |
| `outreach_messages` | H; Pro by chat release | self and H | self | self | |
| `pact_signatures` | M; Pro(plan) | self | self | self | |
| `program_progress` | M; Pro(plan) | self | none | self | |
| `safety_training` | M; Pro(plan) | self | none | self | |
| `treatment_plans` | H; Pro(plan) | H | H | H | one per family |
| `trust_steps` | M; Pro(plan) | H | M, then guard | H | `merge_trust_step`: non-helpers only set their own agreement; "earned" only once everyone agreed |
| `warning_observations` | H; M when radar is shared or own; Pro(plan) | self, `self_report` = I am R | self | self | |
| `wins` | M; Pro(plan) | M and act-for | M, then guard | M and (act-for or A) | `guard_win_update` keeps others' content; cheers merged |
| `family_stage_changes` | M; Pro: a live ongoing link, only changes at/after its `connected_at` (`pro_sees_stage_change`; SOS crisis links read none) | none (trigger `record_stage_change` on `families`; `families.stage_is_start` marks a late sign-up save as the start and is cleared, never stored) | none | none | authenticated: SELECT grant only |

### Practice data (area `practice`)

| Table | Read | Insert | Update | Delete | Notes |
|---|---|---|---|---|---|
| `organizations` | its staff (also pending), active members of a family that was ever linked to it (`my_family_had_link_to`, 20261128), Admin; every column but `staff_code` (column grant, 20261202: the owner reads it through `org_staff_code()`) | RPC only (`create_org`, which refuses a blank name) | Owner | none | `guard_org_update`; a new column must be added to the column grant |
| `org_staff` | staff of the org, self, families with an active link to it (active staff), Admin | RPC only (`create_org`, `join_org`) | self | RPC only (`remove_staff`) | `guard_staff_update` |
| `family_links` | M (crisis links hidden from R unless open to them); staff of the org | RPC only (`connect_org`, `invite_to_practice`, `decide_handoff`) | RPC only (`update_link_scopes`, `revoke_link`, `set_link_*`, `complete_care`) | none | |
| `care_handoffs` | M (invites hidden from R unless approver); staff of the sending practice; receiving practice once accepted | RPC only | RPC only | none | |
| `care_history_access` | staff of the org; M | none (server) | none | none | |
| `care_messages` | M (`hidden_from_recovery` hides from R unless sender/answerer); Pro(linked); later practices by `can_read_history` | member self with an active link; staff self with Pro(linked) | none | none | `guard_care_message`, `set_care_message_audience` |
| `care_sessions` | M; Pro(linked); history readers | Pro(linked) | Pro(linked) | Pro(linked) | |
| `care_tasks` | M; Pro(linked); history readers | Pro(linked), self as creator | M or Pro(linked), then guard | Pro(linked) | `guard_task_update`: the family only marks done/undone |
| `pro_notes` | Pro(linked); later practices with notes access | Pro(linked), self as author | author with Pro(linked) | author; Owner for notes whose author was removed | `guard_pro_note`. **Families never read practice notes** |
| `chat_releases` | M; Pro(linked) | RPC only (`answer_chat_release`) | none | none | authenticated: SELECT grant only |
| `info_releases` | signer; recipients; Pro(linked) for practice releases | signer self | signer (revoke) | none | `guard_info_release` |
| `intake_templates` | staff of the org; families linked to it | RPC only | RPC only | none | SELECT grant only |
| `intake_responses` | the member self; staff of the org | RPC only (`submit_intake`) | none | none | SELECT grant only |
| `report_authorizations` | the member self; staff of the org | RPC only | RPC only | none | SELECT grant only. One open request per person and recipient; one whose last day has passed unanswered is renewed in place when the practice asks again (20261202) |
| `report_log` | M; staff of the org | RPC only (`log_report`) | none | none | SELECT grant only |
| `access_log` | M; staff of the org | RPC only (`log_access`) | none | none | |
| `crisis_session_reports` | staff of the org | none (server) | none | none | |

### Directory (area `directory`)

| Table | Read | Write | Notes |
|---|---|---|---|
| `pro_listings` | the listing's staff member, the practice owner, Admin | RPC only (`save_my_listing`, `set_my_listing_paused`, `review_listing`) | families search via `directory_search` |
| `pro_reviews` | the author (self), Admin | RPC only (`save_review`, `reply_review`, `hide_review`, `report_review`) | public reads via `directory_reviews` |
| `directory_requests` | H (not a family professional); staff of the org | RPC only (`send_directory_request`, `answer_directory_request`, `withdraw_directory_request`) | SELECT grant only |

### Per-user, admin, config

| Table | Area | Read | Write |
|---|---|---|---|
| `push_tokens` | user | own | delete own; insert/update via `claim_push_token`; `release_push_token` (anon, Finding F5) |
| `rehearsal_sessions` | user | own | none (server) |
| `app_admins` | user | own row | none |
| `admin_audit` | admin | Admin | none (admin Edge Function) |
| `app_config` | config | signed in: only key `crisis_requires_plus` | none |
| `feature_switches` | config | signed in: global and stage switches; family switches of their own family; Admin all | RPC only, admins: `admin_set_feature_switch`, `admin_clear_feature_switch` (audited in `admin_audit`); the app reads `my_feature_switches()`, Edge Functions `feature_on` / `feature_switches_for` |

### Server-only tables (area `server`: RLS on, no policy)

Only service_role and SECURITY DEFINER code reach these: `coach_usage`, `crisis_participants`,
`family_insights_cleared`, `family_shift_alerts`, `free_ai_usage`, `lab_partners`, `listing_views`,
`live_coach_usage`, `location_asks`, `money_former_accounts`, `money_proof_checks`, `money_proof_files`,
`plus_subscribers`, `practice_billing`, `practice_checkouts`, `pro_digest_sent`, `pro_monthly_sent`, `pro_usage`,
`review_blocks`, `review_reports`, `square_plan_variations`; and since 20261128 / 7.0: `ai_attempts` (AI retry
counts), `crisis_check_usage` (rate limit for the crisis classifier, via `bump_crisis_check`), `lab_kit_registrations`
(per-account kit registration limit), `push_claims` (one push per event), `usage_event_names` and `usage_events`
(privacy-safe analytics: event name, app version, platform, day, random install id; written by `track_usage`, read by
`admin_usage_report` through the `security_invoker` views `usage_weekly` / `usage_funnel`, which have no grants), and
`usage_daily_counts` (one row per day: events arrived, the daily cap's counter; written by `track_usage`); since
20261202: `code_misses` (wrong codes per account per clock hour: `preview_org` counts a miss through `note_code_miss`;
`assert_code_tries` makes `preview_org`, `join_family`, `join_org`, `connect_org` and `create_handoff` answer "too many
tries, wait a bit" after 20).

### Table grants

Most older tables still carry Supabase's default grants (anon and authenticated: SELECT/INSERT/UPDATE/DELETE), so RLS
is the only barrier there (see F8). Newer tables were created with explicit grants: authenticated SELECT only on
`chat_releases`, `directory_requests`, `intake_*`, `pro_listings`, `pro_reviews`, `report_*`; no anon grant on
`family_documents`, `family_moments`, `info_releases`, `location_*`, `naloxone_kits`, `outreach_messages`,
`safety_training`, `warning_observations`; nothing at all on most server-only tables, including the 7.0 ones (`crisis_check_usage`, `usage_daily_counts`,
`usage_event_names`, `usage_events`: `revoke all` from anon and authenticated). `organizations` (20261202): no table
SELECT for anon or authenticated; authenticated has SELECT on every column but `staff_code`. `code_misses`: nothing.

## Storage

| Bucket | Public | Read | Insert | Update / delete |
|---|---|---|---|---|
| `branding` (2 MB, png/jpeg/webp) | **yes** (anyone with the URL) | owner of the practice in the first folder | owner | owner |
| `documents` (10 MB, pdf/images) | no | follows `family_documents` read rules for the row with that path; the uploader's own file before its row exists | M of the family in the first folder (one folder deep) | delete: uploader, or A for non-`mine`; the uploader's unclaimed file |
| `receipts` (10 MB, images/heic/pdf) | no | M of the family in the first folder | M | none (server) |

## RPCs (SECURITY DEFINER functions)

All 185 pin `search_path`. Who may EXECUTE (exact signatures in `matrix.sql`):

- **server only (50)**: `admin_regenerate_codes`, `admin_remove_member`, `admin_set_member`, `admin_set_staff`,
  `assert_org_capacity`, `call_edge`, `care_message_audience`, `charge_free_insights`, `claim_receipt_push`,
  `clear_family_insights`, `clear_old_locations`, `crisis_cycle`, `delete_account_membership`, `directory_matches`,
  `families_due_shift_check`, `families_needing_insights`, `family_all_released`, `family_approver_ids`,
  `family_is_premium`, `family_sponsor`, `free_ai_limit`, `listing_live`, `member_declined`,
  `money_approval_blocked`, `money_file_exists`, `money_file_sender`, `money_person_rows`, `money_receipt_owing`, `move_apple_plan`,
  `org_can_list`, `org_family_count`, `org_family_limit`, `org_plan_active`, `pro_digest_items`, `pro_monthly_items`,
  `record_money_check`, `refund_free_ai`, `refund_live_usage`, `refund_trial_ai`, `sole_active_staff`,
  `take_money_check`, `use_trial_ai`; since 20261128 / 7.0: `bump_ai_attempt`, `claim_push`, `release_push_claim`,
  `feature_on`, `feature_switches_for`; since 20261202: `assert_code_tries`, `note_code_miss`, and (20261202000700,
  practice billing) `apply_checkout_plan`, `extend_practice_plan`.
- **signed in (99)**: each checks the caller inside. Family: `create_family`, `join_family`, `approve_member`,
  `remove_member`, `cancel_pending_request`, `my_pending_family`, `merge_placeholder_member`, `regenerate_family_code`,
  `set_insights_enabled`, `alignment_map`, `family_plan_status`, `undo_boundary_log`, `unshare_letter`,
  `ask_for_help`, `money_receipt_action`, `money_owed_by_joining`, `money_locks`, `register_lab_kit`, `active_labs`,
  `start_crisis_session`, `crisis_line_status`, `crisis_link_open_to_me`, `radar_is_shared`, `family_insights_on`,
  `i_am_recovery`, `i_am_family_professional`, `is_family_helper`. AI/billing: `ai_allowance`, `use_free_ai`,
  `user_has_plus`, `bump_coach_usage`, `bump_live_usage`, `bump_pro_usage`. Practice: `create_org`, `join_org`,
  `approve_staff`, `remove_staff`, `regenerate_staff_code`, `org_staff_code`, `preview_org`, `org_at_capacity`,
  `connect_org`, `invite_to_practice`, `update_link_scopes`, `revoke_link`, `set_link_ai`, `set_link_guidance`,
  `complete_care`, `create_handoff`, `decide_handoff`, `cancel_handoff`, `handoff_org_paid`, `answer_chat_release`,
  `log_access`, `log_report`, `request_report_authorization`, `answer_report_authorization`,
  `revoke_report_authorization`, `save_intake_template`, `submit_intake`, `pro_family`, `pro_can_post_chat`,
  `pro_can_view_all`, `pro_has_ongoing_link`, `pro_licensed`, `pro_member_released`, `pro_org_can_view`,
  `pro_sees_chat_item`, `pro_sees_medication`, `can_read_history`, `is_my_staff_id`, `my_family_linked_to`.
  Directory: `directory_has_listings`, `directory_search`, `directory_reviews`, `reviewable_professionals`,
  `save_my_listing`, `set_my_listing_paused`, `review_listing`, `my_listing_reviews`, `save_review`, `reply_review`,
  `hide_review`, `report_review`, `block_review_author`, `unblock_review_authors`, `send_directory_request`,
  `answer_directory_request`, `withdraw_directory_request`. Other: `claim_push_token`, `document_file_unclaimed`,
  `is_app_admin`. Since 7.0: `my_feature_switches`, `bump_crisis_check`, `my_family_had_link_to`, the stage-history
  policy helper `pro_sees_stage_change`, and the admin RPCs
  `admin_feature_switches`, `admin_set_feature_switch`, `admin_clear_feature_switch`, `admin_usage_report` (each
  refuses anyone who isn't in `app_admins`).
- **anon too (11)**: the policy helpers `can_act_for`, `is_family_approver`, `is_family_member`, `is_org_owner`,
  `is_org_staff`, `my_member_id`, `my_staff_id`, `pro_can_view`, `pro_linked` (each answers false/null without a
  signed-in user; anon needs them because policies for role PUBLIC call them), `release_push_token` (F5), and
  `track_usage` (7.0 analytics, sent before sign-in too; F12).
- **trigger functions (28)**: can't be called outside a trigger, even where the default EXECUTE grant remains.

## Findings

Found while deriving this matrix and getting the existing SQL tests to run in CI (2026-11-30). **None was changed.**
F1-F4 made `supabase/tests/known-failures.txt` list the two older SQL test files. F1 + F2 were fixed by the 20261130
migrations and F3 + F4 by `20261202000300_server_fixes.sql`, so the list is empty and every SQL test file runs to its
end in CI.

**F1 + F2 fix: PR #39 into `main`** (`20261130000000_money_rules_member_delete.sql`, not applied yet; Matt applies).
Its test `supabase/tests/money-rules-delete/money_rules_member_delete.test.sql` is in this suite as a known failure
until that migration reaches `release/7.0`; with it applied, that test and `year_end_audit.test.sql` both pass.

| # | Severity | Finding | Where | Suggested fix (needs a migration, Matt applies) |
|---|---|---|---|---|
| F2 | **High** (fix: PR #39) | Deleting the family member who last changed the money rules fails: the FK `families.finance_rules_changed_by ... on delete set null` updates `families`, and `guard_money_rules` (BEFORE UPDATE) puts the old member id back because `finance_rules` didn't change, so the delete hits the FK. `delete_account_membership` deletes the member row, so **in-app account deletion fails** for that parent (App Store 5.1.1(v)). Reproduced by `whole_app_audit.test.sql` section 53 (`delete_account_membership` for a parent who had changed the money rules) | `20261127000000_money_proof.sql` `guard_money_rules` | In the trigger, only keep `finance_rules_changed_by` when `current_user in ('authenticated', 'anon')` (the FK action runs as the table owner), or only when the new value isn't null |
| F1 | Medium (fix: PR #39) | Deleting an auth user directly (dashboard, `auth.admin.deleteUser` while a member row still points at them) fails: `family_members.user_id` is set to null, the `keep_former_account` trigger then inserts that user id into `money_former_accounts`, whose FK to `auth.users` fails because the user is being deleted. The app's delete-account flow deletes member rows first, so it's not hit there | `20261127000000_money_proof.sql` `keep_former_account` | Skip the insert when the user no longer exists (`if exists (select 1 from auth.users where id = old.user_id)`), or make the FK deferrable |
| F3 | Low (performance) (fixed 20261202) | 26 foreign keys added since 2026-11-15 have no index starting with their column (the whole-app audit's rule 47/49): `location_asks.family_id`, `report_log.authorization_id/staff_id/org_id`, `pro_listings.reviewed_by`, `pro_reviews.org_id/family_id`, `listing_views.viewer`, `directory_requests.member_id/staff_id`, `intake_responses.member_id`, `intake_templates.updated_by`, `report_authorizations.member_id/requested_by`, `review_blocks.member_id`, `review_reports.user_id`, `finance_requests.receipt_accepted_by/receipt_retake_by/receipt_waived_by/logged_by`, `money_former_accounts.family_id/user_id`, `money_proof_files.request_id`, `money_proof_checks.request_id`, `families.finance_rules_changed_by`, `feature_switches.updated_by` (7.0) | migrations 20261115-20261201 | Done in `20261202000300_server_fixes.sql`: one index (`<table>_<column>_fk_idx`) per foreign key that had none |
| F4 | Medium (performance) (fixed 20261202) | `note_practice_full` is a FOR EACH ROW trigger on `family_links` that recounts the practice's families every row, so bulk link changes are quadratic: deleting a practice with 5,000 links takes ~15 s (7.6 s in this trigger alone; the whole-app test's limit is 2 s) | `20261125000000_practice_rules.sql` | Done in `20261202000300_server_fixes.sql` for the case the test measures: a connection deleted along with its practice is skipped (nothing is left to recount or notify). Other bulk changes of one practice's connections still recount per row |
| F5 | Low | `release_push_token(text)` is executable by anon: anyone who has a device's push token string can delete that registration (stop its notifications). Probably meant for sign-out after the session expired | `push_tokens` RPCs | Require the token's owner, or keep anon but log it; tokens are not public, so low |
| F6 | Info | Practice staff with the money scope read `finance_requests` (including `receipt_path`/`proof_path`) but no storage policy lets them open the `receipts` files. Every active family member, including the person in recovery, can read every file in the family's receipts folder (they can read the requests too) | storage policies | Decide whether practices should see receipts; if yes, add a read policy by `pro_can_view(fid, 'money')` |
| F7 | Info | Several policies for role PUBLIC call functions only `authenticated` may run (`pro_can_post_chat`, `pro_sees_chat_item`, `is_family_helper`, `i_am_recovery`, ...). A signed-out request gets "permission denied for function" instead of an empty result. Nothing leaks | many policies | Give those policies `to authenticated`, or revoke anon's table grants (F8) |
| F8 | Info (defense in depth) | anon still holds SELECT/INSERT/UPDATE/DELETE on most older public tables (Supabase's old default); RLS is the only thing stopping it | grants | Revoke anon on all family/practice tables (the app never queries them signed out) |
| F9 | Info | RLS on `finance_requests` (ALL for any member), `families` and `family_members` (UPDATE for any member), `trust_steps`/`wins`/`meeting_logs`/`boundaries` (UPDATE for any member) and `care_tasks` (UPDATE for the family, no WITH CHECK) is broad; the real rules live in the guard triggers listed above. Correct today (the smoke test checks several), but any new column on these tables is writable by every member unless its guard is updated | those tables | Keep guards and this doc in step; add a smoke-test row per new guarded column |
| F10 | Info | `meeting_logs` insert lets any member log a meeting for any other member of the family (including the person in recovery logging one for a parent). Likely intended (parents verify meetings), worth confirming | `meeting_logs` `family_insert` | Confirm with Matt |
| F12 | Low | `track_usage` (anon) accepts any install id; one caller can fill the day's cap (`usage_daily_cap()`) with made-up installs and crowd out real events for that day. No personal data is involved and names must be on the `usage_event_names` list. Fixed 2026-12-01: events may be dated only today or yesterday (anything else is filed under today), and the cap counts every event as it arrives in a one-row-per-day counter (`usage_daily_counts`, upsert ... returning), so back-dating no longer escapes it and no call counts the table. 2026-12-02: only events whose name is on the list count toward the cap, so junk can't black out a day | `20261201000100_usage_events.sql` | Still open: a per-install daily cap, or rate-limit by IP in an Edge Function in front |
| F13 | Info (accepted) | A family helper with a hand-made client can send `families.stage_is_start = true` with their family's first real stage change (while still at the default "still using"), so the stage history records that move as where the family started instead of "treatment started". It only misstates that family's own outcome. `families.created_at` is no longer read for the sign-up window (the family's creation row in `family_stage_changes` is) and app writes can't change it (`guard_family_update`, 20261201000200) | `20261201000200_stage_changes.sql` | Accepted (Matt/lead, 2026-12-02) |
| F14 | **High** (fixed 20261202) | `families.pro_read` let any staff member of a linked practice select the whole `families` row: money rules and relapse plan with those areas off, and the family's invite code. The app read it through `pro_family()` since 6.2; the policy stayed for 6.0/6.1 | `20260925000000_professional_layer.sql` | Dropped (the held-back pending file) |
| F15 | Medium (fixed 20261202) | Anyone who could read a practice's row (every active member of a family ever linked to it, the person in recovery included) could select its `staff_code` and ask to join its team | `org_read` | Column grant without `staff_code`; the owner uses `org_staff_code()` |
| F16 | Low (fixed 20261202) | Codes matched only `upper(trim())`: a dash, a space in the middle or a full stop failed (the first-run screen stripped them, Our Professionals and the staff code field didn't). No limit on guessing codes. `join_family` took any role the table allows, `create_org` a blank name | code RPCs | Codes also match with everything but A-Z/0-9 removed; 20 misses an hour per account (counted where a lookup returns: `preview_org`; a call that raises can't keep a counter); joining roles = the app's six; a name is required |
| F11 | Info | `i_am_recovery` doesn't check status, so a pending or departed recovery member still counts as "recovery". It is only used to restrict, so this is the safe direction | helper | none |

### Test-harness notes (not database findings)

- The older SQL tests (`supabase/tests/improvements`, `whole-app-audit`, `year-end-audit`) were written for a plain
  Postgres replay. To run them on a Supabase CLI database they needed fixture-only fixes, no assertion changed:
  retired money categories (`c`, `housing`, `bills`, `health` → `other`), storage RLS/index/delete done the way the
  CLI's storage schema allows, and a `drop column ... cascade` that a later policy now depends on.
- `supabase/tests/year-end-audit/repairs_before.sql` / `repairs_after.sql` need a half-way replay and are not run in CI.
- `supabase/tests/audit-backend/run.py` (its own container, baseline commits) is not run in CI.

## Family programs

`helper_steps`, `helper_decisions` and `helper_breaks` are server-only tables. The authenticated
`helper_programs` RPC requires the current active family helper and the family_programs switch.
Steps, notes and daily load totals stay private. Each monthly scenario returns only my answer and
aggregate counts after I answer. A comparison in a small family can make another answer apparent.
A request explicitly shares the requester, date, time of day, task and volunteer with active helpers.
Neither practice links nor family membership alone grant access. The `retire_helper_programs` trigger
clears personal data and assignments when a helper leaves or becomes ineligible.

## Organization programs

The six program tables are server-only. The authenticated `organization_programs` RPC checks
the requesting member or active staff account against the requested connection. Only family
approvers select a primary organization, share progress, accept alumni access, book appointments
or opt into reporting. Current members of the family can see the same family support plan and
confirmed appointments. Staff cannot see individual poll votes or self-ratings through the API.
The server keeps the respondent ID to enforce one vote per person.

An owner selects alumni hosts. Each host posts their own hours. A booking never grants clinical
access. The private `academy-video` bucket checks the organization, plan and audience before
playback. `program_benchmarks` returns only grouped results. See
[rollout and limits](../ORGANIZATION_PROGRAMS.md) for thresholds and consent boundaries.

## Verified private updates

`clinical_clearances`, `clinical_bindings` and `clinical_audit` have RLS with no client policies
or direct service-role grants. Operators record clearance and verification evidence. The Edge
Function calls only `begin_clinical_check` and `finish_clinical_check` using the server role.
Both check the exact release, recipient account, topic, organization and ongoing connection via
`clinical_context`. Lifecycle triggers log evidence changes and retire bindings on withdrawal,
a change of account or membership, and a change of care episode. No existing family role,
practice role, document share or plan grants access. See [rollout and verification](../CLINICAL_UPDATES.md).
## Support center and Live Coaching (7.1.0 build 2)

The authenticated `support_center(p_family, p_org, p_action)` function checks active membership or staff access. Six private `fb_support` tables have RLS enabled and no client access. A practice's default settings are per staff account. Per-family settings override them. All push categories start off. The delivery job rechecks the applicable access before queuing generic Expo pushes. A sent record represents queuing, not a device receipt. Lab alerts remain switched off.

The invoker-rights `live_agreements(p_family)` function reads under the caller's existing RLS. Only current nonprofessional family participants may retrieve unanimously agreed wording. Live Coaching checks AI consent and Plus, then reads that wording afresh when enabled. The model receives no vote map or log. The Admin presentation uses in-memory fictional data.

The intervention group entry point `start_rf_group` is service-only. Only authenticated staff with a current practice membership can use `rf_groups`. Attachment also checks the active plan, verified account, ongoing family link and plan sharing. The private table fb_starter.pending_groups grants no direct client access.

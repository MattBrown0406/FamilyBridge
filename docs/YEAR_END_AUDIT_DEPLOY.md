# Year-end audit: deploy order

Migrations first, then functions. The functions below call columns and RPCs the migrations add.

## Before you start: timing to decide

**`pro-assistant` stops for every family the moment it deploys**, because every link starts with `ai_allowed = false`. Families can only turn it on with an app build that calls `set_link_ai`. Ship that build first, or expect practices to see `family_ai_off` until families update and allow it.

Live Coaching keeps working between the two steps: `bump_live_usage` takes no argument too, and counts that as a cue until `live-coach` is deployed.

## Before you start: needed outside this repo

- Supabase Auth's redirect allow list must include `https://familybridge-app.vercel.app/**` (it's recorded in `supabase/config.toml`, but add it in the dashboard: never run `supabase config push`, which overwrites the live SMTP and redirect settings) before `admin` deploys. A reset link to an address not on the list goes to the site URL, `familybridge://`, which is dead on the web.
- `app_admins.email` must hold the addresses to tell when a paid practice plan lands on `manual` (no renewal). `RESEND_API_KEY` is the existing one.
- Payment links already open keep offering Apple Pay and Google Pay. A payment through one lands on `manual` and emails an admin.

## 1. Migrations

Apply every pending migration, in order, then check that none is left:

```sh
supabase migration list --linked   # what is pending
supabase db push --linked          # applies them in order
supabase migration list --linked   # nothing pending
```

`20261102000000_year_end_audit.sql` runs after `20261101000000_whole_app_audit.sql`. Both must be applied before any function below.
`admin` needs `20261101000000` in particular: `admin_remove_member` lives there.

Notices the year-end migration can print, neither of which stops it:

- `turned off N extra crisis line(s)`: there was more than one crisis line. The oldest stays, which is where SOS sessions already went.
- `goals with steps that are not a list exist`: `goals_steps_is_array` stays NOT VALID. New writes are checked, old rows aren't. Those goals still crash the Goals screen until they are repaired; find them with `select id, family_id from goals where jsonb_typeof(steps) <> 'array'`.

What it changes in existing rows, once:

- duplicate pending handoffs and invites: all but the oldest are cancelled;
- families whose only account holders are the person in recovery, still marked `active`, with a recovery start day: moved to `recovery`;
- pending money requests that nobody but the requester could ever vote on go back to `declined`;
- `family_links.connected_at` is filled from `created_at`; every link starts with `ai_allowed = false`;
- `crisis_sessions.paged_at` is filled from `started_at`, so no old session is paged again.

## 2. Functions

All of them, after the migrations. Each one bundles a changed file:

| Function | Why |
| --- | --- |
| `admin` | Second crisis line answers 409; `capped` on the family and practice lists; password reset links to the web app for accounts with no app on a device; shared Square code |
| `coach` | AI SDK pinned |
| `crisis-close` | Pages again while `paged_at` is empty; transcript lines record `sender_member_id`; AI SDK pinned |
| `delete-account` | Shared Square code |
| `doc-ai` | Image limit 5M base64 characters, as in `coach`; dates by the US day; AI SDK pinned |
| `insights` | Dates by the US day; AI SDK pinned |
| `lab-results` | Rejection removes the linked test and tells the family; a changed result tells the family |
| `live-coach` | Only cues count against the limit; failures are given back; 911/988 on a refusal; AI SDK pinned |
| `notify` | Failed reads answer 5xx; sets `paged_at`; who votes on money is told; missed-appointment nudge skips the person in recovery |
| `outreach` | AI SDK pinned |
| `practice-billing` | `https://familybridge-app.vercel.app` is an allowed return address; shared Square code |
| `pro-assistant` | Answers 403 `family_ai_off` unless the family allowed it; AI SDK pinned |
| `rehearse` | AI SDK pinned |
| `revenuecat-webhook` | A restore under another account carries the practice plan to the practice that account owns (`move_apple_plan`); a late ending of an older purchase is ignored, using the new `practice_billing.purchased_at` (so deploy it after the migrations, or it answers 500); shared Square code |
| `square-webhook` | Shared Square code (no wallets, previous subscription kept, admin emailed on `manual`) |

```sh
for f in admin coach crisis-close delete-account doc-ai insights lab-results live-coach notify outreach practice-billing pro-assistant rehearse revenuecat-webhook square-webhook; do
  supabase functions deploy "$f" --project-ref <ref>
done
```

## Also in the migrations

- `20261101000000` reopens money requests from the last 60 days that a bug declined with no "no" vote. They return as pending with no push.
- `20261102000000` moves the Family Insights run to the US evening (`*/10 22-23,0-4 * * *` UTC, so up to 1,680 families a day), so reads and their pushes stop drifting into the night.
- `20261102000000` also keeps urgent and SOS messages, the answers to them, crisis links and sessions, and crisis line invitations away from the person in recovery unless they're their own. Each message stores its audience (`hidden_from_recovery`, `answers_member`), existing messages are filled in by the same rule, and `notify` reads it before pushing a practice's reply, so deploy `notify` after the migration. Someone in recovery who starts SOS during a helper's session joins it at no cost and the line is paged (`crisis_participants`).

- `undo_boundary_log` is new: it takes back a boundary log entry just made, which an app write can't do because the log only grows.
- `merge_placeholder_member` is new: an approver can say someone added without a phone is the same person as someone who joined. It moves everything pointing at the earlier row. There's no undo.

## The 6.1 app against this backend

- Someone on 6.1 who logs a money request for another account holder (a sibling, or in a recovery-only couple the other person) is refused, with a banner in English. No data is damaged.
- Someone in recovery on 6.1 who edits the recovery date is refused the same way when the family has helpers.
- 6.1's practice screen doesn't say who a reply reaches, so crisis line staff should be on 6.2 first.
- Someone on 6.1 who writes clear Spanish profanity (`mierda`, `pendejo`, ...) sees it post, then disappear, with an English banner: 6.1's own filter doesn't know these words, and its message isn't restored. To avoid that, hold section 25's one regex line until 6.1 retires; 6.2's client stops these words either way.
- In a family with no parent or partner, a sibling on 6.1 now gets the "open FamilyBridge to vote" push but 6.1's screen still says only parents can vote. Those requests were already stuck before this; 6.2 lets them vote.

## Decisions before submitting 6.2

- **`REVENUECAT_SANDBOX_CREDITS`** (edge function secret): without `true`, a sandbox purchase of an SOS session grants nothing, so App Review would buy a session that never arrives. Set it to `true` for the review window, knowing a sandbox credit starts a real session that pages the crisis line.
- **`supabase/pending/lock_pro_family_and_staff_code.sql`** still isn't applied: until it is, a linked practice can read the whole `families` row through the API (invite code, relapse plan, money rules, where the person came home from, the family's hard dates), even on an SOS link. The app only shows what `pro_family()` allows. 6.1's practice screens read that table directly, so apply it once 6.1 is retired. (Applied by `20261202000000_invite_pro_hardening.sql`, which removed the pending file.)


# FamilyBridge second bug audit — September 29, 2026

## Scope and delivery boundary

Baseline: `6736e2fcec92a19429bdc0fe460aafbf92a874d8`, branch `fix/familybridge-second-audit`, isolated worktree `/root/familybridge-second-audit`. Read `BUG_AUDIT_2026-09-29.md` before investigation. Installed this worktree's own dependencies with `npm ci --ignore-scripts`; did not change the original audit checkout or app dependency versions.

This is a bounded source, deterministic-runtime, isolated-database, and demo-browser audit—not a claim of zero remaining bugs. Reviewed auth/onboarding and account transitions; family refresh/writes and membership; professional store/sync and care actions; admin query lifecycle; dates/document import; notifications/reminders; final finance/SOS SQL definitions, guards/RLS; deletion/notification edge-function boundaries. Existing professional, synchronization, reminder and SOS regressions were rerun, not claimed as new fixes. All 14 edge entrypoints typechecked. Browser route coverage is demo-only, not authenticated end-to-end production coverage.

No production records, payments, emails, native releases, deployment, migration push, Git push, or merge were performed. The rebuilt project's reference is `iqyjgieixvctpcfhugvn`; no project was linked or queried. The previous report's “unapplied” delivery wording is historical: the delegating context says its `...00301` migration was deployed. **Only the new `...00302` migration below awaits review/deployment.**

## Confirmed findings and minimal repairs

1. **Onboarding callbacks crossed account boundaries (high).** All four create/join family/practice actions could run from stale account-A callbacks using the current auth client, or finish after logout and set `mode=loading` permanently because `loadSynced(A)` correctly refused to run. Epoch/principal checks now guard entry and continuations, including the second family-date write and pending-member notification. Approval entry is similarly guarded. Eight executable delayed/stale callback cases fail on baseline, pass after repair. Requests already accepted by the server cannot be recalled.
2. **Family creation silently ignored a failed recovery-date update (medium).** Creation committed, the second write failed, yet the action returned success. The created family still loads (avoiding duplicate-creation retry), but the returned error and persistent sync banner now report the date failure. One regression fails on baseline. This reports partial success honestly; creation/date update are still separate transactions.
3. **Demo restoration could undo leaving demo (medium).** Delayed storage restoration unconditionally re-entered demo after the user left it. Demo entry/exit now invalidate older work; authenticated users cannot enter demo through a stale callback. One baseline failure.
4. **Family membership revocation left private cache active (high).** Realtime refresh loaded family data without rechecking membership; explicit overlapping reads could let an older valid snapshot undo a newer revoked-membership result. Realtime now rechecks identity/membership, latest-request ordering fences reads, and revoked/pending membership clears the family snapshot, subscription and local reminders. Two baseline failures. This is detection on refresh/event, not a guarantee of immediate offline revocation.
5. **Admin results outlived identity/focus (high).** Query identity omitted account ID; sign-out did not invalidate an in-flight response, and blur supplied no cleanup. Results, errors and loading state are now account/mode/access scoped, stale responses are invalidated, and queries wait for actual admin eligibility (or explicit admin demo). Four baseline failures cover first-render masking on A→B, late sign-out response, blur, and non-admin query suppression. Server authorization remains authoritative.
6. **Push registration was untruthful and raced logout (high).** A returned upsert error was reported as success; delayed permission work could register after logout, and an accepted upsert could complete after token deletion. Generation fencing plus a serialized write/delete queue fixes those races without waiting for a pending permission dialog. Three baseline failures and one existing-behavior control. Offline token deletion remains best-effort; see limitations.
7. **Account deletion interpreted failed reads as empty households/teams (high).** Returned database errors became `[]`, permitting deletion of the entire shared family/practice or deletion of Auth identity without required cleanup/successor promotion. All PostgREST reads/writes/RPCs now throw on error and the handler returns a sanitized failure before dependent destructive steps. Storage list/remove errors also stop the operation. Nine injected-failure cases fail on baseline; successful member deletion remains a passing control. This is fail-closed sequencing, **not** an atomic transaction across Database, Storage, Auth and Square.
8. **Revoked/pending parents' old votes still approved money requests (high).** Required approver count excluded inactive/accountless parents, but the actual vote tally included them. An old vote plus a remaining parent's vote approved a request without enough eligible parents. The additive migration filters tally rows to the same family, active status and a non-null account. Real PostgreSQL tests reproduce both removed and pending voters; an active-voter control passes. Already-decided historical requests are intentionally unchanged.
9. **Malformed AI-extracted appointment dates crashed or silently rolled over (medium).** `2026-13-10` threw in `toISOString`; `2026-02-30` became an incorrect March appointment. One shared checked local-date parser now drives both preview and application; invalid dates become existing “arrange appointment” tasks instead of appointments. Two baseline failures plus invalid-text/valid-leap-day controls.

## Executed verification

Final app gates:

- `npm test` (rerun after the review fix): **98 tests; 89 passed, 0 failed, 9 database tests intentionally skipped** outside the database runner.
- `npm run typecheck`: passed.
- `npm run export:web -- --clear`: passed; fresh web artifact used for browser verification.
- `npx --yes deno check --no-lock --node-modules-dir=none supabase/functions/*/index.ts`: passed for all 14 entrypoints using Deno 2.9.6. Existing floating `npm:` import ranges resolved in Deno's cache; no generated Deno lockfile or dependency upgrades are part of the patch.
- `PLAYWRIGHT_MODULE=/root/.hermes/cache/scratch/familybridge-second-browser/node_modules/playwright node tests/second-audit-browser.cjs`: **30 routes, no page exceptions, unexpected redirects, empty pages or horizontal overflow**, Chromium 145, viewport 390×844. Includes family, professional and admin demos. The script serves the fresh local export on an ephemeral loopback port, blocks all external requests and exits nonzero on collected failures. Playwright 1.58.2 is isolated scratch tooling, not an app dependency.
- `git diff --check` and staged diff check: passed.

Original second-audit red/green evidence below predates the four review-fix cases. Read-only baseline mode (`AUDIT_BASELINE=6736e2f`) transpiles source from `git show`, without swapping worktree files:

| Suite | Baseline failures / passes | Fixed new cases |
|---|---:|---:|
| `audit-family.test.ts`, `--test-name-pattern='second audit:'` | 12 / 0 | 12 pass |
| `second-audit-admin.test.ts` | 4 / 0 | 4 pass |
| `second-audit-push.test.ts` | 3 / 1 | 4 pass |
| `second-audit-deletion.test.ts` | 9 / 1 | 10 pass |
| `second-audit-dates.test.ts` | 2 / 2 | 4 pass |
| `second-audit-finance.test.ts`, database baseline | 2 / 1 | 3 pass |

The original **37 new cases** include **32 baseline failures and 5 controls**. The review fix below adds four more cases, for **41 added cases** across this audit and its review fix; its two failures are against the review HEAD, not the original baseline. Hook/module/edge-handler tests execute actual transpiled code with deterministic IO/hook doubles; these are not native renderer, real SDK delivery, deployed Edge Function, or device tests.

### Independent-review regression fix

Review found that the membership-aware realtime callback introduced in `861cc674` called `loadSynced`, whose catch changed mode to `offline` after a transient read error. Subsequent events required `synced`, so the subscription could never recover by itself. Background reconciliation now explicitly preserves the last synced mode and snapshot on read errors while exposing the error; initial loading and explicit refresh retain offline/retry behavior. Confirmed missing/pending membership still clears private state and stops the subscription, and identity/request-order fences are unchanged.

Added actual-provider lifecycle-contract tests for transient membership and family-data read failures, followed by a healthy event and then confirmed revocation, plus initial-load and explicit-refresh error/retry controls. Red proof: `AUDIT_BASELINE=861cc674 npx tsx --test --test-name-pattern='transient realtime|read failure still offers' tests/audit-family.test.ts` returned **2 failed / 2 passed**: both recovery cases observed zero next-event reads instead of one. All four pass in the repaired full suite; existing revocation, stale-read and sign-out tests also pass.

Post-fix verification: `npm test` **89 passed / 0 failed / 9 skipped**; `npm run typecheck` passed; `npm run export:web -- --clear --output-dir /root/.hermes/cache/scratch/familybridge-review-recovery-export` passed (1,598 modules); unstaged and staged diff checks passed. This fix did not rerun the earlier browser or Deno gates. The independent reviewer separately reported **3 finance + 6 SOS database tests passed** and no other blocking diff issues; no database or historical migration files changed in this follow-up. No push, deployment, or production access occurred.

Database gate:

```sh
python supabase/tests/audit-backend/run.py node_modules/.bin/tsx
```

Replayed the SQL chain in a fresh, network-disabled PostgreSQL 17 container. Retained original SOS red/green gate (4 failures/2 passes → 6 passes). At the second-audit baseline, finance tests produced exactly 2 assertion failures/1 pass; after the new migration, **3 finance tests and all 6 SOS tests passed**. SOS concurrency tests observed actual database lock waits. Synthetic family fixtures were verified removed, then the disposable container was removed. Initial finance fixture mistakenly used unsupported `pay_to='provider'`; corrected it to schema-supported `vendor` and reran from an empty database—fixture failures were not counted as defect evidence.

This runner supplies minimal Storage prerequisites: it is SQL-chain replay, **not** full Supabase CLI migration-history/reset, Storage-service parity, or production advisors/grants verification.

## New release artifacts

- `supabase/migrations/20261011000302_second_audit_active_finance_votes.sql`: **new and unapplied**. CLI 2.118.0 created `20260929172924_second_audit_active_finance_votes.sql`; only that new file was renamed to sort after the existing future-prefixed `...00301` migration. Prefix is ordering, not deployment date. Historical migrations are untouched.
- `supabase/functions/delete-account/index.ts`: requires a separately reviewed Edge Function deployment.
- App changes require reviewed web/native delivery; no installed mobile binary changed.
- Tests/helper/browser runner and the backend runner/README changes are committed alongside this report.

## Remaining risks and gaps

- No real-account, production catalog, payment-provider, native notification, microphone/camera, iOS/Android build, TestFlight or physical-device test. Browser tests load demos; they do not prove all button workflows or rendered authenticated transitions.
- `unregisterPush` still cannot guarantee remote token removal after network failure or an auth-driven sign-out that has already lost authorization. No service-side token reassignment/revocation API was added. Push privacy/content and actual delivery remain release-review items.
- Account deletion remains multi-step and can partially commit before a later failure. Concurrent deletions/joins, per-member receipt retention, and storage folders beyond the existing 1,000-object listing need dedicated integration work. The new failure tests deliberately do not claim full deletion atomicity.
- Same-session refresh versus optimistic edits is not comprehensively reconciled. Latest-read ordering and membership revocation tests are narrower than merging all concurrent edits. Professional care action callbacks and purchase SDK identity transitions need broader integration/device coverage.
- Family creation/date save remains two operations. A failed date save is now visible, not automatically retried or made atomic.
- Dependency installation still reports **18 affected nodes (16 moderate, 2 high)**. No forced Expo upgrades or unverified overrides were made.
- Full backend authorization inventory, scheduled jobs, payment webhook replay/ordering and live environment configuration were not exhaustively attack-tested. Passing these gates is not a security certification or zero-bugs claim.

Parent review of this follow-up, migration-history reconciliation, release authorization and native verification remain outstanding.

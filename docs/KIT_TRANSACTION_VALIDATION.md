# Local kit terminal-transition validation — November 17, 2026

Original index tree: `5362da85387c0c32ab4876d1e0e4ae06dbbcf520` (not a commit). The new changes are in the working tree, above that index. No production connection, history repair, deployment or push.

## Reproduce from checkout root

```sh
python -B supabase/tests/audit-backend/kit_transactions.py --baseline-only
python -B supabase/tests/audit-backend/kit_transactions.py
node --experimental-strip-types --test supabase/tests/audit-backend/lab*.test.mjs
npm run typecheck
npm test
deno check --frozen --node-modules-dir=none supabase/functions/lab-results/index.ts
```

Docker must already have `public.ecr.aws/supabase/postgres:17.6.1.143`. The runner creates a uniquely named network-disabled container, replays repository migration SQL with stop-on-error, installs only minimal Storage prerequisites, uses synthetic rows and service-role claims, then removes the container and its volumes. This is SQL-chain testing, not a CLI migration-history reset. Node 22.22.3; changed Edge entry checked with Deno 2.9.6.

| Database schedule | Persisted outcome |
|---|---|
| Original separate writes: rejection deletes; final inserts and links; rejection clears link | Rejection update returned `rejected` without error (the old handler's success condition). Kit rejected, link null, one fresh result still present. |
| Atomic rejection first, final waits | Resulted; exactly one row with matching kit link, partner, code, family and member. |
| Atomic final first, rejection waits | Rejected; link null and no matching result. |

Both waits were observed in `pg_stat_activity` with the first session identified by `pg_blocking_pids`, before releasing its transaction. A synthetic failure on the kit write following deletion rolled back the deletion. SQL assertions also covered migration installation without a backfill, adoption of a legacy unlinked result, sparse corrections, retry notice decisions, rejection after departure, no new result after departure, cross-member refusal and service-only EXECUTE.

## Implementation and fresh inspection

`20261117194432_lab_terminal_transition.sql` locks the exact partner kit, checks membership and result ownership, then performs the result mutation and kit write in one transaction. The handler retains parsing and per-entry responses, and collects notices only after a successful RPC. Progress remains a conditional nonterminal update. No edits to the staged result adapter or historical migrations. A fresh schema run caught a search-path dependency in the existing insert trigger: the RPC needs `public` on its fixed path even though its own table references are qualified. Both insertion and legacy correction passed on a newly created database after that fix.

Final gates: app typecheck passed; npm tests 1,508 passed, 0 failed, 9 opt-in unrelated database tests skipped. Focused backend Node suite 11/11 passed; changed Edge entry passed frozen Deno check. Web and iOS JavaScript exports passed with synthetic public configuration; browser demo smoke on the exported web bundle: 30 routes, 0 failures. No signed build or device run. The whole Edge tree did not pass frozen checking: unrelated imports would expand the existing lockfile; it was not modified.

## Release boundaries

The database proof is for the updated writer. Install the migration before switching handlers and drain old writers before relying on the invariant. The handler harness uses synthetic transport; it is not a deployed PostgREST/Edge integration. Notifications are best effort after commit, not a transactional outbox: an interrupted response or process can lose a notice, and delivery order is not guaranteed. No historical rows were inspected or reconciled. These gates do not certify live configuration or rollout.

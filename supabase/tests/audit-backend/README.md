# Backend audits: SOS atomicity, consent, and finance vote eligibility

Local-only fixes based on `18bb3cac78097d280d56edd0ca82a15b744e5fe8`.

## Confirmed bugs

1. **Concurrent SOS starts consume multiple credits / duplicate included sessions.**
   The final `start_crisis_session` definition checked for an open link and an
   included session before locking any shared family state. Two transactions
   could both pass those checks. The later unique-link upsert serialized too
   late, after each caller had claimed a different credit. Lock the existing
   family row before the checks and recheck membership after waiting.
2. **Starting SOS revives expired/revoked data-sharing consent.**
   The insert supplied all-false scopes but the conflict-update branch retained
   the old scopes when making an old link active again. This re-enabled medication,
   chat, money, and test visibility without fresh consent. New SOS connections
   now reset scopes in both paths. Existing active connections retain their
   explicitly granted scopes and remain free to reopen.

The full migration history was checked for later function definitions and
privilege changes. Reviewer/test purchase exceptions and billing product rules
were not changed. This is a focused two-bug fix, not a claim of complete backend
security or payment lifecycle coverage.

## Executable verification

From the repository root, with dependencies already installed:

```sh
python supabase/tests/audit-backend/run.py node_modules/.bin/tsx
```

An absolute path to another checkout's installed `tsx` also works; package files
are not modified. The runner refuses to reuse any existing container with its
name, creates only `familybridge-audit-backend-db` with `--network none`, exposes
no ports, and removes its own container in `finally`. It reads no project secrets,
connects to no existing database, sends no emails, and cannot reach edge functions
or payment services.

The runner replays the historical app SQL files in order up to the first audit's
migration (later files, from the third audit on, are not replayed: these tests pin
the two audits' baselines by name; the current history is covered by
`supabase/tests/whole-app-audit/whole_app_audit.test.sql`), runs the tests against
baseline (exactly **4 failures, 2 passes**), applies the new migration, then reruns
(**6 passes, 0 failures**). Concurrency cases wait for an observed PostgreSQL lock
wait, not an arbitrary sleep. Coverage includes purchased and included allowances,
revoked and expired consent, effective professional medication-scope access,
preserving active practice connections, missing-principal rejection, and final
`anon`/`authenticated` EXECUTE privileges. Fixtures are synthetic and removed.

The second-audit extension then tests finance vote eligibility at baseline `6736e2f`
(**2 failures, 1 pass**), applies `20261011000302_second_audit_active_finance_votes.sql`,
and verifies **3 finance passes** plus **6 SOS passes**. Removed/accountless and
pending parents cannot contribute votes to a pending request; eligible active
parents still can. Historical decisions are unchanged. See
`docs/SECOND_BUG_AUDIT_2026-09-29.md` for release scope and remaining gaps.

Ordinary `npm test` skips the nine database tests unless
`FAMILYBRIDGE_AUDIT_DB=familybridge-audit-backend-db` is explicitly set; use the
runner for actual database verification.

### Verification limitations

- This is a PostgreSQL 17 SQL-chain replay, **not a Supabase CLI reset or migration
  history replay**. The image initializes Auth, but the standalone image does not
  initialize Storage-service tables. The runner supplies minimal Storage tables
  solely to satisfy unrelated historical DDL. No Storage API behavior is claimed.
- Existing image default privileges are not proof of production table grants.
  The changed RPC's final EXECUTE grants are tested explicitly.
- No project was linked, no live catalog was accessed, and no changes were
  deployed. Full local-stack reset/advisors and rollout checks remain release gates.

## Unapplied migration / future-prefix caveat

On **September 29, 2026**, the existing history already extended through
`20261011000300_medication_start.sql`. CLI 2.118.0 generated
`20260929163913_audit_crisis_atomicity_privacy.sql`, which would execute too early
and be overwritten by the October 9 definition. **Only the new, unapplied file**
was renamed to `20261011000301_audit_crisis_atomicity_privacy.sql`, one second
after the existing maximum. The runner verifies prefix uniqueness and that the
second audit's migration directly follows it (both are pinned by name). No historical file was edited. This prefix represents ordering, not a
claim that October 11 has arrived or that anything was applied on that date.

Before deployment, the authorized release owner must reconcile actual applied
history and rerun the complete local stack. Do not silently backdate this new
migration or use an include-all push to bypass an ordering discrepancy.

## Documentation checked

Supabase's changelog index was fetched September 29, 2026, including the Data API
explicit-grant change; current primary RLS documentation and PostgreSQL 17 row
locking documentation were consulted. The fix changes neither new-table exposure
nor extension versions and preserves the existing authenticated RPC boundary.

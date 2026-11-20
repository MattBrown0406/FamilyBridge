# Audit of November 20, 2026: what goes live, and in what order

Everything here is on the branch `feature/finder-location-vault-alerts`. Steps 1 and 2 are live (November 20); step 3 waits for the next build.

## 1. Database (one migration): APPLIED November 20

`supabase/migrations/20261120000000_audit_fixes.sql`

- "Cancel request" also withdraws a request to join a practice team.
- One family or one practice team per account, never both, whichever way in (join or start). On November 20 no live account was in both or in two families (one practice account, no families yet).
- Someone who uploaded a document file that was never saved can remove it. Nobody else can, and a member who has left the family can't.
- Merging a "no app" entry into a real account keeps the releases that named that entry reaching the person.

It was replayed on a local copy built from every migration, and the rule checks passed there. It is safe before or after the functions and the app: today's 6.3 build works the same with it.

## 2. Server functions (three): DEPLOYED November 20 (coach v21, live-coach v12, insights v15)

```bash
cd ~/repos/FamilyBridge-next && supabase functions deploy coach live-coach insights --project-ref iqyjgieixvctpcfhugvn
```

- `coach`: the medication note in front of anything about MAT; only the open family's practice guidance is used.
- `live-coach`: the summary at the end reads the whole conversation, not only the last few minutes; only the open family's guidance is used.
- `insights`: the helper who ran a read isn't sent its heads-up.

These work with the 6.3 build already in TestFlight. The 6.3 build sends no family id yet, so until the next build the Coach uses the guidance of every family the person is in, as it does now.

## 3. The next app build

The screen fixes ship with the next build (crisis cards on more screens, document opening on the web, the pending-practice Cancel button, double-tap guards, and the rest). See the commit for the full list.

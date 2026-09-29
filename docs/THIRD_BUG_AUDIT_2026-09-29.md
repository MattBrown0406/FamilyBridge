# Third bug audit — 2026-09-29

Scope: areas the first two audits didn't cover — conversation practice, Family Plus gating, practice billing
(Square + App Store), the AI edge functions, recent SQL (removals, merge guards), the newer app screens — plus
push-token privacy and account-deletion recovery from the second audit's open risks.

Backend changes are live: migration `20261012000000_third_audit.sql` applied, and `rehearse`, `delete-account`,
`admin`, `revenuecat-webhook`, `square-webhook`, `practice-billing`, `coach`, `live-coach`, `insights`,
`pro-assistant` and `crisis-close` redeployed. App changes need the next native build.

## Fixed

### Privacy and access
1. **A shared device kept getting the previous person's notifications.** A token still registered to someone who
   signed out offline couldn't be taken over (RLS on the upsert), so the next person's registration silently failed
   and the device kept receiving the first person's family alerts. Reproduced live. Now `claim_push_token` gives the
   device to whoever signed in last; `release_push_token` works without a session, using the token saved on the
   device; a failed release is retried on the next signed-out launch.
2. **Removing a member exposed their private medications.** Removal made them a no-account "placeholder", which
   every family member can act for — including reading, editing and deleting medications they had kept private.
   Removed members now get `left_at`; nobody can act for them.
3. **The person in recovery became an approver when the last parent/partner left.** They could then approve their
   own money requests, change the money rules and approve new members. Excluded from the fallback (server and app).
4. **Logging a money request "as" another parent removed their vote.** Mom logs "Dad asked", so Mom's yes alone
   approves it. The server rejects it; the app only offers valid people.
5. **Withdrawing AI consent didn't stop the daily Family Insights run.** The daily run now requires the person who
   turned it on to still be in the family and still consent, and switches it off otherwise.
6. **Coach / Live Coaching / pro assistant used expired or unrelated professional guidance.** Guidance is limited to
   the person's own families and to links that haven't expired.

### Account deletion
7. **Staff who had written to a family couldn't be removed or delete their account.** Removing the sender broke the
   care-message "exactly one sender" rule, so the whole removal failed (owner can't remove a departed employee, who
   keeps access; App Store 5.1.1(v) deletion fails). Rule relaxed; their messages stay in the record.
8. **Two last members deleting at once left the family behind with nobody in it.** Leaving/deleting the family is now
   decided under a lock (`delete_account_membership`). Verified live with two concurrent deletions.
9. **Receipt folders over 1,000 files were only partly deleted.** Deletion pages until the folder is empty.
10. **Admin "delete account" failed for anyone with a family or practice.** It now uses the same routine as the app.

### Conversation practice
11. **Ordinary practice lines ended the practice.** "I'm scared you'll overdose again" matched the local crisis check,
    hid the composer for good (a dead end on the first turn) and still voiced the reply. The local check now shows the
    help card and lets practice continue; only the AI's safety pause ends it (with a "Practice again" button).
12. **A failed reply used up a turn and put the screen out of step.** The turn is given back on failure, empty replies
    are never saved, a retry waits for a reply still in progress, and the screen reloads what was saved and restores
    the typed line.
13. **Audio played into the microphone and outlived the screen.** Starting dictation cancels a reply still loading;
    leaving the screen (or opening crisis help) stops the voice; stops during loading are honoured; cached clips are
    deleted.
14. **The 10-a-day limit could be reset by deleting sessions over the API.** The delete policy is gone.
15. **A truncated or refused debrief failed and was charged again on every retry.** Stop reasons are checked, output
    limits raised, scores clamped.
16. **Raw codes and English on the practice screen; English demo lines in Spanish.** All messages translated; the
    network-error path no longer shows "ctx.json is not a function".

### Billing
17. **A paying (or sponsored) family could be shown as free** when the plan lookup failed on a refresh; the error now
    keeps the last good state.
18. **Square plans lapsed for an evening at every renewal** (and sponsored families lost Plus). The plan now runs
    through the charge day plus one retry day, and is never shortened.
19. **An iPhone purchase was ignored after a Square plan lapsed** (e.g. failed renewal). The App Store now takes over
    once Square's paid time has run out, and the Square subscription is stopped.
20. **App Store Solo → Practice upgrades didn't apply until the next renewal** (`new_product_id` ignored).
21. **App Store refunds kept access** for the rest of the period (practice and family).
22. **One parent's subscription ending removed Family Plus while the other parent was still paying.** Subscriptions
    are tracked per subscriber (`plus_subscribers`); the family keeps the longest.
23. **A failed cancel of the previous Square subscription was lost** (the card could keep being charged untracked).
    It's recorded for an admin, and payments for untracked subscriptions are flagged.
24. **A paid checkout whose payment wasn't visible yet was dropped by the webhook**; it now asks Square to retry and
    uses the payment id from the event.
25. **Changing plan threw away prepaid time.** Unused time carries over at the new plan's rate.
26. **Deleting an account failed after renewal was already stopped** ("canceling" is now treated as done).
27. **Month math**: Jan 31 + 1 month is the end of February (Square and admin grants); admin dates show the local day.
28. **Server English on the billing screens** is replaced by translated messages. `config.toml` now pins
    `verify_jwt = false` for every function (a bulk deploy would otherwise 401 Square and RevenueCat).

### AI functions
29. **Malformed or unconfigured requests used up the daily AI allowance** (coach, live coach, pro assistant); checks
    now run first. **Live Coaching ran unmetered if the usage check errored**; it now fails closed.
30. **Live Coaching retried failed cues on every word**, burning the daily limit during an outage; it now waits
    between attempts. **"Try sample" made real AI calls** for signed-in users; the sample never calls the server.
31. **Crisis reports gave up on the summary after one error** (and said "No messages were exchanged" when the key was
    missing); the summary is retried for two hours first.

### App
32. **A removed staff member was stranded** on "Loading your caseload…" with no way to sign out. The app re-routes the
    account; the Practice tab always offers sign-out.
33. **A stale red error banner persisted** after a successful retry that landed on a pro/no-family screen.
34. **Saving money rules could undo another parent's change**; only the fields changed are saved.
35. **Backfilled medication start days were a day early in US time zones**, lowering adherence and raising false
    "meds slipping" signals.
36. **"Start from today" reset the family's recovery date in one tap**; it now asks first.
37. **The pro guidance box went stale** after a teammate's edit and could overwrite it.
38. Smaller: delete confirmations can be cancelled, switches have VoiceOver labels, the web invite copy confirms on
    the page, remaining hardcoded English (back button, sign-out and reminder messages) translated.
39. **SOS fallback price** now matches App Store Connect ($399).

## Verification
- `npm run typecheck`; `npm test`: 91 pass, 0 fail, 9 skipped (database runner). New `tests/third-audit.test.ts`;
  push and deletion tests updated for the new RPCs.
- `deno check` on every changed function; `expo export -p web` builds.
- Live, with temporary example.com accounts (deleted afterwards): 12/12 — device takeover and signed-out release,
  money-request rule, removed member's private medication hidden and read-only, staff with care messages removable
  (messages kept), concurrent last-member deletion removes the family. Every redeployed function smoke-tested.

## Not fixed / needs attention
- **Square past-due recovery**: there's no "update card" or "pay the open invoice" path; buying again leaves the old
  invoice open. Verify in the Square sandbox whether cancelling a PENDING subscription and saving a card from an
  Apple/Google Pay payment work.
- AI calls that fail upstream (Anthropic 5xx) still count toward the daily allowance (no refund).
- Removed people can rejoin with the same invite code (still needs approval); `notify` events can be replayed.
- Merge guards don't cover `boundaries.log` / `goals.steps` (concurrent entries can overwrite each other).
- People removed before this migration have no `left_at` and are still treated as placeholders.
- Dependency advisories (image-size, postcss) are build-time only; fix with the next Expo SDK upgrade.
- Not verified on a physical device: push takeover, practice audio after dictation.

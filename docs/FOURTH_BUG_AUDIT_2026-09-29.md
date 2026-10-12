# Fourth bug audit — 2026-09-29

Scope: findings from a code review of the third audit's changes and the areas around them — family approval, SOS
purchases, professional sharing, error handling, App Store billing rules, database access, Plus after restores,
AI consent for crisis reports, notifications, app freshness, and accessibility.

Nothing here is deployed yet. The backend needs migration `20261012000100_fourth_audit.sql` (`supabase db push
--linked`, then check `migration list`) and redeploys of `revenuecat-webhook`, `crisis-close`, `notify`, `insights`
and `pro-assistant`. App changes need the next native build. **Read "Deploy order" below first** — two of the
database fixes change what older app builds can read.

## Fixed

### Families and approvals
1. **A family started by the person in recovery could never admit anyone.** The third audit kept the person in
   recovery out of the "no parent/partner account" fallback, and approving a join request needs an approver — so
   when they created the family, nobody could ever get in. They now approve while they're the family's only
   account; once another adult with an account joins, that person (or a parent/partner) takes over. Server and app
   agree (`is_family_approver`, `canManageFamily`); the demo counts everyone.
2. **Retrying "Create our family" / "Create practice" made a second one** (e.g. after a dropped response). The
   server now refuses a second family membership or practice per account, and the app opens the existing one
   instead of showing an error.
3. **Join and handoff requests were pushed to people who can't approve them** (no-account names, the person in
   recovery). They now go to the people who can approve: parents/partners with an account; with none, the other
   account holders; the person in recovery only while they're the only account (matches fix 1).

### SOS and purchases
4. **A second $399 charge was one tap away.** If the purchased session's credit took more than ~30 seconds to reach
   the server, the screen went back to "Buy another session". After a purchase it now keeps checking, and in the
   meantime offers "Start my 24-hour session" instead of Buy.
5. **The buy button showed a hardcoded "$399"** before (or instead of) the App Store's price, and was offered to
   free families even when the session is a Plus-only benefit. It now appears only once the store's own price has
   loaded, and not at all when the admin setting requires Plus.
6. **"Sent — they were notified" appeared before the urgent message was saved.** It now waits for the server; if
   the send fails, the message stays in the box with an error.
7. **The 24-hour countdown froze, and an ended session threw away what you were typing.** It now updates every
   minute; when the session ends the conversation stays on screen, read-only, with your text kept.
8. **Two quick taps on the sharing switches could undo each other** (the second request carried a stale copy).
   Changes now show immediately and are saved one at a time.

### Professionals and sharing
9. **A failed read of the family's professionals looked like "no professionals"** (and hid their messages).
   The last good copy is kept; any failed part of the read counts as a failure, not an empty list.
10. **Professionals could read the whole family record whatever the family shared** — invite code, money rules,
    relapse plan. They now get the basics, the relapse plan only with "Plan" shared and the money rules only with
    "Money" shared, never the invite code. The pro AI assistant follows the same rule.
11. **Anyone who could see a practice could read its staff code** — connected families, even someone waiting for
    approval — and join its team with it. Only the owner can read it now.
12. **A practice could read the family's earlier care history during a 24-hour SOS session** with it. Inherited
    history is for ongoing, unexpired connections only.
13. **Someone waiting for approval could read the whole family record.** They now get only the family's name, for
    the waiting screen.
14. **The white label of the demo practice showed to people with no family yet** (waiting for approval or on
    onboarding). Only real (or demo) families get a practice's branding.

### Records only their owner should change
15. **Anyone in the family could rewrite or delete someone else's check-in, reword someone's boundary, or delete
    their meetings and wins.** Check-ins are yours (or logged for a family member without an account). A boundary's
    wording and category belong to whoever proposed it, and new wording asks everyone to agree again. Deleting a
    boundary, meeting or win is up to that person or a parent/partner. Logging meetings for a child without an
    account still works; appointments, goals, the agenda and care contacts are unchanged.
16. **The check-in note said "private to family"**, but professionals the family shares check-ins with read it too.
    The label now says so.

### Family Plus
17. **Restoring purchases on a different account didn't move Plus.** RevenueCat's transfer event is now handled:
    the subscription moves to the new account and both accounts' families are updated.
18. **Someone who subscribed and then joined another family didn't bring Plus with them** until the next App Store
    renewal. A family has Plus while any active member's own subscription runs.
19. **After buying, the app said "Welcome to Plus" even when the family didn't show Plus yet.** It reloads the
    family and says "Purchase received — it can take a minute to show up" until it does.

### App Store guidelines 3.1.1 / 3.1.2 (iPhone)
20. **The practice plan card showed hardcoded prices, including for plans sold only on the web**, and told iPhone
    owners to email us to buy bigger plans. It shows the plan's end date instead, and says larger plans are
    arranged by the practice owner outside the app — no prices, links or email.
21. **Family Plus packages showed a price with no billing period**, and the "sponsorship ending" note hardcoded
    "$19.99/month". Each price now shows its period (from the store package), and the note uses the store's price
    or none.
22. **Practice App Store plans were offered before we knew the practice's current plan** (risking a double
    subscription alongside Square), and load errors showed server text. They appear only once billing status has
    loaded; a failure says so in the person's language, with Try again.

### Errors people could see
23. **Deleting your account could get stuck on "One moment…"** when offline (the network error has no response to
    read), and the same mistake showed "ctx.json is not a function" or English server text in Family Insights,
    letter feedback, lab and aftercare scanning, the pro assistant and the admin portal. Network and server
    failures are now told apart, busy states always clear, and messages are translated.
24. **Raw database text reached people** from creating/joining a family or practice, approving members,
    connecting professionals, handoffs, family settings and the sync banner. Known messages are translated
    (wrong code, parents/partners only, at capacity, respect filter…); anything else gets a plain "Something went
    wrong".
25. **A wrong staff code showed the family "invite code" message** (the code was translated before the check that
    picks the right message). Each code now gets its own message.
26. **"Email not confirmed" said "check the email address"**, and a password rejected as leaked or too simple
    said "at least 8 characters". Each now says what actually happened.
27. **Some admin portal errors were hardcoded English** ("You can't disable your own account").

### Accuracy
28. **Removed members and no-account names counted against "On the same page"**, the Plan tab's "Needs a
    conversation" list and meeting-goal progress — they can never answer. They no longer count (the demo counts
    everyone). Removed members are no longer offered in member pickers.
29. **The family's medication score differed from phone to phone** (each person's own private medications were
    included). The family score counts shared medications; your own section still includes your private ones.
30. **"Days since last check-in" was a day short after a daylight-saving change**, so the "no check-in" signal
    came a day late.
31. **A date read from a scanned lab report was trusted as-is** (Feb 30, or a date in the future). It must be a
    real calendar day, not in the future; otherwise the day stays as picked.
32. **Importing an aftercare plan tried to add medications for the person in recovery**, which the server rejects
    (only they can add their own). Medications are imported only for yourself or a member without an account;
    otherwise the plan lists them and says who can add them. "Added N items" counts what was actually added.
33. **A past family meeting was labeled "Next meeting"** on the Plan tab and the Family Meeting screen. It now says
    "Last meeting" and prompts to schedule the next one.

### Other
34. **The app went stale after being in the background** or after the live connection dropped and came back. It
    reloads on returning to the foreground and after a reconnect (family and Professional Hub), once, debounced.
35. **A pause request skipped the respect filter** in the app (the server then rejected it and the sheet had
    closed). It's checked first; if blocked, the sheet stays open with the reason.
36. **The daily Family Insights run was always in English.** It uses the language of whoever turned Insights on.
37. **Crisis session transcripts went to the AI for a summary without everyone's AI consent.** The summary is only
    made if every family member who wrote in the conversation turned on AI features; otherwise the report goes out
    with the transcript and "Summary not created — not everyone in this conversation has turned on AI features."
38. **Signed-out visitors could read app settings, including the crisis report email address.** Only signed-in
    people can read, and only the "SOS needs Plus" setting.
39. Internal plan/capacity helpers (`family_sponsor`, `org_plan_active`, `org_family_limit`, `org_family_count`,
    `assert_org_capacity`, `family_is_premium`) can no longer be called by app users; nothing in the app or RLS
    calls them directly.
40. VoiceOver: choice chips and member pickers are announced as options with their selected state; the check-in
    scales, moods and self-care items, goal steps and agenda items as radio buttons/checkboxes with labels; the
    switches in letters, Family Insights and drug tests have labels.

## Deploy order
- **Migration before the new app, and expect older builds' Professional Hub to stop loading after it.** Older
  builds read the practice with `select *` (now refused because the staff code is owner-only) and read families
  directly (now through `pro_family`). Families on older builds are unaffected, except the waiting-for-approval
  screen shows "your family" instead of the name. If practices are active on older builds, hold back sections 5–6
  of the migration (families `pro_read`, organizations column grants) until the new build is out.
- `pro-assistant` needs the migration (`pro_family`) before it's redeployed. The other four functions don't depend
  on it.

## Verification
- `npm run typecheck`; `npm test`: 110 tests, 101 pass, 0 fail, 9 skipped (database runner). New
  `tests/fourth-audit.test.ts` (approvals incl. the recovery creator, alignment/meeting-goal exclusions, shared-only
  medication score, scanned date check, aftercare count, sign-in and server error mapping, DST gap);
  `tests/third-audit.test.ts` extended; the store harnesses gained doubles for the new imports.
- `deno check` on the five changed functions; `expo export -p web` builds.
- Database: every migration replayed into a throwaway local PostgreSQL 16 with minimal Supabase stand-ins (roles,
  `auth.uid()`, storage/cron/net/vault stubs — not the Supabase image). The new migration applies and re-applies
  cleanly, and a scripted run as real `authenticated`/`anon` roles passed: recovery creator approves then hands
  over; second family/practice refused; pending joiner sees only the name; professional can't read `families`,
  `pro_family` follows scopes and omits the invite code; `select *` on organizations refused, explicit columns and
  the owner's branding update still work, staff code only for the owner; history needs an ongoing link;
  check-in/boundary/win/meeting ownership rules and agreement reset; `family_is_premium` not callable while
  `family_plan_status`/`crisis_line_status` still work; Plus via a member's own subscription; `app_config`
  limited. The same script fails on the third-audit baseline (recovery creator can't approve).
- Not verified on a device or against the live project: purchases, RevenueCat transfer events, realtime
  reconnects, push recipients.

## Not fixed / needs attention
- **Held back until the next build is in the App Store:** dropping professionals' direct read of the `families` row
  and locking `organizations.staff_code` to the owner (items 5–6 of the migration). Builds 6.0 (1)–(3) — including the
  one in App Review — still read both directly, so applying them now would break their Professional Hub. The new app
  already uses `pro_family()` and `org_staff_code()`. The SQL is ready in `supabase/pending/lock_pro_family_and_staff_code.sql`.
- **Lab kits can be claimed by whoever registers the code first.** Anyone who sees a kit code can register it to
  their family. Needs a lab-issued PIN (or similar) when a lab partner goes live.
- **The relapse plan is still saved as one whole document** — two people editing at once, the last save wins.
- The "purchase on its way" memory lives in the running app: if the app is closed during the wait, "Buy" can show
  again until the credit arrives (the server never grants one purchase twice, but a second purchase is possible).
- App Store transfers move Family Plus only; a practice-plan subscription restored on another account isn't moved.
- A family that has Plus only through a member's own subscription (not yet in `family_subscriptions`) uses the
  calendar month as its SOS cycle until the next App Store event.
- New columns on `organizations` must be added to the column grant in the fourth-audit migration, or app reads
  that name them will fail.
- An SOS session that ended stays visible (read-only) on the practice screen instead of "not connected".
- Choices made where the review's wording was ambiguous:
  - The wrong-staff-code bug was in `app/onboarding.tsx` (lines 54/117), not `useCare`; fixed there.
  - Approval pushes fall back to the person in recovery when they're the family's only account (so fix 1's
    requests reach someone who can act).
  - Proposing a boundary also requires being (or acting for) its owner — the app always proposes as yourself.
  - The urgent-message failure uses a new, specific line; the existing SOS error is about starting a session.
  - Aftercare keeps "Whose plan is this?" for the whole plan; only medications follow the "can manage" rule.

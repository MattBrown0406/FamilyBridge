# FamilyBridge 7.0 — "Simpler, smarter, proven"

Approved by Matt on 2026-11-30. 6.3.2 ships first (from `main`); 7.0 is built on the integration branch
`release/7.0` and only goes to `main` when Matt says so.

## What changes for families

### Six jobs instead of forty screens
| Job | What it holds | Where |
|---|---|---|
| **Today** | ONE next step (not a dashboard) + "Tell me what happened" (the Coach as the front door) | tab `index` |
| **Our plan** | pact, boundaries, treatment plan, trust ladder, relapse plan, aftercare, goals — one living document whose sections change with the stage | tab `plan` |
| **Talk** | plan a talk, practice (rehearse), Live Coaching, debrief, Check my reply, outreach rewrite, letters — all in one place | tab `talk` (new) |
| **What's going on** | Insights, radar, what changed lately, family patterns, outcomes | screen `/whats-going-on`, reached from Today and Life |
| **Daily life** | check-ins, wins, meetings, medications, appointments, documents (what fits the stage first; the rest one tap away) + **Money** as its own section | tab `life` (new; replaces `tools`) |
| **Help now** | crisis, naloxone, right now | tab `help` (unchanged) |

Tabs (6, same count as today): Today · Plan · Talk · Life · Chat · Help. The Coach tab becomes the front door on Today;
`/coach` stays a route (hidden tab, `href: null`) so links and notifications still work. Every existing `/tools/*` route
keeps working (deep links, notifications, the website demo). Easy view keeps its three tabs (Home, Family, Help).
Not hidden (Matt): lab kits, location check-ins, documents, directory stay reachable.

### Changes
1. **Useful for one person first** — first screen asks "What's happening?"; the person gets words and a plan alone;
   inviting family comes after, not before.
2. **One next step on Today** — the single most useful thing for this family right now, then "Tell me what happened".
3. **Coach as the front door** — "Tell me what happened" → the Coach answers and routes to the right tool.
4. **Playbook in the AI** — `docs/7.0/coaching-playbook.md` (Matt's answered principles) becomes a shared server prompt
   module used by every AI function. Generic voice: no name, company or story.
5. **Reasons for the person in recovery to join** — their own progress, trust earned back (trust ladder), fair money
   (clear rules, receipts status, what unlocks next).
7. **Privacy-safe usage analytics** — event names + app version + day only; no content, no names, no user ids in the
   event rows; Matt-only report.
8. **Outcomes proof** — alignment trend, lines held, treatment started: families see their own; practices see their
   families' (only what families share).
9. **AI crisis detector** — a model classifier replaces the regex as the primary check; the regex stays as the offline
   fallback and never removes a crisis screen that the regex would show.

## Behind the scenes
- **Data layer**: replace the 1,459-line `FamilyStore` + sync monolith with per-feature data loading on a proven
  offline cache (TanStack Query v5 + persisted cache + paused-mutation queue). Done LAST (phase 2), after the screens
  settle, feature by feature, behind the same hooks so screens change little.
- **Permissions in one place**: one table of who can read/write what (role × feature), with automatic SQL tests that
  check every RLS policy and SECURITY DEFINER function against it.
- **CI**: GitHub Actions on every PR — `npm test`, `typecheck`, `typecheck:edge`, `expo-doctor`, SQL access tests
  against a throwaway local Supabase.
- **Feature switches**: per family / per stage / global, read at launch, changed without a build.

## Tracks (each a branch off `release/7.0`, PR back into it)
| Track | Branch | Owns |
|---|---|---|
| A Foundation | `7.0/foundation` | `.github/`, `supabase/tests/permissions/`, `docs/7.0/PERMISSIONS.md` |
| B Switches + numbers | `7.0/switches-numbers` | feature switches, usage analytics, outcomes (lib + components + migrations) |
| C AI | `7.0/ai` | `supabase/functions/**` prompts, `_shared/playbook.ts`, crisis detector, Insights (no readiness rating / messenger ranking, backward compatible) |
| D1 Navigation | `7.0/navigation` | `app/(tabs)/_layout.tsx`, `plan.tsx`, `tools.tsx`→`life.tsx`, new `talk.tsx`, `/whats-going-on`, easyView tab rules |
| D2 First run + Today | `7.0/today` | `app/onboarding.tsx`, `app/(tabs)/index.tsx`, `app/(tabs)/coach.tsx`, recovery-person views |
| E Data layer | `7.0/data` | phase 2, after A–D merge |

## Rules for every track
- Never touch production: migrations are files only (Matt applies), functions are never deployed, no `config push`.
- Zero hardcoded strings: every new string in `src/locales/en` AND `src/locales/es` (tú register, feminine forms
  where gendered). Prefer new namespace files per track to avoid merge conflicts.
- No in-app mention of a loved one dying (crisis/overdose safety stays). Never say a doctor reviews anything.
- `npm test` must end with `# fail 0`; `npm run typecheck` clean; `typecheck:edge` clean when functions change.
- Old app builds (6.2–6.3.x) keep working against the new backend: additive schema, backward-compatible responses.

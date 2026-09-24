# FamilyBridge (v2 — rebuilt from scratch)

Accountability, alignment and support for families affected by addiction.
Expo SDK 54 + TypeScript + expo-router. Runs on iOS and web.

> This is a new codebase. The previous FamilyBridge (Vite/Capacitor) lives at
> `~/repos/FamilyBridgeApp` and is untouched.

## Run it

```bash
npm install
npx expo start --web        # or: npx expo start  (then i for iOS simulator)
npm test                    # chat-moderation tests
npm run typecheck
```

v1 is **local-first**: data lives on the device (AsyncStorage) and opens with a demo
family (the Carters) so every tool has something in it. Tap your avatar (top right)
to switch between family members and see each person's view. "Reset demo data" is
on the Family Members screen.

## What's in it

| Tab / tool | What it does |
|---|---|
| **Today** | Days in recovery + milestone, Family Unity Score, personal to-do list (votes, check-ins, doses, refills, boundary answers) |
| **Money & Requests** | Requests → parent votes (N approvals) → receipt confirmation; monthly limit; no-cash rule flags |
| **Meeting Tracker** | Everyone logs meetings (AA/NA/SMART/Al-Anon/Nar-Anon/CRAFT) with verification level; weekly goals per person |
| **Appointments** | Therapy, psychiatry, IOP, drug tests; post-appointment check-in (went / missed / rescheduled) |
| **Medications** | Tap-to-take doses, 7-day adherence grid, refill alerts, owner-controlled sharing |
| **Family Chat** | Respect filter blocks insults, profanity, threats, stigma labels; nudges shouting and "you always/never"; one-tap **Pause** |
| **Family Agreement** | "If ___ then I will ___" boundaries, per-person agree / let's-discuss, follow-through log, alignment % |
| **AI Coach** | Addiction, alcohol, mental health, treatment, insurance, communication, boundaries; crisis detection; "help me reword" from chat |
| **Extras** | Shared Goals, Relapse Response Plan, Family Meeting agenda, Daily Check-in (mood/stress/cravings/self-care), Wins Wall, Care Team, Crisis & Safety (911/988/Narcan steps) |

## Connecting the backend (Phase 2)

1. Create a Supabase project; copy `.env.example` → `.env` and fill in URL + anon key.
2. `supabase secrets set ANTHROPIC_API_KEY=...` then `supabase functions deploy coach`.
   The coach works as soon as this is done (the app hides the "not connected" notice).
3. Apply `supabase/migrations/` with `supabase db push --linked` — family-scoped RLS on every table.
4. Remaining build: auth + invite codes (`create_family` / `join_family` RPCs exist), swap the
   local store for Supabase queries + realtime chat, server-side moderation on chat insert,
   push notifications, receipt photo upload, RevenueCat.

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

First launch shows **Create account / Sign in / Explore with a demo family**.
- **Real accounts** sync live through Supabase. One person creates the family and shares the
  8-character invite code (Tools → Family Members); everyone else signs up and taps "Join my family".
- **Demo mode** is local-only with the Carter family; tap your avatar to view as any member.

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

## Backend (Supabase project `familybridge`, ref `iqyjgieixvctpcfhugvn`, us-west-2)

- `.env` holds the public URL + publishable key; `.env.local` holds the DB password. Both gitignored.
- Migrations: `supabase db push --linked -p <db password>` then verify with `supabase migration list --linked`.
- Rules the **database** enforces (not just the app):
  - Each family only sees its own rows (RLS on every table).
  - Money: new requests start pending; you can only cast your own vote; the requester can't vote;
    status is computed server-side; amount/purpose can't change after creation.
  - Chat: respect filter re-checked on insert; can't post as someone else; history can't be edited or deleted.
  - Medications: only the owner manages them and logs doses; unshared meds are invisible to family.
  - Roles are fixed once someone joins (so nobody can promote themselves to an approver).
  - AI Coach: signed-in users only, 60 questions/person/day.
- AI Coach needs one secret, set once: `supabase secrets set ANTHROPIC_API_KEY=... --project-ref iqyjgieixvctpcfhugvn`
- Auth: email confirmation is **off** (instant sign-up) because the built-in Supabase mailer is rate-limited.
  Before public launch, add custom SMTP and turn confirmations back on in `supabase/config.toml`.

## Still to build

Push notifications (money votes, missed appointments, pause requests), receipt photo upload,
member approval when someone joins with the code, RevenueCat subscriptions, Spanish i18n, EAS/TestFlight build.

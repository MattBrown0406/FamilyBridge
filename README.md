# FamilyBridge (v2 — rebuilt from scratch)

Accountability, alignment and support for families affected by addiction.
Expo SDK 58 + TypeScript + expo-router. Runs on iOS (16.4 and later) and web.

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
| **Find a Meeting** | Searches the lists fellowships publish openly (NA everywhere, AA where the local office shares its list, AA online, Recovery Dharma, Crystal Meth Anonymous, Refuge Recovery); a link to the fellowship's own finder for the rest (Al-Anon, Nar-Anon, PAL, SMART and more) |
| **Location Check-ins** | "I'm here" and meeting check-in/check-out, read once on a tap; helpers can ask someone who turned asking on, who answers once or says not now. Never tracked in the background |
| **Documents** | A private vault (PDFs and photos) with per-document audience, and releases of information signed and revoked in the app |
| **What changed lately** | The last two weeks next to the four before (meetings, check-ins, doses, appointments, boundaries, money): plain arithmetic, shown to helpers in Family Insights, with an optional daily alert |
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

## Also built in

- **Member approval:** joining with the invite code puts you in "waiting for approval"; a parent/partner
  approves or declines (Family Members screen + Today to-do). Pending people see no family data.
- **Receipt photos:** on approved money requests (camera or library) → private `receipts` bucket, family-only.
- **Push notifications** (`functions/notify`, per-device language): join requests, money requests + decisions,
  pause requests, missed appointments, wins, new boundaries. **On-device reminders** for your own med times and
  1 hour before your appointments.
- **FamilyBridge Plus** (RevenueCat): one subscriber covers the family. AI Coach 60/day with Plus. Free families get a small taste (`free_ai_limits` in `app_config`, default 3 Coach questions and 3 text rewrites per person per day, 1 Family Insights read per family per month), then the upgrade card.
- **English + Spanish** (i18next, `src/locales/{en,es}`), follows the phone's language; switch in Family Members.
  Spanish is a draft for review (tú register, "coach", "registro diario").

## Professional layer (treatment centers, interventionists, therapists, coaches, sober living)

- **Practices** sign up ("Set up my practice"), get a **family connect code** and a **staff code**. Staff who join
  wait for the owner's approval.
- **Families connect** in Tools → Our Professionals: a parent/partner enters the code and chooses what to share
  (money, meetings, appointments, shared meds, plan, check-ins; family chat off by default). Change or disconnect anytime.
  Enforced in the database (`pro_can_view(family, scope)` on every table) — 27 consent tests pass.
- **Professional Hub:** Caseload (red/yellow/green from `src/lib/signals.ts`), family file (overview, plan, tasks,
  messages, private notes, sessions), inbox (waiting-on-you first), AI assistant (`functions/pro-assistant`, reads
  only consented data via the professional's own login), practice (codes, staff approvals, per-staff accountability).
- **Coach with the AI:** a professional's guidance for each family is fed to that family's AI Coach; the family sees it.
- **Accountability both ways:** tasks only families can check off (server records who), reply-time medians visible to
  both sides, an access log families can read, session recaps shared with the family, private notes never shared.

## SOS: human help from inside the app

- **Families with a professional:** SOS → "Message <lead> now" sends an *urgent* message (urgent push to the whole
  practice; the family jumps to red at the top of the caseload until someone replies).
- **Families without one:** SOS → "Talk to a certified interventionist" starts a **24-hour messaging session** with
  FamilyBridge's crisis line (the founder). Messages only by default; access ends automatically after 24 hours.
- Setup: create your crisis practice in the app, then mark it as the crisis line:
  `update organizations set is_crisis_line = true where name = 'FamilyBridge Crisis Support';`
- Make it a Plus benefit once subscriptions are live:
  `update app_config set value = 'true' where key = 'crisis_requires_plus';`

## SOS session allowance and extra-session purchase

- One **included** 24-hour SOS session per family per billing cycle (subscription period if Plus; otherwise the
  calendar month). Enforced in `start_crisis_session`; history in `crisis_sessions`.
- Extra sessions are a **consumable in-app purchase** (`com.familybridgeapp.app.crisis_moderation_daily`, $350).
  RevenueCat → `revenuecat-webhook` inserts one `crisis_credits` row per store transaction (replay-safe);
  a refund removes an unused credit. Admins can give a free session (Admin → family → SOS sessions).
- To go live: App Store Connect → the app → In-App Purchases → **Consumable**, product ID above, price $349.99/$350;
  RevenueCat → add the product, create an offering with identifier **`crisis_moderation`** containing one package for it.

## Server-side alerts and crisis session reports

- New care messages, tasks and crisis sessions are announced by **database triggers** (`alert_from_db` → pg_net →
  `notify`), so alerts fire even if the sender's phone drops. Urgent SOS messages and new crisis sessions also
  **email** the practice's staff (Resend).
- Every 10 minutes (`pg_cron` job `crisis-close`) ended crisis sessions get a **report**: full transcript + a Claude
  Sonnet 5 summary, stored in `crisis_session_reports` and emailed to `app_config.crisis_report_email`
  (default matt@freedominterventions.com). Unsent emails are retried.
- Secrets: `RESEND_API_KEY` (and optional `EMAIL_FROM`) as function secrets; `INTERNAL_HOOK_SECRET` is in function
  secrets, Vault (`fb_internal_secret`, `fb_project_url`) and `.env.local`.

## Live Coaching and screenshot coaching

- **Live Coaching** (`app/tools/live-coach.tsx`, `functions/live-coach`): on-device speech-to-text
  (`expo-speech-recognition` 58.0.1, whose version follows the Expo SDK) during an in-person talk or a call on speaker on another phone.
  Every ~18 new words (max every 15s) the latest ~3,500 characters go to Claude Sonnet 5 (low effort, ~2–3s) for a
  state (calm/tense/escalating/crisis) + a glanceable cue; "Help me say something" and an end-of-conversation debrief.
  Follows the family's professional guidance. No audio or transcript is stored. 150 cues/person/day.
- **Screenshot coaching**: attach up to 3 screenshots of texts/emails in the AI Coach; Claude reads them and suggests
  replies. Images are not stored.
- iPhone can't let any app use the microphone during an active call on the same phone — the UI says so.

## Family Insights (FIIS)

The `insights` function reads the family's last 30 days — family chat, conversation notes (logged by helpers or saved from Live Coaching), check-ins, boundaries held/not held, goals, money requests, appointments, drug tests and meetings — and returns structured coaching (Claude Sonnet 5, JSON schema output):
- **Readiness window** (closed / opening / open) with quoted evidence, the move and the timing; stage of change.
- **Messengers**: who the loved one is most likely to listen to right now, ranked with evidence.
- **Coaching per helper**: what's working, "you said → try instead" rewrites, and a next line to say.
- **Drift** from agreed boundaries/goals, family patterns, next 72 hours; a safety line (911/988) when needed.

Runs on demand (helpers only — never the person in recovery, who also can't read insights or notes) and daily at 22:00 UTC via pg_cron for families with new activity, pushing "a window may be opening" to helpers when it changes. Shown on Today, in Tools → Family Insights, in the AI Coach's context, and to professionals only when the family shares Family chat. The family chat banner tells everyone the coach reads the chat.

## Drug tests, aftercare import, intervention letters, lab partners

- **Drug Tests** (`drug_tests`, sharing scope `tests`): home/lab/program results; only whoever logged a result can change it; professionals can log program screens. Scan a lab report (photo/PDF) → `doc-ai` reads it → family confirms. Positive/missed/dilute tests raise Caseload signals.
- **Aftercare Plan**: photo/PDF/pasted discharge plan → `doc-ai` extracts appointments, meds, goals, meeting goal, warning signs, contacts, safety cautions → family checks what to add. The document isn't stored.
- **Intervention Letters** (`intervention_letters`): private drafts with AI feedback (tone, strengths, line-by-line rewrites, missing parts); share with family helpers and/or the professional. The person in recovery can never read them.
- **Lab partners**: families register kit codes; the lab POSTs results to `lab-results` and they appear lab-verified and locked. See [docs/LAB_INTEGRATION.md](docs/LAB_INTEGRATION.md).

## White label (practice branding)

Practice owners set a display name, logo (public `branding` bucket, `<org id>/…`) and brand color in **Practice → White label**, with a live preview; light colors are darkened automatically so white text stays readable (WCAG AA). Families connected to the practice see its logo and name in the header ("with FamilyBridge") and its color throughout the app. White label is included for every practice on every plan — it shows as soon as the practice sets a logo or color. If a family has several white-label practices, the one connected longest wins; 24-hour SOS sessions never brand the app. Billing for the plan is handled outside the app (B2B invoice/Stripe) for now.

## Pricing, practice plans and care handoffs

- **Families**: Family Plus $19.99/mo or $179/yr (RevenueCat entitlement `fiis_support`; one subscription covers the whole family).
- **Practices** (billed outside the app; admin sets `organizations.plan` + `plan_until` in Admin → practice → Plan): Solo $149/mo · 15 families, Practice $399/mo · 50, Organization $1,499/mo · unlimited. White label is included with every plan. No plan = free trial for 3 families. Capacity is enforced when families connect or accept a handoff.
- **Sponsored Family Plus**: families connected to a practice on a paid plan get Family Plus included (`family_sponsor()` / `family_is_premium()`), and keep it 14 days after the last practice completes care; then the app offers their own $19.99 subscription.
- **Handoffs** (`care_handoffs`, `create_handoff` / `decide_handoff` / `cancel_handoff`): a practice refers a family to the next provider by that provider's connect code, with a note (AI can draft it), whether to send care history, whether to include its private notes, and whether to stay involved. A parent/partner approves and chooses the new practice's sharing. History grants (`care_history_access`) chain, so intervention → treatment → sober living/IOP each see the whole journey. `complete_care` ends a practice's part (step-down/graduation) with a note to the family. Families see "Our care journey"; practices see the Journey tab.

## Launch checklist (things only you can do)

1. **AI Coach + professional assistant key (one secret powers both):** `npx supabase@2.109.1 secrets set ANTHROPIC_API_KEY=... --project-ref iqyjgieixvctpcfhugvn`
2. **App Store Connect:** use the app record matching `expo.ios.bundleIdentifier` in `app.json`.
3. **First build:** `npx eas-cli build -p ios --profile production` (it will ask for your Apple login to create
   certificates), then `npx eas-cli submit -p ios`. Supabase URL/key are already set as EAS env vars.
4. **Push:** EAS sets up the APNs key during the first build if you let it — say yes.
5. **RevenueCat (when you want to charge):** create the app in RevenueCat, an entitlement named `fiis_support`,
   a `family` offering with your App Store subscription products, then:
   - add `EXPO_PUBLIC_REVENUECAT_IOS_KEY` as an EAS env var (public SDK key),
   - Integrations → Webhooks → URL `https://iqyjgieixvctpcfhugvn.supabase.co/functions/v1/revenuecat-webhook`,
     Authorization header = `REVENUECAT_WEBHOOK_SECRET` from `.env.local`,
   - optional edge function secret `REVENUECAT_SECRET_API_KEY` (a RevenueCat secret API key, `sk_…`): lets the
     webhook read what an account holds when Restore Purchases moves a purchase from an account that no longer
     exists. Without it that account gets its plan at the next renewal (the function logs a line saying so).
   Until then the Plus screen says "coming soon" and everything else is free.
6. **Email:** add custom SMTP in Supabase and turn email confirmations back on before a public launch.
7. **Review the Spanish** in `src/locales/es/`.

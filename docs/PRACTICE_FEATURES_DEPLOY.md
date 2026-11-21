# Practice features (November 20, 2026): what goes live, and in what order

On the branch `feature/finder-location-vault-alerts`. Builds: 6.3.1 (2) has everything through the directory; 6.3.1 (3) adds the intake package and progress reports. Steps 2 and 3 are done: the four migrations were applied and the four functions deployed on November 20, 2026.

## What's in it

- **Practice licence and releases:** a family connected to a practice on a paid plan shares every family-wide area with it (locked on). Each adult signs their own release for what's theirs: chat messages, conversation notes, outreach drafts, location check-ins, medications and private documents. The practice owner assigns who is responsible for each family; a one-person practice is responsible for all.
- **Morning summary:** each professional at a paying practice gets a daily push and email (counts only) of the families that need them. The same list is at the top of the Caseload.
- **Progress-note drafts:** DAP and SOAP drafts from the AI Assistant, on the latest session with a recap.
- **Trial taste:** 5 free AI Assistant answers for a practice on the free trial, and a card on each family's file showing what a paid plan opens up.
- **Find a professional:** a directory of professionals at paying practices (interventionists, family coaches, therapists, LCDC/CADC counselors; never treatment programs), reached through a short questionnaire. Licensed professionals are shown only in their states; a loved one in treatment or early recovery is never referred to other treatment. Listing requires confirming no payment from treatment programs for placements, and you approve each one (Admin, Directory) after checking the license. Families send requests; the professional accepts (the family gets the connect code) or declines. Family helpers review professionals they've worked with for two weeks. On the 1st of each month, each practice's owner gets an email: how many times its professionals were viewed in the directory (once per family per day) and how many families asked for help (and how many were accepted).

- **Intake package:** the practice owner sets up intake questions (a template library plus its own), its service agreement and cancellation policy. When a family connects, each family helper answers and signs with a typed name; the practice sees each completed intake on the family's file and can print the signed agreement.
- **Progress reports:** a practice makes a PDF progress report (meetings, drug tests, appointments, sessions, check-ins, plan follow-through, its own summary) for a court, employer, insurer or referring program, only under an authorization the person in recovery signs in the app naming that recipient, what may be shared and until when. Each report is logged and shows in the family's access log.

## Order

1. **The build can go to TestFlight first.** It works against today's database: the new reads and calls fail softly until steps 2 and 3 (nobody is asked to sign, the trial count shows when the first answer comes back).
2. **Database (four migrations), with Matt's go:**
   - `supabase/migrations/20261121000000_practice_chat_release.sql`
   - `supabase/migrations/20261122000000_pro_value.sql` (also schedules the morning summary at 15:00 and 15:30 UTC)
   - `supabase/migrations/20261123000000_directory.sql`
   - `supabase/migrations/20261124000000_intake_reports.sql`

   On November 20 no family was connected to a practice, so no existing family is affected. Apply these before families on 6.2/6.3 connect to a paying practice in numbers: those builds have no screen to sign a release.
3. **Functions:**

   ```bash
   cd ~/repos/FamilyBridge-next && supabase functions deploy pro-assistant pro-digest pro-monthly notify --project-ref iqyjgieixvctpcfhugvn
   ```

4. **Before relying on the release and the directory:** have an attorney read the release wording (`src/locales/en/careTeam.json` and `es`, under `release`) and look over the directory's no-kickback rule and listing terms against federal and state patient-brokering laws.


## November 20, evening: practice plan rules and more (build 6.3.1 (4))

- Migration `supabase/migrations/20261125000000_practice_rules.sql` (needs Matt's go): 3 days to renew a lapsed plan,
  full practices' referrals paused, approved listings change without re-approval (admins emailed), reports visible
  to the family's app users, blocking a reviewer, "Find a professional" only once someone is listed.
- Functions to deploy (changed: notify, pro-assistant, coach, insights):

  ```bash
  cd ~/repos/FamilyBridge-next && supabase functions deploy notify pro-assistant coach insights --project-ref iqyjgieixvctpcfhugvn
  ```

- `PATTERN_SHIFT_ALERTS=on` was set on November 20.
- Main's `supabase/migrations/20261117194432_lab_terminal_transition.sql` (from November 17, now merged into this
  branch) is not applied; the lab-results function from main needs it before it's deployed.
- App Store: privacy label answers in docs/APP_STORE_PRIVACY_LABEL.md; attorney packet in docs/ATTORNEY_REVIEW_PACKET.md;
  playbook-driven AI changes for review in docs/AI_INSTRUCTION_CHANGES_FOR_REVIEW.md.

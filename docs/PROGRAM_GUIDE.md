# Family and program guides

## Where to find them

Open the connected program in **Life → Our Professionals → Programs and alumni → Care and alumni** on the family side. Staff select a family in **Practice → Family programs and alumni → Families**. Owners can also manage approved materials and quarterly reports above the family search. These tools need an online account at a verified program. The local demo and public website do not use the clinical service.

English and Spanish use the same Expo screens, database rules and AI endpoint on web, iOS and Android. A browser can choose photos and PDFs or paste text. The mobile app also offers camera capture. Approved passages stay in their original language.

| Tool | What happens |
| --- | --- |
| Discharge rehearsal | Each person answers four situations independently before or on the UTC discharge day. Only the designated primary treatment center or outpatient program qualifies. A clinician can request a discussion guide from answers explicitly shared with them and approved for AI. |
| Ask the program | An owner pastes general information or requests AI transcription of a photo or PDF. They check the text and approve it before use. Separate topics with blank lines. AI selects one approved passage with its source title. No match offers a private question to staff. There is one current question and reply per person and link. Replacing it clears the previous exchange. |
| My family recovery | Record one assessment per UTC week beginning Monday. Compare each participant's two latest submitted weeks. AI can summarize trends across authorized weeks. A missing rating is unknown. These are self-reports, not a validated clinical instrument. |
| Aftercare obstacles | The person in recovery can ask for practical options for a confirmed miss. Recent misses also offer this directly in Private aftercare. Select a commitment category and obstacle and optionally describe the help needed. To ask staff for help, first share that task with a verified provider. A correction invalidates the old response. Removing task access removes that share. |
| Prepare for a session | Prepare independently for a scheduled family session. A person can pass on any question and keep the response private. Only the assigned staff member may receive it. AI proposes an agenda for human review. Changing or canceling the session clears the preparation. |
| Review a boundary | Privately review one current unanimous agreement, its effect, enabling and harm. Either yes requires a proposed personal change. The guide offers time to decide and never changes the agreement. Saving replaces the previous private review. |
| Quarterly insights | Owners can view the last four completed UTC quarters, one at a time. Each displayed measure requires ten distinct eligible families. AI suggests improvements using those group results. There is no export, automatic delivery or individual drill-down. |

## Sharing and reporting

Saved responses start private. Each save resets the choice of named recipient, permission for AI drafts and participation in group reporting. The confirmation shows the current destination. A staff recipient sees the submitted answers. Only responses marked for AI are available for a draft. The draft itself is temporary. Deleting a submission withdraws it and any reply. Staff cannot recall information already seen. Unsaved edits and generated drafts can disappear on leaving the view, loss of access or a changed server response.

Quarterly reports require the family's existing program reporting permission and the individual's additional opt-in. The reports show family-weighted assessment averages for days 1–30, 31–60 and 61–90 after discharge, counts of families reporting each obstacle and commitment category for confirmed misses, and ratings of past general workshops. Ratings run from 1 through 5, higher is better. Counts reflect people who opted to respond and cannot establish prevalence or treatment success.

Alumni access requires an accepted connection ended by the practice and an active Organization subscription. It allows general questions, personal assessments and workshop feedback. Monthly alumni activity counts distinct families with a lesson completion or positive RSVP recorded within seven days following that member's opted-in alumni assessment. Activity uses the current reply's last change time. It cannot establish attendance. Suppressed values never mean zero. Corrected records, withdrawals and lost eligibility can change historical results.

## Rollout

1. Apply [the migration](../supabase/migrations/20261231000000_program_guide.sql) after the existing clinical, organization programs and private aftercare migrations. The new global switch starts off. Applying the schema alone does not authorize any organization.
2. Keep the private schema out of the Data API. A trusted operator verifies the organization's current clinical clearance, authorization for the workflows, staff identities, permitted disclosures, consent terms, retention and applicable HIPAA and 42 CFR Part 2 obligations. Review the privacy notices and vendor agreements before any real records are used. The software cannot establish legal compliance.
3. Provision one record in **fb_guides.approvals** using the current clinical clearance UUID, a reference to actual approval evidence and a finite expiry. Set **ai_evidence** only after separate approval of the processor and configuration for this use. Never invent evidence identifiers. Use a new clearance after revocation. Review data retention before activation. Responses can be deleted automatically when accounts, care assignments or connections change. This tool does not serve as the medical record.
4. Set the dedicated server secret **PROGRAM_GUIDE_ANTHROPIC_KEY** in the approved environment and deploy **program-guide**. Never expose the key to Expo. The Edge Function validates the signed-in user and AI consent, and rechecks both the account and authorized data after inference. Keep general materials free of patient information. Even a private AI draft sends submitted words to the approved processor. No direct EHR import or clinical chart access is added.
5. Deploy the web app and ship a new mobile build. In staging enable **organization_programs** and **program_guide** for the pilot. Each organization needs an active plan. An ongoing current connection requires the plan scope. The obstacle tool additionally needs [private aftercare](AFTERCARE_PROGRESS.md) and a verified episode. AI barrier drafts require that episode's separate AI evidence. Existing aftercare activation is unchanged.
6. Use the checks below and review the actual model with fictional cases and a clinician. For emergency shutdown disable **program_guide** globally. For an individual program expire its guide approval. Do not drop tables to disable access.

### Read-only installation check

The first three columns should be true. The last is false until activation.

```sql
select
  (select count(*) = 3 from pg_class
    where relnamespace = to_regnamespace('fb_guides')
      and relname in ('approvals','responses','library') and relrowsecurity) as protected_tables,
  to_regprocedure('public.program_guide(uuid,uuid,jsonb)') is not null as guide_ready,
  not has_schema_privilege('authenticated', 'fb_guides', 'usage') as private_schema,
  (select enabled from public.feature_switches
    where key = 'program_guide' and scope = 'global') as enabled;
```

### Staging acceptance checks

- Run `tests/program-guide.test.ts` with the normal app suite. Run `supabase/tests/guides/program.test.sql` only on a disposable database. It creates fictional participants and rolls back.
- On web and phone, compare two independent rehearsals with conflicting rent answers. Confirm the provider sees only the grant addressed to them. Withdraw one and repeat during draft generation.
- Check a missing check-in, a confirmed miss and a correction. Test both a shared and a private task. Confirm a revoked task grant cannot restore a previous request for help.
- Approve a general policy and try a question it answers and one it cannot answer. Verify the source, the staff reply, withdrawal and the absence of individual details. Test file selection and cancellation on each target device.
- Check visible and suppressed quarters, a session cancellation, permission expiry, switching users, backgrounding, offline operation and Spanish layout. Inspect the restricted clinical audit with the privacy lead before the pilot.

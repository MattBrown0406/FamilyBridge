# Receive a ReferralFit draft

This optional integration gives a professional a private list of suggested family tasks. It uses an existing ongoing family connection with plan sharing enabled. No family invitation, AI analysis, task assignment or notification occurs on receipt.

## Professional workflow

1. Open the connected family's Tasks tab and select **Open ReferralFit draft**. Confirm the family and permission to share. Choose **Create transfer code**.
2. In ReferralFit's latest returned assessment, open the FamilyBridge handoff. Check the destination, select topics and enter the code. Use the same personal email in both apps. Verify the address in ReferralFit using the separate eight-digit email code before the first connection.
3. Choose **Check for draft**. Review each suggestion and remove unwanted items. Selecting one fills an empty task title. Edit it, select the recipient and due date and assign it normally. An existing title is preserved.
4. Discard the draft when finished. Closing the panel hides it. Clearing it cancels a pending code or removes the private draft. Any tasks already assigned follow their usual lifecycle.

## Provider access

FamilyBridge requires active staff membership and checks the practice plan using `org_plan_active`, including the established three-day renewal grace period. A family subscription alone cannot qualify a provider. The first accepted draft or progress pairing links one ReferralFit account to one FamilyBridge login. The one-time code still determines which family receives the draft. Verify the family in both apps before sending.

The server validates the verified address against the issuing staff member and the bound account on subsequent transfers and progress reads. New codes and access to drafts and progress stop when eligibility expires. To change accounts, use **Unlink my ReferralFit account** in the Tasks panel. Confirming removes that professional's linked plans, personal check-ins, invitations, private drafts and progress permissions across all families. It preserves assigned tasks. Unlinking and stopping progress remain available after plan expiry.

## Optional progress counts

Use **Check progress sharing** and confirm documented permission. Create a separate code and enter it within ten minutes in ReferralFit under **Open FamilyBridge handoff → Review FamilyBridge progress**. Check the family and case before connecting. The draft permission and progress permission are independent. Clearing a draft leaves a progress connection in place.

For 30 days after pairing, the authorized ReferralFit professional can request total, completed and overdue counts with timestamps. For legacy links without an attached plan these cover tasks created by that professional for this family since the request, including unrelated tasks. Once a plan is attached the counts cover only approved plan assignments since the request. Task text, notes and family identifiers stay in FamilyBridge on the return trip. Individual reports require additional permission as described below. Use **Stop progress sharing** here or **Disconnect progress** in ReferralFit. Staff or link access changes retire sharing. If a connection fails, recheck access before creating a replacement code.

## Configuration

Apply `supabase/migrations/20270101000000_referralfit_starter.sql` followed by `20270101010000_plan_progress.sql` and `20270101020000_verified_provider.sql`. The last migration retires old drafts and progress grants. ReferralFit needs the program consent, progress connection and provider mailbox migrations in order, plus its server-side mail sender. Coordinate both updates. Older clients cannot send without mailbox verification. Set a dedicated `STARTER_TRANSFER_SECRET` on both Supabase servers using the same randomly generated value for that environment, for example 32 random bytes encoded as hex. Keep it out of client settings and logs. Each project keeps its own database credentials.

Deploy `referralfit-starter` with this repository's configuration. It verifies the dedicated secret and uses a local service-only RPC. Set `FAMILYBRIDGE_STARTER_URL` on ReferralFit to `https://<familybridge-project-ref>.supabase.co/functions/v1/referralfit-starter`. Deploy ReferralFit's `family-starter` sender and build both clients. The separate ReferralFit AI review requires its updated `ai-assist` function and a professional's Anthropic key. Manual transfers require no AI key.

## Data and access

The version 3 transfer includes a single-use code and topic IDs. Both channels send a pseudonymous account identifier and an address proof specific to the code or progress credential. Neither the raw sign-in address nor the ReferralFit user ID is forwarded. Treat the proof and identifier as sensitive. Fourteen templates cover family alignment, boundaries, money, support, home, conversation, continuity, enabling, communication, intervention preparation, treatment expectations, discharge, personal recovery and accountability. The client renders localized text. Topic choices may be sensitive. The transfer contains no originating case identifier, assessment, insurance data or AI-generated text.

The server stores a hash of the 10-minute code, scoped to the issuing staff member and family link. A replacement invalidates the previous code. Receipt consumes it atomically. The staff member can read the draft for 24 hours. Expiry blocks access immediately. Physical cleanup happens on the next authorized draft operation. Changes to access on the link or staff record invalidate the stored draft. The app rechecks before filling a task. A copied task title is then subject to the normal task form rules.

The separate version 4 progress channel exchanges a single-use code for a server-only credential. FamilyBridge stores a hash. ReferralFit binds its credential to the case, organization and professional. Both sides check access on each request.

## Check before rollout

Run `npm run typecheck`, `npm run typecheck:edge`, `npm test` and `scripts/sql-tests.sh` with a throwaway database. The SQL fixture lives in `supabase/tests/starter/referralfit.test.sql`. In staging, use fictional cases to check wrong or expired codes, replay, revoked plan sharing, staff removal, an existing unsaved title, and a successful draft and assignment. Confirm nothing becomes visible to the family before assignment. Removing the shared secret stops further deliveries.

## First-week planning

Open the draft manually in Tasks. Each approved topic suggests a goal, boundary or check-in. Choose a plan type, then select the task to fill the editable form. Confirm guidance, recipient and due date before assigning. The suggested dates are three days for a goal, tomorrow for a boundary and one week for a check-in. The author can change them. Assignment uses the existing care task and never saves a family agreement.

From an active professional connection with plan sharing, a family member who can act on the open task can write a family goal with one step or propose an if/then boundary. Only the author initially agrees to their proposal. Completing the task is separate. None of the goal, boundary or guidance text is returned to ReferralFit.

## Family invitations and care updates

A professional opens the optional handoff from the latest returned assessment in ReferralFit. After mailbox verification, **Prepare FamilyBridge invitation** checks active staff membership, a matching verified account, practice capacity, plan status and existing account binding. Multiple eligible practices require the intended practice's family connect code. The invitation returns only the public practice code and opens the existing family connection flow. The family signs in or creates a family, then decides whether to connect and which scopes to allow. This action does not create a draft or grant progress access.

For an active family with plan sharing, open **Tasks → Open ReferralFit draft** and create a transfer code. The provider may include one current treatment milestone and selected family topics. Acceptance, admission, discharge planning and aftercare each have editable English and Spanish tasks. The provider reviews the draft before assigning anything. A family sharing task counts grants that access separately.

## Staging

Use two nonproduction projects. Run the ordered repository migrations on a clean database and run `scripts/connected-care-check.sql` before connecting the two test functions. A failed hosted branch replay may list the whole-app and year-end audits as applied while missing `pro_has_ongoing_link` and `family_links.connected_at`. Restore their actual definitions on the disposable project and verify the later migrations, row policies and authenticated grants. The server-only invitation lookup belongs in the permission matrix.

The hosted exercise used fictional provider and family sign-ins, a separate local test inbox, the existing family connection flow, a one-use draft, a goal, a boundary and task counts before and after completion. A staff column called `digest` conflicted with a progress variable. The follow-up migration disambiguates the name. The hosted test passed after that change, including disconnect. Both disposable branches were removed.

## Intervention groups before admission

After 20270101060000, a verified professional can manually start a private group from an open ReferralFit case before an assessment or placement. A seven-day reference identifies the group in the Provider Inbox. Repeating the request for the same case and provider returns the same pending group and preserves its original topics. Discard it to change the starting topics.

Share the practice invitation separately if needed. The family creates or selects its own family space, approves the ongoing connection and permits plan sharing. In that family's Tasks, open the ReferralFit draft, select the group by reference and confirm the family. This consumes the pending group and creates a private 24-hour draft. Review each task before assignment. Existing drafts and outstanding transfer codes block replacement. Later updates can use the individual transfer code and care milestones.

The service receives an opaque case tag and a bounded list of topic identifiers. No answers or contact information are transferred. Revoking staff membership or unlinking the provider removes pending groups. Progress access requires separate authorization.

## Linked intervention plans

Migration `20270101070000_family_care.sql` keeps a case reference after a new group is attached. The old topic draft still expires after 24 hours. A link attached before this migration has no saved case reference. Match a new group manually in that situation. Do not infer a match from a name.

1. Match the reference in **Open ReferralFit draft**. Check the family and your practice before attaching. No admission or discharge milestone is required.
2. A family approver may enable participant invitations under **Tasks → Personal support and permissions**. A seven-day participant link admits one request. It still requires ordinary family approval. Verify who requested access, since someone could forward a link. The suggested support role confers no account privileges. Turning invitations off cancels unused links.
3. Use **Check progress sharing** with separate documented permission. After pairing, each member can opt in to sharing a nickname, priority, barrier, strength, preferred help, confidence and progress on assigned steps. Family members do not see each other's private check-ins. AI use requires both the family setting and that person's separate permission. A fresh check-in replaces pending personal suggestions. Withdrawal clears the person's history and pending suggestions. Ending the progress grant clears personal sharing. Published tasks remain.
4. Open **Tasks → Review ReferralFit plan updates** to check each recipient and edit the wording and due interval. Proposals expire after seven days or when the individual's progress permission ends, whichever comes first. Approval makes the task visible to the family, potentially including the loved one. Keep confidential intervention logistics and private observations out of assignments. Discard unsuitable drafts.
5. The professional Inbox shows group references with pending work, recent completions, overdue work and approaching permission expiry. It refreshes while mounted. These are in-app notices. The report covers assignments approved through plan review, excluding separate one-time drafts and unrelated tasks.

For a coordinated rollout, apply the FamilyBridge migration first, update `referralfit-starter`, then update ReferralFit's `family-starter` and `ai-assist`, then both clients. Keep the existing shared secret and account binding. Before a live rollout run the starter SQL tests against a disposable database and exercise join links, approval, expiry, wrong-case rejection, withdrawal and disconnect in both apps with fictional accounts.

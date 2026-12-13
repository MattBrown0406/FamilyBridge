# Family workflows and release notes

These changes follow the [December 12 bug audit](BUG_AUDIT_2026-12-12.md). They add the six selected improvements and include English and Spanish text.

## Where to find the changes

| Area | How to use it |
| --- | --- |
| Offline edits | Open **Family → Sync & notifications** or tap the waiting banner. Each change shows the affected records and queue time. The app retries network failures in order. Refused changes stay available for comparison. Choose the current copy or confirm a retry of the edited fields. A removed record, a changed deletion target or a completed visit may require a new edit. |
| Private previews | Enable **Private previews** on each phone. Local reminders and server pushes use generic text and preserve their destinations. The app reports a failed update so it can be retried. The browser demonstrates the preference without registering a phone. |
| Practice access | Preview a connection or referral, or open **Our Professionals → Practice → Privacy**. Expand a category to inspect records on the current device. Proposed switch changes take effect when saved. Paid practices use the applicable member releases. This preview cannot reveal records the viewer cannot already read and may differ from the server until sync finishes. |
| Appointments | Repeat a visit weekly, every two weeks or monthly for 2, 4, 8 or 12 total visits. Monthly dates use the last available day in short months. Rescheduling moves a single visit, links its history and updates reminders. The picker checks the person's existing visits on this device. |
| Money | Expand **Request timeline** on a pending or past request. The timeline shows recorded votes, decisions, proof and receipt checks, confirmations and waivers. It identifies the next step alongside existing actions. Historical votes have no individual timestamps. Approval alone does not establish payment. |
| Automated checks | The CI job **Demo workflows and two-device sync** exercises the web demo in Chromium. Two independent clients use the real store and queue with a simulated shared backend. The tests reconnect them in both orders and check review after a restart. |

## Release sequence

1. Apply `20261212000000_device_and_appointments.sql` with the normal Supabase release process. The migration adds the per-token preference and an appointment link. The original visit closes in the replacement insert's transaction using the caller's existing permissions.
2. Deploy `notify`, `insights`, `lab-results`, `pattern-shifts` and `pro-digest` together so every sender honors the device preference.
3. Release the updated app. Test on two physical phones with separate settings. Confirm generic previews, correct destinations, sign-out cleanup, a rescheduled reminder and a reconnect conflict.

A source push does not run those release steps. Previously delivered or already in-flight notifications may still be visible. The nine package differences flagged by Expo Doctor remain a separate device-tested upgrade.

## Post-build audit

- Round 1 fixed edited appointment retries after a lost response and registered the new RPC in the permission matrix.
- Round 2 made referral acceptance wait for the sharing rules, added a review banner, and removed old refusal records when leaving a family. The appointment test harness also needed the real recurrence helper.
- Round 3 checked monthly dates, competing appointments, release visibility, and pending receipt actions. Rescheduling now avoids another visit at the same minute. One timing test exceeded its original limit under concurrent build load.
- Round 4 found no further significant defect. The original timing limit passed in isolation and in the fresh full run. The final suite passed 2,235 cases with 11 database cases run separately. All 11 passed. All 70 migrations and 20 local SQL suites passed. The app and edge type checks, 58 Chromium demo routes, 78 selected tests repeated in Asia/Kolkata, and the web, iOS and Android demo exports passed.

These checks used local and simulated services. They do not establish delivery on physical phones or verify live payments, external AI services, camera, location, or release signing.

# Private updates and release checks

This change supplies a disabled disclosure path and a verifier contract. No Kipu account, patient
feed or real verifier is connected. It does not change normal access to existing shared records,
lab integrations, calendars, messages or organization programs. Keep patient-specific information
out of shared program fields. This is not a HIPAA or Part 2 certification.

## Check the organization programs migration already installed

Run [the read-only query](../supabase/checks/organization_programs.sql) in the SQL Editor.
Expect **16 rows, all true**. A false row identifies a missing or disabled component.
Check the named component against the migration before making changes. Do not rerun the entire
migration over an installed schema. This query checks configuration, not user journeys.

In staging, use fictional accounts to verify a family approver can designate a treatment center
or outpatient program and cannot designate an interventionist. A practice should see no milestone
completions until sharing is turned on. Test an Organization-tier invitation, acceptance,
completion of care and a booking. Confirm a second family cannot see or reserve the booked hour.
End enrollment and confirm bookings close. Never run the disposable test fixtures in production.

## New safeguards, disabled by default

1. In an isolated Supabase project apply migrations through
   [20261228000000_clinical_safeguards.sql](../supabase/migrations/20261228000000_clinical_safeguards.sql).
   Deploy the `clinical-updates` Edge Function and updated app there. No new native module is
   required by this change. The previous calendar release still needs new mobile builds.
2. Keep `clinical_updates` off globally until an authorized integration is ready. The server checks
   the global switch and the effective family switch. A family override alone cannot enable access.
3. Obtain review from the treatment program's privacy officer and qualified counsel. Confirm the
   lawful basis, form wording and scope, minors and representatives, state law, applicable business
   associate and Part 2 agreements, vendor configuration, log protection, incident procedures,
   evidence retention and deletion rules. The app's existing release alone is insufficient.
4. A trusted database operator records document references in `clinical_clearances` after review.
   Use random UUID references to approved, separately secured evidence for the BAA, Part 2 review
   and privacy approval. Set a finite validity period. Do not paste documents or chart IDs here.
5. Validate the patient and each recipient independently against the source and the signed
   authorization. Provision one `clinical_bindings` record per exact release, topic and named
   recipient, tied to the current ongoing link, both verified accounts, evidence, external consent
   revision and expiration. Verify purpose, provider and names match the signed document before
   provisioning. The binding UUID is the verifier's opaque lookup key. No app or service-role client
   can provision evidence. Retire records by setting `revoked_at`. Issue new IDs after changes.
   Retiring an organization clearance also retires its individual permissions. A new clearance
   requires fresh recipient verification. Expired records are retired on replacement, while a
   still-current approval must be explicitly withdrawn before a new one can take its place.
6. Test with synthetic data first. Use a separately reviewed server-side verifier and store its
   HTTPS endpoint and credential only in Edge secrets `CLINICAL_VERIFIER_URL` and
   `CLINICAL_VERIFIER_TOKEN`. Do not point this at Kipu directly. A vendor-specific adapter must
   implement the contract below. Keep push disabled until separately reviewed.
7. After staging approval, roll out to cleared organizations only. The recipient opens Documents,
   selects an active signed release and chooses one topic. Each open rechecks permission.
   The signer can revoke the release in Documents. Confirm the revocation reached the server.
   Inform the provider directly as well. This does not write a revocation back into an EHR.

## Verifier contract

FamilyBridge calls a single approved HTTPS endpoint with a bearer credential and a JSON POST.
It sends only `request` (single-use ID), `binding`, `revision` and `topic`. Do not log request
or response bodies. The verifier must freshly match all four fields, check identity, episode,
current authorization and any restrictions, and verify the event was approved by an authorized
reviewer. Never return an old positive decision on timeout or failure.

Echo the four fields exactly. For success include `status` set to `verified`, `identityVerified`
and `approved` both true, opaque UUIDs `event` and `reviewer` (an active staff ID at the same
organization), and `until` (the source's expiration). The event UUID must identify an immutable
approved event version. Use UTC ISO timestamps with milliseconds and Z. Only these codes are accepted.

| Topic | Code | Additional value |
| --- | --- | --- |
| attendance | attendance_confirmed | None |
| progress | phase_completed | None |
| appointments | appointment_scheduled | at |
| discharge | discharge_planned | at |
| tests | results_ready | None |

Send no clinical text, counseling notes, lab values, attachments, patient identifiers or raw chart.
Return `status` set to `revoked` to retire the organization's bindings for the same consent revision.
Any other non-verified status denies the request. Wire source revocations to promptly retire affected
bindings at the operator boundary too. A source cannot be checked while disconnected, so no updates
are served then. No polling or vendor webhook is installed by this change.

The function allows five seconds for the verifier. The database checks local requirements again,
expires tickets after 15 seconds and records an audit event before returning a decision.
The response includes the Part 2 notice and scope explanation. Only the open view holds the new
update. The app hides it on losing focus or after at most 30 seconds. A withdrawal cannot recall
a response already delivered or a screenshot.

## Notifications, auditing and shutdown

A trusted internal sender can request a generic alert with `notify: true`, the recipient's account
UUID as `user`, the release UUID as `release`, and `topic`. It requires the internal hook secret,
`CLINICAL_PUSH_ENABLED=true`, and a fresh verified decision. Never send any of these fields to
the push provider. The payload contains the device token, FamilyBridge, generic localized text
and sound. Duplicate notifications for a binding and event are suppressed. Delivery is best effort.

Restrict operator access to `clinical_audit`. It contains sensitive identifiers. Every valid check
has an opening or denial record. Final decisions reference the opening by request ID. A check without
a final decision indicates an interrupted request. A disclosure records server authorization to
release an event, not proof someone read it. Notification authorization does not prove delivery.
Monitor outstanding checks, revocations and denials. Establish a restricted independent audit archive
before production use. Database owners retain administrative authority.

Disable the global switch to stop new disclosures. Revoke organization clearance to stop a single
organization. Preserve evidence and audit records according to the approved retention policy.
Review the [HIPAA authorization rule](https://www.ecfr.gov/current/title-45/section-164.508),
[Part 2 consent](https://www.ecfr.gov/current/title-42/section-2.31) and
[Part 2 notice and scope requirements](https://www.ecfr.gov/current/title-42/section-2.32)
with counsel before connecting a live provider.

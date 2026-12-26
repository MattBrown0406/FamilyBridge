# Organization programs

## Rollout

Apply `supabase/migrations/20261227000000_organization_programs.sql` once after the family programs migration.
It creates a private MP4 bucket and enables the global `organization_programs` switch. Until then, live
program screens are off. The switch can pause access without changing existing sponsorship entitlements.
Publish new iOS and Android builds for the calendar and sharing modules. Check calendar creation,
sharing, private video playback and cancellation on both devices before rollout.

Staff open **Practice → Family programs and alumni**. Families open **Life → Our Professionals → Programs and alumni**.
Use a test organization and fictional family to verify the following flows.

* Only a family approver can name a treatment center or outpatient program as primary. Replacing it
  clears its active discharge plan. Staff can enter a date and shared family guidance. The five steps run
  from one week before discharge to day 90. Progress sharing is optional through day 100. Staff see
  follow-up requests on the roster. Refresh to check for updates.
* Staff may schedule a family meeting or a workshop. The Organization tier adds Academy lessons,
  optional private MP4 videos up to 50 MB, group polls, alumni sponsorship and alumni booking.
  Video playback uses a signed URL valid for 15 minutes. Archiving removes an item from the app.
  It does not erase already issued links or delete the underlying video.
* Invite a family before completing care. A family approver can accept before or after graduation.
  The existing 14-day benefit still applies. Accepted alumni retain sponsorship while the Organization
  plan is active, including its existing three-day renewal grace. Downgrading pauses extended benefits.
  Either party can end enrollment. Reconnecting for a new episode resets program enrollment.
* Owners enable hosts individually. Hosts publish one hour at a time using a unique Zoom, Google Meet
  or Teams URL. Disabling a host removes open times and preserves reservations. Cancelling retires the
  time. Review active reservations before removing staff. The scheduler checks FamilyBridge care sessions
  and alumni slots for that host. It cannot see external calendars or other commitments.
* Calendar exports use local device time for display and a generic one-hour appointment. The meeting
  link is included. Share only with authorized recipients. Attendees and hosts must update outside
  calendars and communicate cancellations themselves. There is no automatic email or two-way sync.
* A family approver can allow aggregate reporting and optionally submit monthly 1–5 ratings.
  Withdrawal removes those ratings and excludes the family from subsequent calculations.
  Engagement counts a positive RSVP, lesson completion, milestone or feedback activity in the UTC month.
  Milestone rates count families due that month, through today, and completion requires all five steps.
  Counts under 10 families are suppressed per measure. Peer comparisons require 30 distinct families
  across at least three other organizations of the same kind. These are descriptive, opt-in measures.
  They have selection bias and no formal guarantee of statistical anonymity.

## Information sharing

Shared guidance and activities are for family support. Anyone in the selected family or audience can
read them. Keep clinical details out. Use waiting rooms and review the meeting provider's participant
and recording settings. A family connection, an alumni invitation and an analytics opt-in do not
authorize disclosure of a patient's chart. No EHR is connected. Before exchanging patient details,
obtain a privacy review of consent, recipient verification, applicable agreements and vendor configuration.

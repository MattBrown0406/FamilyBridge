# App Store privacy label for FamilyBridge (6.3.1, with the 7.0 changes below)

Enter in App Store Connect, App Privacy (it can't be set by API). Prepared November 20, 2026 from what the app does.
For every type below: **linked to the user's identity: yes**; **used for tracking: no** (FamilyBridge doesn't track
anyone across other companies' apps or websites, and shares nothing with data brokers or advertisers).

| Apple data type | What it is in FamilyBridge | Purposes to tick |
|---|---|---|
| Contact Info: Name | Account and family member names, signatures typed on releases, intake and authorizations | App Functionality |
| Contact Info: Email Address | Sign-in; practice summaries and notices | App Functionality |
| Health & Fitness: Health | Drug test results, medications and doses, daily check-ins (mood, cravings), recovery dates, intake answers about a loved one, progress reports | App Functionality |
| Location: Precise Location | Location check-ins and the meeting finder (only when the person taps) | App Functionality |
| User Content: Emails or Text Messages | Family chat, messages with professionals, outreach drafts | App Functionality |
| User Content: Photos or Videos | Receipts, documents and photos people upload | App Functionality |
| User Content: Other User Content | Reviews of professionals, intake answers, letters, notes, plans, directory requests | App Functionality |
| User Content: Customer Support | Help and support requests, if any are sent in the app | App Functionality |
| Identifiers: User ID | The account id | App Functionality |
| Identifiers: Device ID | The push notification token | App Functionality |
| Purchases: Purchase History | Family Plus and practice subscriptions | App Functionality |
| Usage Data: Product Interaction | Which directory listings a signed-in person was shown (once a day), counted so practices get monthly totals; professionals' access log of a family's file | App Functionality, Analytics |

Notes for the reviewer field ("App Review Information, Notes"), if asked about health data or user content:
- Professionals see a family's information only as the family shares it: area by area, or, for a practice that
  provides the family's FamilyBridge, the family-wide areas plus each person's own information under that person's
  own signed release, which can be taken back. Reports to third parties need the person in recovery's signed
  authorization.
- Reviews of professionals: users can report a review and block a reviewer; FamilyBridge moderates reported reviews.
- Not a medical device and not for emergencies: the app shows 911 and 988.

## 7.0: anonymous usage counts (what changes on the label)

7.0 adds privacy-safe usage counts (`src/lib/usage.ts`, `supabase/migrations/20261201000100_usage_events.sql`). Each
event is only: an event name from a fixed list (for example "first check-in"), the app version, the platform, the day
(a date, not a time), and a random id the app makes the first time it sends. It holds no user id, family id, name,
content or free text, is sent with the anonymous key (never the person's sign-in), and the database refuses anything
else. Only signed-in accounts are counted: a signed-out visitor (the welcome screen, the website) never is, so there is
nothing for them to turn off. A family member turns it off in Family Members → "Help improve FamilyBridge"; a practice
account on the Practice tab (same switch). It is off in the website demo and the in-app demos.

**These counts are not linked to the user's identity and are not used for tracking.** On the label:

| Apple data type | 7.0 change | Linked to identity | Purposes |
|---|---|---|---|
| Usage Data: Product Interaction | Adds the anonymous usage counts | The counts themselves: **no**. Apple asks once per data type, and this type already includes the directory views counted per signed-in account (above), so the type's answer stays **yes** until those are counted without the account. | App Functionality, **Analytics** (already ticked) |
| Identifiers: Device ID | Adds the random install id used only to count each install once | The install id: **no**. The type stays **yes** because of the push token (above). | App Functionality, **Analytics** (add Analytics) |

If a later version stops tying directory views to an account, Product Interaction can move to "Data Not Linked to You".
Nothing here is shared with third parties, advertisers or data brokers.

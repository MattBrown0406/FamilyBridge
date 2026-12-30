# Google Play handoff checklist

These are unpublished drafts for FamilyBridge 7.1.1. Confirm the active listing, available features and localizations before use. The release notes are intentionally unnumbered. Use Play Console to choose an unused version code for the actual update.

- [English title](en-US/title.txt), [short description](en-US/short_description.txt), [full description](en-US/full_description.txt), [release notes](en-US/release_notes.txt)
- [Spanish title](es-419/title.txt), [short description](es-419/short_description.txt), [full description](es-419/full_description.txt), [release notes](es-419/release_notes.txt)
- [Data Safety review](data-safety.md) and [technical verification](../android-readiness.md)

Use screenshots from the approved Android candidate with synthetic data. Start with a family plan and include an agreed boundary, a visual coaching cue, a rehearsal, an authorized aftercare view with an unknown week and the reminder settings. Keep private messages, identities, invitations and billing identifiers out of screenshots. Verify support details, icon, feature graphic, app access and listing category against the existing listing.

## Billing review without account access

The Android application does not import the JavaScript store client through its purchase adapter. Existing access comes from the signed-in family's and organization's server state. The SOS screen checks confirmed availability and requires an explicit start. Keep new purchases and receipt transfers locked. The presence of a native SDK dependency still requires review.

Run `npm run --silent android:catalog < public-catalog.json` only with a manually prepared public inventory. This checks a proposed parity mapping, not a Play or RevenueCat API export. Never supply account files, personal data, keys or transaction records. The format is a JSON object with exactly three fields.

| Field | Contents |
| --- | --- |
| package | com.familybridgeapp.app |
| play | Array of rows with product, basePlan, type, period and active. Use public identifiers exactly as shown. Use subscription and P1M, P3M or P1Y for recurring plans. For the one-time SOS item use consumable, null basePlan and null period. Each active flag is boolean. |
| offerings | Array of rows with slot, product, basePlan, offering, packageId and familyPlus. The final value is a boolean for direct Family Plus access. Transcribe the actual Play product and base plan behind each package. |

The proposed slots are **family-monthly**, **family-annual**, **sos**, **solo-monthly**, **solo-quarterly** and **practice-monthly**. These are internal review labels for comparison with the iOS options. No Play product identifiers are assumed. Separate family, SOS and organization offerings. Compare price, currency, country availability, renewal terms and trials separately. The passing synthetic fixture is in tests/android-catalog.test.ts.

## Conditions for enabling transactions

1. Verify installed SDK versions, effective purchase owner, identity changes, links to current product mappings and customer entitlements. Confirm current authenticated membership, eligibility and SDK identity before presenting any transaction. Missing authority keeps initiation blocked.
2. Require a durable, server-authorized intent per operation. Serialize competing starts across devices, screens and Plus/SOS flows for the same payer and protect the selected family's allowance atomically. Resolve a repeat request to its original outcome. Reject reuse with different details.
3. Verify an immutable, receipt-specific binding among the intent, authorized payer, family, package and product. Customer attributes and the current screen are untrusted. Do not substitute a RevenueCat transaction identifier for a Play purchase token. Confirm the exact vendor interface before integration.
4. Preserve initiated intents on account changes. Invalidate stale initiation permission and UI results. Treat pending, timeout, cancellation and unclassified errors as unresolved until authoritative evidence establishes the outcome. A restart or fresh SDK login cannot prove the original operation ended. Keep support and emergency access independent.
5. Apply a verified PURCHASED result once in a durable settlement transaction. Handle duplicate and reordered events, distinguish subscriptions from consumables, and agree who acknowledges or consumes each purchase. Reconcile revocation, refund and missing or disconnected membership through the original record. Escalate unmatched payments to support.
6. Test pending approval and decline, process recreation, interrupted checkout, switch A to B to A, multiple families, duplicate taps, two devices, restore conflicts and refunds with controlled license testers. Verify server, provider and Play records before lifting either purchase gate.

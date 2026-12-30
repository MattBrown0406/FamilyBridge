# FamilyBridge Android • Data Safety working draft

Review only. This inventory describes potential off-device flows for the Android update to `com.familybridgeapp.app`. Use the union of flows in all distributed versions and regions of this package. Check the current Play form, actual production settings, SDK data practices and agreements before submitting. An Android permission by itself does not establish collection. A disabled checkout does not remove earlier purchases or backend data.

## Suggested selections for review

Start with **Yes** for collecting data. For each row marked collected, use **app functionality** as a purpose unless otherwise noted. Mark optional only if users can decline that flow and continue to use the app. Do not mark anything ephemeral until the entire path, including logs, queues and vendors, meets the applicable definition. Do not answer the sharing question globally from this table.

| Play category | Working collection answer and purpose | Evidence and open checks |
| --- | --- | --- |
| Personal info • user IDs, email and names | Collected for account management, family membership and access control. Required for a synced account. | FamilyStore and useCare. Check invitation, professional profile, address and phone fields and actual account requirements. |
| Health and fitness • health info | Collected for recovery plans, aftercare, check-ins, medication and crisis features. Treat as sensitive. | Check role, consent, specific recipients, program reports and whether each field is optional. Do not treat missing participation data as a confirmed miss. |
| Messages • other in-app messages and other user-generated content | Collected for family chat, professional messages, plans, AI questions, practice and transcript excerpts. Feature-dependent. | Review src/lib/coach.ts, liveCoach.ts and src/store/useCare.ts. AI requests can include context, images and agreements. Check which message or email content leaves the device. |
| Photos, files and documents | Collected where people choose uploads, screenshots, receipts, plans or profile images. | Verify storage, file retention, metadata and AI processing. Check video uploads separately from streaming. |
| Financial info • purchase history and other financial info | Treat as collected for synced plan access, SOS credits, money requests and receipt details. | Verify legacy Play billing, organization billing and any payment processor flows. Do not infer collection of card numbers from plan access. |
| Location • precise and approximate | Review as collected when shared or submitted with check-ins or searches. Optional, user initiated. | Check location providers, geocoding, retention and disclosure to family. Verify the merged manifest and actual destination of coordinates. No background access is intended. |
| App activity • interactions and other actions | Collected for analytics when enabled, optional with an opt-out. | src/lib/usage.ts sends event names, day, platform, version and a random installation ID. Review events that may reveal sensitive use. Check searches and diagnostics separately. |
| Device or other IDs | Collected for analytics and notifications when enabled. | Check installation IDs, Expo push tokens, Firebase installation identifiers and SDK initialization before consent. |
| Audio files • voice or sound recordings | Unresolved. Speech recognition may use the system provider when on-device recognition is unavailable. | Verify OS recognizer, voice provider, logging and retention across devices. Transmitted transcript text is a separate data flow. Visual-only Live Coaching does not disable microphone input. |
| Calendar, contacts, crash logs and diagnostics | Unresolved. Event creation, SMS or phone handoff alone does not prove upload of a personal calendar, address book or call history. | Check calendar invites, third-party SDK defaults, links, crash telemetry and actual network behavior before selecting or excluding these types. |

## Sharing and security decisions still required

1. Map each category to the receiving entity. Include family and provider recipients, hosting and storage, AI and speech providers, push delivery, email, billing, mapping and analytics. Verify each recipient's role, contracts, onward use and user-initiated sharing conditions. Record the reason for each applicable exception. Otherwise declare the applicable sharing. Never assume consent alone is an exemption.
2. Verify in-transit protection for every path and SDK before answering the encryption question. Confirm the public privacy policy at https://familybridgeapp.com/privacy is reachable and accurate for Android, support contact, account controls and retention commitments. Do not submit inferred answers or use medical compliance or independent security certification claims.
3. Verify the separate health apps declaration, professional scope, age audience, location and permission disclosures, prominent consent and app access instructions. Verify emergency text for each market. Use synthetic reviewer data only.
4. Have the responsible publisher review the completed responses against the release build, any older active tracks and the in-app disclosures. Reassess when push, purchases, lab services, attribution, voice or SDK configuration changes.

Consult [Play Data Safety](https://support.google.com/googleplay/android-developer/answer/10787469) and [user data policy](https://support.google.com/googleplay/android-developer/answer/10144311).

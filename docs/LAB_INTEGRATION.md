# FamilyBridge lab integration

FamilyBridge families can order oral-fluid (saliva) or urine kits from a partner lab. The family registers
the kit's code in the app before mailing it; when the lab has a status update or a final result it sends it to
FamilyBridge, and the result appears in the family's **Drug Tests** as a *lab-verified* result that nobody in the
family can edit. The family's members get a push notification ("Lab result ready").

## What the lab needs from us

| | |
|---|---|
| Endpoint | `POST https://iqyjgieixvctpcfhugvn.supabase.co/functions/v1/lab-results` |
| Auth | Header `x-lab-key: <secret key we issue to the lab>` (at least 24 characters; we store only its SHA-256) |
| Body | JSON, one result, `{ "results": [ ... ] }` or a bare array of results `[ ... ]` (up to 200 per call; any entry past the 200th comes back in `results[]` as `too many results in one call, please resend`), at most 4 MB per call |
| Response | `200` all processed · `207` some kits not processed (see `results[].error`: resend a kit whose error is `temporary error, please retry` or `too many results in one call, please resend` (in a later call); the others won't pass as sent — `missing kit_code` needs the entry to send the kit's code (`kit_code` or `specimen_id`), `unknown kit (not registered in FamilyBridge)` needs the kit registered first, `tested person is no longer in this family` means the person the kit was registered for has left that family, so no new result for the kit is saved or shared (don't resend it; a correction of a result saved before they left is still applied, and no one is told), `invalid result data: …` names a value to fix, `no overall result: send the result (negative, positive or dilute) to save it` is a `resulted` entry with no overall result (see `result` below: the kit is left as it was, so fix the entry and resend it), `invalid entry…` is an entry (or analyte) that isn't a JSON object, or whose `observed` or `prescribed` isn't true or false, and `a result with this kit code belongs to another kit` needs us to look) · `400` body isn't JSON or can't be read (nothing saved; fix it before resending) · `401` bad/inactive key · `405` not a `POST` · `413` the body is over 4 MB (nothing saved; send the results in smaller calls) · `503` temporary error, please retry (resend the same call) · no answer in time (your request timed out) or a `5xx` with no JSON body: resend the same call (a kit already saved is updated in place, never saved twice, and its family isn't told again) |
| Resending | Resend only the kits that failed, with their latest update, and never resend an update older than one you have since sent for the same kit (a resent older result or rejection replaces the newer one). A resent kit's result is updated in place (never a second result), and the family is told about a result once, when it is first saved to its kit (so a resend after a failed save still tells them, and a later resend doesn't) |

### Result format (FamilyBridge standard)

```json
{
  "kit_code": "SK-204817",
  "status": "resulted",
  "specimen": "saliva",
  "collected_at": "2026-09-22T15:00:00Z",
  "observed": true,
  "analytes": [
    { "name": "THC", "result": "negative" },
    { "name": "Fentanyl", "result": "positive" },
    { "name": "Buprenorphine", "result": "positive", "prescribed": true }
  ],
  "result": "positive",
  "report_url": "https://portal.lab.example/reports/123",
  "note": "Confirmed by LC-MS/MS"
}
```

- `status`: `collected` · `received` · `resulted` · `rejected` (any other value, or none, is read as `resulted`). Only `resulted` creates a test result; the others update the kit's status the family sees. The kit's status never moves back (a `collected` sent after `received` leaves it at received); `resulted` and `rejected` can replace each other.
- `result` (optional): `negative` · `positive` · `dilute` · `pending`. If omitted it is derived from `analytes`: positive when any non-prescribed analyte is positive, negative only when every analyte is negative or a prescribed positive, and otherwise (an analyte pending, inconclusive or without a result, or no analytes) pending. Any other value (such as `inconclusive`) is read as pending.
- A kit that isn't final yet is sent as `collected` or `received`; their `result` isn't read, so `pending` there is fine. A `resulted` entry whose overall result is pending (sent, derived or unrecognised) saves nothing: the kit is left as it was and the entry comes back `ok: false` with `no overall result: send the result (negative, positive or dilute) to save it` (so the call answers `207`). Fix the entry and resend it.
- A final result the lab can't give (for example inconclusive) is sent as `rejected`: the kit shows as rejected to the family. Only the status is saved for `rejected`; its `note`, `analytes` and `report_url` are not stored, and a kit that already had a result keeps it.
- `collected_at` (optional) sets the test's day; without it, `resulted_at` (optional) does. Each is used only when it starts with a real `YYYY-MM-DD` date: anything else, such as `Sep 22, 2026` or an epoch number, is ignored as if it weren't sent (the entry is still saved). Without either, the day is today in US Pacific time (America/Los_Angeles). The day is the first 10 characters as sent (`YYYY-MM-DD`), with no time-zone conversion, so send the date it was in the tested person's time zone (for example `2026-09-22T08:00:00-07:00`). A correction changes the day only when it sends a readable `collected_at`.
- `observed` (optional) and `analytes[].prescribed` (optional) are yes/no: send `true` or `false` (the strings `true`/`yes`/`1` and `false`/`no`/`0` are read the same way, in any case). Any other value (such as `"maybe"`, `2` or an empty string) is never read as yes: that entry comes back `ok: false` with `invalid entry: prescribed must be true or false` (or `observed must be true or false`) and nothing in it is saved, so fix it and resend. Without `prescribed` (or with `null`) an analyte is not prescribed; without `observed` (or with `null`) a first result is saved as not observed and a correction keeps the saved value.
- `analytes[].name`: common names or abbreviations (THC, AMP, mAMP, BZO, COC, BUP, MTD, OPI, OXY, FYL, EtG…). Anything unknown is recorded as "other".
- Sending `resulted` again for the same kit **updates** the same result (corrections, confirmations), also after the tested person has left the family (the family isn't told again). A first result for someone who has left is refused with `tested person is no longer in this family`.
- `report_url` must be `https://`; families can open it from the result (the lab's portal handles its own login).

If the lab already has its own webhook/JSON format, we add an adapter in `supabase/functions/_shared/labs.ts`
(`parseLabPayload`) — nothing else changes. HL7/SFTP or polling their portal API can be added the same way.

## Turning a lab on (admin)

1. Generate the lab's key and give it to them over a secure channel: `openssl rand -hex 32`
2. Create the partner (SQL editor is fine for this one-off data row, or ask Claude):
   ```sql
   insert into lab_partners (name, slug, key_hash, active, kit_kinds)
   values ('Acme Toxicology', 'acme', encode(sha256('<the key>'::bytea), 'hex'), true, '{saliva}');
   ```
3. The **Lab kits** section appears in every family's Drug Tests as soon as a lab is `active`.
4. To pause a lab: `update lab_partners set active = false where slug = 'acme';` (its key stops working immediately).

## Privacy & HIPAA notes for the agreement

- Results are visible only to the family (and professionals the family shares "Drug tests" with) — enforced by row-level security.
- Before going live with a lab, confirm with the lab and counsel whether a BAA is needed, what consent the tested person gives
  (the tested person should consent to results being shared with their family in the app), and data retention.

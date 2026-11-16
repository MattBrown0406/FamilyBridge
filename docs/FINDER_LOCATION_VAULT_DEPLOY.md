# Meeting finder, location check-ins, documents, pattern shifts: deploy order

Production first, then the build. A build that runs before the migration can't read a family at all: the five new
tables are in the set the app reads on every load.

The App Store build (6.2) keeps working through every step: nothing it calls changes shape, and `doc-ai` only uses the
new letter feedback when a request carries `template: 3`.

## 1. Migration

```sh
npx supabase@2.109.1 migration list --linked   # 20261115000000 is the only one pending
npx supabase@2.109.1 db push --linked          # applies it
npx supabase@2.109.1 migration list --linked   # nothing pending
```

`20261115000000_finder_location_vault_shifts.sql` adds the tables (`location_sharing`, `location_asks`,
`location_requests`, `location_checkins`, `family_documents`, `info_releases`, `family_shift_alerts`), the private
`documents` storage bucket, and two schedules: `location-retention` (daily, clears map points after 90 days) and
`pattern-shifts` (three runs each US morning). It changes no existing rows.

Never run `supabase config push`.

## 2. Functions

After the migration. Three are new; four changed.

| Function | Why |
| --- | --- |
| `meetings` | New: the meeting search |
| `pattern-shifts` | New: the daily "what changed lately" check. Does nothing until the secret in step 4 is set |
| `purge-documents` | New: removes a removed member's private files. Called by the migration's trigger |
| `notify` | The two location pushes (someone asked; someone answered) |
| `doc-ai` | Three-paragraph letter feedback for builds that ask for it |
| `admin` | Account deletion removes the person's document files |
| `delete-account` | The same, from the app |

```sh
for f in meetings pattern-shifts purge-documents notify doc-ai admin delete-account; do
  npx supabase@2.109.1 functions deploy "$f" --project-ref iqyjgieixvctpcfhugvn --use-api
done
```

`meetings`, `pattern-shifts` and `purge-documents` have `verify_jwt = false` in `supabase/config.toml` (each checks the
caller itself); the deploy reads that file.

## 3. The build

Version 6.3, build 1. It adds a native module (`expo-location`), so it has to be a store build, not an update over
the air.

## 4. After the build is the one families have

```sh
npx supabase@2.109.1 secrets set PATTERN_SHIFT_ALERTS=on --project-ref iqyjgieixvctpcfhugvn
```

Until then the daily check answers `{"skipped":"off"}` and reads nothing: an older build has no screen for its push to
lead to.

## Follow-up after the fifth audit (build 2)

Steps 1 and 2 above are done (2026-11-15). The fifth audit's fixes need three more things, in this order:

```sh
npx supabase@2.109.1 db push --linked          # applies 20261116000000_location_helpers_only.sql
for f in meetings pattern-shifts; do
  npx supabase@2.109.1 functions deploy "$f" --project-ref iqyjgieixvctpcfhugvn --use-api
done
```

- `20261116000000`: someone in a family's list with the role "professional" no longer reads the family's location
  check-ins and cannot ask where anyone is (their own check-ins stay theirs). The daily check now also picks families
  with nothing logged for up to 28 days, not 14. No rows change.
- `meetings`: a place counts as covered by an AA list only when that list has a meeting within 5 miles of it; a list
  that answers something that isn't a list is an error, never "no meetings"; online AA meetings keep their women's,
  men's, LGBTQ and young people's tags.
- `pattern-shifts`: a quiet family is counted in days someone was active, not in messages; a concern that comes and
  goes is not told again within the week; each clock is counted with its own "today".
- Then build 6.3 (2). The quiet-family rule is also in the app, so the build and `pattern-shifts` go together (the push
  is still off, so nothing depends on the order).

## Outside this repo

- App Store privacy label: the app now collects precise location (only when someone taps to share it; never in the
  background).
- Publish the updated `docs/PRIVACY_POLICY.md` on the website.
- The release-of-information wording is marked "not legal advice": worth an attorney's read before it's promoted.

## Not tested

Nothing has run on a phone yet: the location prompt, typed city search, camera and file upload, opening a signed
document link, the Share sheet. The storage rule for deleting a document can't be exercised on a local database.

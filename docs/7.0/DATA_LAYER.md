# FamilyBridge 7.0 — data layer (phase 2)

Branch `7.0/data`, off `release/7.0`. Goal approved by Matt: move the family's data off the `FamilyStore` + `sync.ts`
monolith onto a proven offline cache (TanStack Query v5), feature by feature, behind the same `useFamily()` so screens
change little. This file says how it was, how it is now, what moved, what did not, and why.

## 1. How it was (6.3.x)

- **`src/store/FamilyStore.tsx` (1,463 lines)** did everything for a family account:
  - the identity lifecycle: boot (stored session, device owner, saved demo), sign-in/up/out, account switch,
    "Delete my account" markers, auth-js refreshes and sign-outs it makes by itself, the offline screen and splash limit;
  - reading the whole family at once (`sync.loadFamily`: ~45 requests in parallel, every row, stopped together on the
    first failure, with a deadline) and showing it only if no edit happened meanwhile;
  - edits: screens call `update(fn)` / `save(fn)` with a function over the **whole** family state; `sync.pushDiff(prev,
    next)` sends the difference (inserts, changed columns only, conditional deletes, read-backs); saves run one after
    another (`pending`), a refused save reads the family again and undoes it, an unreachable server undoes it with a
    warning; pushes (`notifyFamily`) go out only for rows that saved;
  - realtime: one channel for all family tables (+ a delete-cue channel); **any** change → a debounced whole-family read;
  - the phone-only part (coach conversation) kept in AsyncStorage per account, per family; the demo kept whole.
- **`src/store/sync.ts` (998 lines)**: the table specs (row ↔ app object), `loadFamily`, `pushDiff`, `subscribeFamily`,
  paging (`readAll`).
- **Offline**: a start with no connection showed the offline screen (Crisis & Safety only). An edit made without a
  connection failed and was undone ("Couldn't save a change"). Nothing of the family was kept on the phone.
- About 110 test files pin this behaviour (audit rounds 1–67), six of them by running the real store
  (`family-offline`, `audit-family`, `data-layer`, `cold-start-cleanup`, `family-care-rollback`, `round4-boot`).

## 2. How it is now

```
screens ──useFamily()──▶ FamilyStore (façade: state, update/save, mode, …)   ◀── unchanged public shape
   │                         │  identity lifecycle, read/edit rules (unchanged)
   │                         ├─▶ src/data/familyCache.ts   per-feature entries in the query cache, persisted per account
   │                         ├─▶ src/data/writeQueue.ts    edits kept while offline = paused TanStack mutations
   │                         ├─▶ src/data/online.ts        NetInfo → onlineManager
   │                         └─▶ src/store/sync.ts         loadFamily / loadFeature / pushDiff / subscribeFamily
   └──useFamilyQuery / useFamilyMutation (src/data/familyQuery.ts) for new code: one feature's list, role-filtered
```

### Query client and keys (`src/data/queryClient.ts`)
One `QueryClient` for the app, mounted by `src/data/QueryProvider.tsx` in `app/_layout.tsx` (above `FamilyProvider`).
Defaults: `staleTime: Infinity`, no retries, no refetch on focus/reconnect — the store's read rules stay in charge, the
client never reads behind its back. Mutations default to `networkMode: 'online'` (offline = paused, not failed).

Keys: `['family', <account id>, <family id>, <feature list | 'core'>]`. Clearing an account or a family is one prefix,
and a key is never read for an account other than the one that wrote it.

### Features (`src/data/features/`)
| Feature | Lists (FamilyState) | Tables | Kept offline? |
|---|---|---|---|
| wins | `wins` | `wins` | yes |
| meetings | `meetings` | `meeting_logs` | yes |
| medications | `medications`, `doseLogs` | `medications`, `dose_logs` | yes |
| appointments | `appointments` | `appointments` | yes |
| checkIns | `checkIns` | `check_ins` | yes |
| goals | `goals` | `goals` | yes |
| money | `financeRequests` | `finance_requests` | **no** — approvals, withdrawals and receipts need the server's answer at once (guard triggers, receipt locks, money-proof checks, file uploads) |
| chat | `chat` | `chat_messages` | **no** — a message shows as sent only once the server has it; a refused one goes back in the box |

Each feature owns its table specs (moved unchanged from `sync.ts`) and can be read on its own
(`sync.loadFeature`). `features/index.ts` maps tables and lists to features.

### Kept on the phone, per account (`src/data/familyCache.ts`)
- Every family the store shows (a read, or an edit on screen) is put in the cache: one entry per feature list plus a
  `core` entry for the rest (never the coach conversation, which stays in its own key as before).
- Persisted with `@tanstack/query-async-storage-persister` under `familybridge:queryCache`, for **one** account at a
  time. The buster is `<app version>:<cache shape>:<account id>`: a stored copy of another account or another app version
  is thrown away unread.
- "Delete my account" removes both keys (`privateKeysToForget`).
- **Privacy on a shared phone**: `closeAccount()` runs in the store's `teardownIdentity` — every sign-out, an expired or
  revoked session, another account signing in, a start with no session. It empties the cache in memory (queries and
  waiting edits) and removes the stored copy. Each account's persister writes through a storage that goes quiet when it
  closes, so a throttled save can never put the last account's family back after sign-out.
- Only the family on screen is kept: moving to another family drops the last one's entries; no family / waiting for
  approval / a practice account keeps none.
- **A start with no connection**: if the first read can't reach the server (a connection failure, not a refusal, and the
  session is confirmed) and the phone kept this account's family, the store shows it (`mode: 'synced'`, banner
  `common:offlineCopy`) instead of the offline screen, and reads it as soon as the phone is back online (or in the
  foreground). No copy → the offline screen, exactly as before.

### Edits made offline (`src/data/writeQueue.ts`)
- NetInfo drives TanStack's `onlineManager` (`src/data/online.ts`). Only "no connection at all" (`isConnected === false`)
  counts as offline; "connected, internet unknown" tries as before.
- While offline, an edit that changes **only** lists whose feature may wait is kept as a **paused mutation**: one scope
  per account (`familyEdit:<account>`), so they run one after another in the order they were made. It stays on screen,
  counts as a write in flight (no read can drop it), and `save()` answers `null` (nothing refused). The banner says how
  many wait (`common:waitingToSend`), and the check-in button says "Saved on this phone" until it is sent. Nobody is
  notified until it is actually saved.
- While edits wait and the phone is online, edits that may wait join the queue, so nothing jumps ahead of them. **Money
  and chat never join it**: they are sent at once (they don't depend on the waiting lists). An edit that may not wait
  but changes a list with edits waiting (e.g. a meeting deleted with its location check-ins) is not made and says
  `common:waitForSend` — it would overtake them.
- Updates that can't be guarded never wait: a medication already saved is not changed offline (`queueUpdates: false`;
  it isn't read back, so a stale update couldn't be told apart). Goals guard their `steps` list (`updateMatch`), so a
  step ticked on an old copy changes no row and is undone + read again instead of erasing someone else's tick. Wins'
  cheers are merged by the server (`merge_win_cheers`), so an old copy can only change the person's own cheer.
- A kept edit whose send hits a **dropped connection** (NetInfo said online, the request never got through) is not
  refused: it stays on screen and waiting, in its place, and is retried (1 s, 2 s, … up to 30 s; paused while offline).
  Only the server's answer undoes it. A row that landed the first time counts as saved on the retry (23505 on its own
  id), and its push goes out once.
- An edit kept from before the app was closed is released once the server confirms the account's family: a read shown,
  or — while the phone's copy is on screen — the membership read (`confirmFamily`). Waiting for a shown read alone could
  deadlock: edits made on the phone's copy queue behind it, and a read overlapping them is never shown.
- On a retry (`pushDiff({ retry })`), a guarded update or read-back delete that changed no row reads the row: already as
  the edit leaves it (or gone) counts as saved (a lost answer, a killed app, two web tabs). A new row's `23505` counts
  as saved only for its own primary key, never for another unique rule (another phone's check-in for the same day).
- A list of the same rows counts as unchanged (meetings.tsx always rebuilds `locationCheckins` when deleting a meeting).
- Only the connection's failures are retried (transport words); a server's own timeout ("canceling statement due to
  statement timeout") is its answer.
- Signing out with edits waiting asks first (`confirmSignOut`, en/es): they are only on this phone and would be lost.
- **The `offline_queue` feature switch** (default on; admin label "Keep offline changes and send them later"). Off,
  saves behave as in 6.3.2: nothing new is kept, an offline or failed save is undone with its error. Edits already
  waiting when it is switched off are still sent (never dropped); the phone's copy of the family stays.
- A save queued behind kept edits answers `null` at once (kept), online too: the answer could be far off on a connection
  that keeps failing, and a later refusal reports itself (undo + banner).
- While the phone's copy is on screen and NetInfo says online (a start whose first read failed at the connection), the
  family is read again on a timer (2 s, doubling to 1 min) until a read is shown, and after any save that got through.
  Its note (`common:offlineCopy`) stays until then. The timer, a reconnect and a save that got through start a read
  only when none is running for the account (a new one would make the running one stale and throw it away), and such a
  read has the explicit read's deadline (45 s), so a hung one can't hold the loop.
- Two tabs of the web app share the stored waiting edits: each tab writes its own plus the stored ones it has never had
  (merged by edit id), so closing one never loses the other's. Both may send the same edit; the second finds its row
  there and counts it as saved **without announcing it again** (and the notify function sends a win or a missed
  appointment once per row anyway — `onceKey = row.id`, unchanged).
- An edit dropped at sign-out is never sent later: only edits made in this run or restored and handed out by
  `sendWaiting` in this run are sent (a retry still asleep after the sign-out is refused).
- Known and accepted: a save that was on its way when the app was killed is sent again at the next start; until then it
  shows under the phone's-copy note with nothing marking it unsent.
- NetInfo can be wrong: any read that reaches the server marks the phone online (which sends what waits), and while
  edits wait with NetInfo saying offline, a live change asks the server (`server_now`, at most every 15 s).
- On reconnect the query client resumes them (`resumePausedMutations`); each goes through the store's own save
  (`sendEdit`, the unchanged pre-7.0 save body): a refusal reads the family again and undoes it, with the same friendly
  error (`src/lib/errors.ts`).
- Kept edits are persisted for the account under their own key (`familybridge:queryEdits`, only the rows they changed:
  `compactEdit`), apart from the family's copy: an app update or a long time offline doesn't lose them (the family's
  copy is per app version and 14 days). A start that can't tell whose phone it was keeps the same account's stored
  copies; any of this account's stored edits that can't be read back (an old shape) are reported with
  `common:queuedDropped`, never dropped silently. A sign-out during the restore never puts anything back in memory.
  Closing the app keeps them — also while they wait. After the app opens again they wait for a read of their family **from the server**
  (the phone's copy doesn't count), are sent, and the family is read again. An edit for a family the person has left is
  dropped with `common:queuedDropped`. One that was on its way when the app was killed is sent again: its rows carry
  their own ids, so an insert that had landed is refused (and the family read again) rather than doubled.
- An edit of anything else while offline (money, chat, the plan, boundaries…) fails and is undone with a warning,
  exactly as before.

### Live changes (realtime)
The family channel's handler now receives the changed row's table. During the 350 ms debounce, changes to tables a
feature owns are collected and the timer reads **only those features** (one or two requests instead of ~45). Anything
else — a reconnect (`SUBSCRIBED`), a delete cue (`family_change_events`), a table no feature owns, a read asked for
after a save — still reads the whole family. A feature read follows the whole read's rules: dropped if it overlaps an
edit here, if a whole read was shown meanwhile, or if another family is on screen (the whole family is then read).

### Demo
The demo (and the website demo, `EXPO_PUBLIC_DEMO_ONLY=1`) is the seeded family in the store's state, persisted as
before under `familybridge:v1`. It never opens an account cache, never queues, never calls Supabase (a test checks no
request, no Supabase access, no cache entry and no waiting edit).

### Hooks for new code (`src/data/familyQuery.ts`)
`useFamilyQuery('wins')` → `{ data, familyId, me, synced, waiting }`, filtered for the viewer (medications: own, looked
after, or shared — `scores.visibleMeds`). `useFamilyMutation('wins').mutate(rows => …)` saves through the store (queued
offline if the feature allows) and answers the friendly refusal. Existing screens keep `useFamily()`.

## 3. What moved, what did not

| Moved | Where |
|---|---|
| Table specs of wins, meetings, medications + doses, appointments, check-ins, goals, money, chat | `src/data/features/*` |
| Per-feature reads on live changes | `sync.loadFeature` + store `readFeatures` |
| The family on screen, persisted per account; restore on a start with no connection | `src/data/familyCache.ts` |
| Offline edit queue (paused mutations, ordered, persisted, resumed) | `src/data/writeQueue.ts` |
| Online detection | `src/data/online.ts` (NetInfo) |
| Phone-only data of an account, deletion markers, stored-session removal | `src/data/accountData.ts` |
| A new family's start and its later save | `src/data/familyStart.ts` |
| Session reads that don't wait out auth-js | `src/data/sessionRead.ts` |
| Making / joining a family or practice | `src/store/familyOnboarding.ts` |

**Not moved, on purpose (still in FamilyStore / sync.ts):**
- **The whole-family read and the edit rules** (`loadFamily`, `pushDiff`, the write queue order, "a read that overlaps
  an edit is dropped", refusal read-back + undo, `failedBase`, `readGen`, care-part warnings). These are what ~60 audit
  tests pin; they now serve the cache and the queue rather than being replaced by TanStack's own fetch/optimistic
  logic. Replacing them with per-query `queryFn`s would change cross-feature invariants (e.g. a meeting delete that also
  deletes its location check-ins in one edit; Today's next step reading many lists at once) and is not worth the risk
  this phase.
- **The identity lifecycle** (boot, sign-in/out, account switch, deletion, device owner, splash/offline screen). It is
  not data loading; it now also opens and closes the account cache.
- **Screens' whole-state edits** (`update(s => ({ ...s, wins: … }))`): unchanged; `useFamilyMutation` is there for new
  code.
- **The other ~26 lists** (boundaries, plan, pact, letters, location, documents, releases, safety, …) stay read and saved
  with the whole family and are not queued offline. Moving one is: specs into a feature file, add to `FEATURES`, decide
  `queueOffline` after reading its screens' save handling (a screen that restores a draft on refusal must not be
  queued), add a test.
- **Practice side** (`ProStore`, `proSync`): untouched.

Line counts: `FamilyStore.tsx` 1,463 → 1,364 (while gaining the cache, queue and live-read wiring, ~200 lines);
`sync.ts` 998 → 895. New: `src/data` ~650 lines, `src/store/familyOnboarding.ts` 195.

## 4. Tests
`tests/data-layer7.test.ts` runs the real store and the real `src/data` (fresh QueryClient, in-memory AsyncStorage)
against a Supabase double:
persistence (stored for one account + app version), persistence restore (opened again offline: the kept family, then the
server's), sign-out clears it (and a late throttled save can't bring it back), another account never sees it (in the
app, on the next start, and straight at the cache: buster mismatch), moving family drops the last one, offline edits
kept + replayed in order (notified only once saved), refused replay rolls back with the friendly error, a kept edit
survives closing the app, money is not queued, the demo never hits the network, NetInfo mapping, queue rules and
compaction (pushDiff sends the same requests for compact copies), per-feature live reads (and dropped when overlapping an
edit). Every earlier test passes unchanged in substance; the six store tests run with the data layer switched off
(`familyDataOff` in `tests/helpers/module.ts`: always online, nothing kept), which is exactly the pre-7.0 behaviour.

## 5. What Matt should try on a device (not testable here)
1. **Airplane mode, add a win / check-in / dose / appointment / meeting / goal step**: it stays, the banner says it waits;
   turn airplane mode off: it is sent once, the banner goes, the spouse's phone gets the push only then.
2. **Airplane mode, close the app, open it** (within the token's hour): the family shows with the "phone's copy" banner;
   turn the network on: it updates. After more than an hour offline the session can't refresh and the offline screen
   shows as before (the kept copy is only used with a session auth-js could restore).
3. **Queue, close the app, reopen online**: the waiting edit is sent after the family loads.
4. **Shared phone**: sign out, sign in as someone else (also: airplane mode right after): nothing of the first family.
5. **Money / chat offline**: still fail and are undone (unchanged).
6. **iPhone NetInfo**: `@react-native-community/netinfo` is a native module → needs a new native build (EAS), not an
   OTA update.
7. Watch for a stuck banner (edits waiting while online): would mean NetInfo reported offline wrongly.

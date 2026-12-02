# Architecture

One Cloudflare Worker (`worker/index.ts`, Hono) serves the built React frontend from `dist/` and the same-origin JSON API under `/api/*`. One D1 database holds everything, including photo bytes. There is no other service, no queue product, no object store and no third-party request at runtime.

## Data flow

```
phone (browser, installable PWA)                      Worker + D1
--------------------------------                      -----------
action -> IndexedDB queue (mutation ID made here)
          "Saved on this device"
       -> POST /api/sync  (foreground only)  ------>  INSERT OR IGNORE mutations (workspace_id, id)
                                                      first time: apply to work_items, bump version
                                                      again: count the repeat, return the first result
       <- applied | conflict | rejected      <------
photo  -> canvas re-encode, strip segments
       -> POST upload-token, PUT blob        ------>  check JPEG, size, no Exif; photo_chunks
          "Synchronized"
report -> POST /work-orders/:id/report       ------>  jobs row (queued); waits while a selected photo is pending
                                                      draft (recorded templates or metered Claude call)
                                                      checkDraft -> revisions row (immutable)
supervisor -> approve / send back / edit     ------>  status columns only; an edit is a new revision
customer   -> GET /api/public/report/:token  ------>  the one approved revision of that one job
           -> POST .../ack                   ------>  acknowledgements row for that exact revision
```

- **Device** (`src/sync.ts`, `src/idb.ts`): every action is written to IndexedDB before anything is sent. Sync runs on open, on the `online` event, when the page becomes visible and from "Sync now". There is no Background Sync because iOS Safari has none. The service worker (`public/sw.js`) caches the app shell only, never `/api/*`.
- **At most once** (`applyMutation` in `worker/domain.ts`): the primary key `(workspace_id, id)` on `mutations` is the gate. Every later step is keyed by the mutation ID, so a crash between steps is finished by the resend.
- **Conflicts**: a mutation carries the item version it was made against. A different outcome from a second device is stored beside the current one (`work_items.conflict`) until a technician or supervisor chooses. Approval is refused while one stands.
- **Revisions**: `revisions.content` cannot be updated (trigger `revisions_immutable`). Approval, send-back and supersede are status columns. A new revision supersedes an approval and voids an acceptance.
- **Tenancy and roles**: a signed httpOnly cookie names workspace and member; the role is read from D1 on every request; every statement is scoped by `workspace_id`.

## The model and code boundary

| The model may | Code decides |
|---|---|
| Propose entries under claimed work, observed evidence, uncertain, missing photos, each citing note, photo or checklist item IDs | Whether a cited ID is a note, selected photo or checklist item on the job (otherwise the entry is rejected and listed) |
| Describe what a photo it was shown plainly shows | That any statement about safety, compliance or hidden quality lands in "uncertain" |
| | That claimed work about a safety-relevant checklist item with no photo cited lands in "uncertain", whatever its wording |
| | That observed evidence cites a photo the model was actually shown, claimed work cites a note, and a missing-photo entry cites what lacks the photo |
| | The line for a photo the model was not shown (written by code; the model is told to say nothing about it) |
| | What happens to an entry that cites an invented ID: rejected if nothing real is left, otherwise kept as uncertain without it |
| | That no note, label or site name can open or close a prompt tag (every untrusted field is escaped) |
| | Checklist state, sync dedupe, conflict detection, when a draft may start (uploads arrived), staleness |
| | Revision immutability, who may approve, what a customer link exposes |

The gate is `checkDraft` in `worker/report.ts`. The same function checks a supervisor's or technician's edits. The model's text is untrusted content: it is stored as strings and rendered as text.

In the public sample there is no model call. The draft is assembled by `assembleRecorded` from hand-written templates in `fixtures/recorded-report.json`, driven by the visitor's own checklist states, note IDs and photo IDs, then passed through the same gate and labeled "Recorded example, not a live analysis". Live mode exists only for a `pilot` workspace with a key set, and has never been run.

## The ledger

`worker/meter.ts` (copied from bidpilot) is the only module that imports the Anthropic SDK. `migrations/0001_ledger.sql` holds one `budget` row (hard cap 35 USD in integer nano-USD, kill switch) and a `ledger` row per run.

1. Count tokens for the exact request (free endpoint), including image blocks.
2. Reserve the worst case, input plus the full output allowance, in one atomic `UPDATE ... WHERE settled + reserved + r <= cap AND kill = 0`. No row changed means the call is refused.
3. Call once (`maxRetries: 0`). A 4xx releases the reservation. A timeout or dropped connection keeps it, marked `unknown`, until a person reconciles it.
4. Settle from response usage.

Paid work is refused with no key, stale prices (45 days), an unknown model, an oversized prompt, a reached cap or the kill switch. A refusal, truncation or unparsed reply ends the job as `failed`; it never becomes a revision.

## Files

```
worker/index.ts    routes, session gate, role checks, public customer routes, pilot-interest
worker/domain.ts   seed, job view, applyMutation, reconcile, photo chunks, revisions, report job
worker/report.ts   prompt, output schema, checkDraft, assembleRecorded, image blocks, JPEG check
worker/fixture.ts  the synthetic day and the SVG drawings
worker/meter.ts    ledger and the one SDK call        worker/lib.ts  D1 adapter, session cookie, hashing
src/sync.ts        device queue and drain             src/photo.ts   compress, re-encode, strip
src/Device.tsx     phone screen                       src/Work.tsx   dispatcher schedule and ledger
src/Report.tsx     crew report and customer copy      src/Landing.tsx, src/Pricing.tsx
public/sw.js       app shell cache                    public/walkthrough/  self-contained walkthrough
```

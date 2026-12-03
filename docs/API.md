# FieldProof API

Same-origin JSON under `/api/*`, served by `worker/index.ts`. Written before the UI; the UI uses nothing else.

## Rules that hold for every endpoint

- **Auth.** A signed, httpOnly, `SameSite=Lax` cookie `fp_session` (HMAC-SHA-256, `worker/lib.ts`). It names a workspace and a member. Only `POST /api/demo/start`, `POST /api/demo/join`, `POST /api/login`, `POST /api/pilot-interest`, `/api/public/*` and the operator routes under `/api/admin/*` (which use a token, not a session) work without it. A missing, expired or tampered cookie gets `401 no_session`.
- **Workspace authorization.** On every request the member row is read again from the database, so the role is the stored one (the role inside the cookie is a placeholder and is never used). Every SQL statement is scoped by that `workspace_id`. A resource in another workspace is `404`, never `403`.
- **Roles.** `technician` syncs device mutations and uploads photos, for jobs assigned to them. `technician` and `supervisor` reconcile conflicts, draft the report and edit it. Only `supervisor` approves, creates and withdraws customer links. `dispatcher` reads. Anything else is `403 forbidden`.
- **Limits.** Bodies over 16 KB get `413 too_large`; the photo upload route allows 300 KB. Bodies are validated with Zod; a bad body gets `400 bad_request` with `issues`. A sync request carries at most 10 mutations. Lists are capped. A non-GET request whose `Origin` host differs from the request host gets `403 cross_origin`. At most 400 demo workspaces exist at once (`503 demo_full`); each expires after 24 hours and is swept on the next demo start.
- **Error shape.** `{ "error": { "code": string, "message": string, ...extra } }`. Messages are safe to show. Provider error text is never returned or stored.
- **Optimistic concurrency.** A device mutation carries the item `base_version` it was made against; reconcile sends the item `version`; a report edit sends `base_rev`. A mismatch is a recorded conflict (sync) or `409 version_conflict`, and nothing is overwritten.
- **Idempotency.** A device mutation ID (8 to 64 characters of `A-Z a-z 0-9 _ -`, made on the phone) is the primary key of `mutations`: the same ID applies at most once, however often it is sent. The report job takes a client `idempotency_key`, which becomes the job ID; repeating the request returns the same job with `reused: true`.
- **Audit.** Every mutation writes one `audit_events` row: time, actor, action, subject, detail. A customer acceptance is recorded with actor `customer:<link id>`.
- **Untrusted content.** Notes, names, labels and model output are data. They are stored and returned as strings and rendered by React as text. Stored photo bytes are served with `Content-Security-Policy: default-src 'none'`.
- **Responses** carry `Cache-Control: no-store` and `X-Robots-Tag: noindex`. App routes other than `/` and `/pricing` are also served `noindex`. The service worker never caches `/api/*`.

## Demo (public, no sign-up)

| Method and path | Role | Body | Success | Errors | Audit |
|---|---|---|---|---|---|
| `POST /api/demo/start` | none | `{ role?: "technician" \| "supervisor" \| "dispatcher" }` | `201 { workspace_id, member, counts, expires_at }` and the cookie. New disposable workspace seeded from `worker/fixture.ts`. | `503 demo_full` | `demo.start` |
| `POST /api/demo/reset` | any, demo only | none | `200 { workspace_id, counts }`. Restores the seed; mutations, photos, revisions, links, jobs and the log are removed. | `403 not_demo` | `demo.reset` |
| `POST /api/demo/actor` | any, demo only | `{ member_id }` | `200 { member }` and a new cookie for that sample actor (`t0`, `sup`, `disp`). | `404`, `403 not_demo` | `demo.actor` |
| `POST /api/demo/device-code` | any, demo only | none | `201 { code }`. A one-time code; only its hash is stored. | `403 not_demo` | `demo.device_code` |
| `POST /api/demo/join` | none | `{ code }` | `201 { workspace_id }` and a technician cookie for the same workspace. The code stops working. | `404` | `demo.join` |
| `POST /api/session/end` | any | none | `200 { ended: true }`, cookie cleared. | | |

`seedDemo` deletes the workspace's rows and reloads them, so running it twice gives the same result. It throws for any workspace whose `kind` is not `demo`.

## Reads (any role)

| Path | Returns |
|---|---|
| `GET /api/session` | `{ workspace, member, members[], analysis_mode: "recorded" \| "live", recorded_label }` |
| `GET /api/work-orders` | `{ day: { start_min, end_min, now_min }, orders[] }`. 200 rows at most. An order with a checklist carries `live`, `office_actions` and a status computed from what happened. |
| `GET /api/work-orders/:id` | `{ job, analysis_mode }`. `job` has `items[]` (`n, type, label, why, state, value, version, conflict`), `notes[]`, `photos[]` (`status` is `pending` until the bytes arrive), `office { actions, repeats }`, `report { rev, status, stale }`, `report_job`, `data_version`. |
| `GET /api/work-orders/:id/revisions` | `{ revisions[], links[] }`, newest first. Each revision has `rev, source, status, created_by, approved_by, acknowledgement, source_version, content`. Links never include a token. |
| `GET /api/photos/:id/blob` | The stored image. `404` until it has arrived. |
| `GET /api/audit` | `{ events[] }`, newest first, 50 at most. |

## Device sync

`POST /api/sync` (technician) with `{ device_id, mutations[1..10] }`. Each mutation: `{ id, job_id, item_n, base_version, kind, client_at? }` plus `bytes` (photo), `text` (note, 600 max), `received_by` (handover, 80 max) or `reason` (followup, 200 max).

Returns `200 { results[] }`, one per mutation, in order: `{ id, result: "applied" | "conflict" | "rejected", duplicate, detail, photo_id?, note_id? }`.

- **At most once.** The first statement is `INSERT OR IGNORE` on `(workspace_id, id)`. A resend finds the row, adds one to `repeats`, and returns the first outcome with `duplicate: true`. Every later step is keyed by the mutation ID, so a crash between steps is finished by the resend, not doubled.
- **Conflict.** If the item's version is no longer `base_version`: the same outcome from two devices is `applied`; a different one is `conflict`. The losing edit is kept on the item (`conflict`) and nothing is overwritten until a person chooses.
- **Rejected** (recorded once, with a reason): unknown item, a job assigned to someone else, a kind the item does not take.
- A photo mutation creates a `pending` photo row and returns its `photo_id`; the bytes follow separately.
- Audit: `mutation.applied`, `mutation.conflict`, `mutation.rejected` (not for duplicates).

`POST /api/work-orders/:id/items/:n/reconcile` (technician, supervisor) with `{ version, keep: "current" | "incoming" }` returns `{ job }`. Errors: `404`, `409 no_conflict`, `409 version_conflict`. Keeping the incoming edit bumps the job's `data_version`, which makes any existing draft stale. Audit: `item.reconcile`.

## Photo upload

1. `POST /api/photos/:id/upload-token` (technician) returns `201 { token, expires_at }`. Tokens last five minutes and are bound to the workspace and the photo. `{ demo_expired: true }` issues an already expired token in sample workspaces only.
2. `PUT /api/photos/:id/blob?token=...` (technician) with the JPEG bytes returns `201 { photo_id, stored: true }`, or `200 { stored: false }` if it had already arrived (a resend after a lost reply).

Errors: `401 upload_token_expired` (ask for a new token and send again), `413 too_large` (over 300 KB), `422 not_jpeg`, `422 metadata_present` (an Exif, XMP or IPTC segment is present; nothing is stored). Stored in `photo_chunks` in 100 KB pieces. Audit: `photo.upload`. An arriving upload restarts any report job that was waiting for it.

## Report

`POST /api/work-orders/:id/report` (technician, supervisor) with `{ idempotency_key, photo_ids[], data_version }` returns `202 { job, reused: false }`. `data_version` is the job's `data_version` as the requester last loaded it.

- **No draft from an older view.** If `data_version` is not the job's current one (an action reached the office after the screen loaded the job), the request is refused with `409 stale_view` and `current_data_version`, and no job is created. The photo selection was made without those actions, so it could silently leave a photo out. The screen reloads and asks again; it also keeps the draft control disabled while its view is behind what its own queue has sent.
- Errors: `422 checklist_open` with `items[]` while any item is `todo` or `open` (finish it or raise a follow-up); `422 unknown_photo`; `404`.
- **Waits for uploads.** While any selected photo is still `pending` the job stays `queued` with `result: {"waiting_for":["P-02"]}`. It is tried again when an upload lands and on every status poll.
- Then `running`, then `reviewable` with `result: { rev, rejected, moved_to_uncertain, run_id, model, prompt_version }`, or `failed` with a short `error` code (`no_key`, `timeout`, `refusal`, `truncated`, `malformed`, `cap_reached`, ...). A failed job writes no revision.
- Recorded mode assembles the draft from the templates in `fixtures/recorded-report.json`: a template is used only if the checklist item it depends on is in the stated state, and it cites the note or photo actually attached to that item (a template whose note or photo does not exist keeps a scripted ID and is rejected below). Live mode calls `meteredClaude` (`worker/meter.ts`) with the notes and checklist as text and up to four selected photos as base64 JPEG image blocks; the reservation is taken from a token count of that same message. Both pass the same `checkDraft` gate in `worker/report.ts`:
  - **References.** An entry may cite a note (`N-..`), a selected photo (`P-..`) or a checklist item (`C-01` ...) on the job. If none of its references exists it is rejected and listed under `rejected`. If some exist and some do not, the ones that do not are removed and the entry is moved to `uncertain` with a `flag` naming the removed ID: the point is kept for the reviewer, but it does not stand as written.
  - A statement about safety, compliance or hidden quality is moved to `uncertain` (a word list, kept as a floor).
  - A conformity or fitness-for-use statement in claimed work (conforms, meets a standard or requirement, passed, approved, fit or ready for use, back in service) is moved to `uncertain` unless a note it cites itself records an inspection or test. The word list above stays underneath it as the floor, and no note lifts that.
  - Claimed work on a safety-relevant checklist item is moved to `uncertain`, whatever its wording, unless it cites a photo the report writer was actually shown. An entry is "on" that item if it cites the item's ID, or a note attached to it, or if its wording reads as that item: one of its clauses shares two subject words with the item's label (or one word no other work item's label has), and no ordinary work item matches that clause better. The link does not depend on the model naming the item. Claims about other items on the same job are not affected.
  - Observed evidence must cite a photo **the report writer was actually shown**. The live job sends at most four JPEGs; an entry that cites only photos beyond those is moved to `uncertain`.
  - Claimed work needs a note. A missing-photo entry needs the note or checklist item that lacks the photo.
  - For every selected photo the writer was not shown, code adds one line under observed evidence saying the photo exists and was not examined (`flag: "Listed by the system, not written by the report writer."`). The model is told to write nothing about such a photo.
- The checklist travels to the report step with each item's `type` (a `photo` item requires a photo) and `safety` flag; an attribute is written only when its value is known. The user turn ends with a `citable_ids` line listing every ID that exists. Every untrusted field is escaped before it is placed in the prompt. Prompt version: `report-v6`.

`GET /api/jobs/:id` returns `{ job }`. `POST /api/jobs/:id/cancel` returns `{ job }` or `409 already_finished`. Audit: `job.create`, `job.cancel`.

`POST /api/work-orders/:id/revisions` (technician, supervisor) with `{ base_rev, sections: { claimed[], observed[], uncertain[], missing[] } }` returns `201 { rev, revisions[] }`. The edit is stored as revision `base_rev + 1`; the earlier revision is not touched (a database trigger refuses any update to revision content). If the earlier revision was approved it becomes `superseded`, and any customer acceptance of it is voided. Errors: `409 version_conflict`, `422 unknown_reference`, `422 cannot_certify`. Audit: `revision.create`.

`POST /api/work-orders/:id/revisions/:rev/return` (supervisor) with `{ note }` (3 to 300 characters) sends the latest draft back; returns `{ revisions[] }` with `returned { by, at, note }` on that revision. A returned revision cannot be approved; the next edit or draft is a new revision. Errors: `409 version_conflict`, `409 already_decided`. Audit: `revision.return`.

`POST /api/work-orders/:id/revisions/:rev/approve` (supervisor) returns `{ revisions[] }`. Errors: `409 version_conflict` (not the latest revision), `409 returned`, `422 unreconciled_conflict` with `items[]`, `422 stale` (the checklist changed after the draft), `409 already_decided`. Audit: `revision.approve`.

## Customer link

`POST /api/work-orders/:id/share` (supervisor) with `{ expires_in_hours?: 1..720 }` (default 72) returns `201 { id, token, path, expires_at }`. Needs an approved revision (`422 not_approved`). The token is 32 random bytes, returned once; only its SHA-256 is stored. `DELETE /api/share/:id` (supervisor) withdraws it. Audit: `share.create`, `share.revoke`.

Public, token only, no cookie:

| Path | Returns |
|---|---|
| `GET /api/public/report/:token` | `{ state: "approved", job_id, rev, content, approved_by, approved_at, acknowledgement, expires_at }` for the one approved revision of the one linked job, or `{ state: "in_revision", job_id, expires_at }` when the approved revision has been replaced and the new one is not approved yet. |
| `GET /api/public/report/:token/photos/:id` | A photo, only if that revision lists it. |
| `POST /api/public/report/:token/ack` | Body `{ rev, name, accept: true }`. `201 { acknowledgement, rev }`; `200` if that revision was already accepted. `409 revision_changed` if `rev` is not the approved revision. Audit: `report.acknowledge`. |

All three: `404 not_found` for an unknown token, `410 revoked`, `410 expired`.

## Pilot interest (public, write-only)

`POST /api/pilot-interest` with `{ email, organisation, note?, consent: true }` returns `201 { received: true }`. Stored in `pilot_interest`. No route reads that table. Errors: `400 bad_request` (consent missing or false, bad email), `429 too_many` (more than 20 in the last hour, across all visitors).

## Operator only (never linked from the app)

Both routes answer `404 not_found` unless the `ADMIN_TOKEN` secret is set, and `401 bad_token` unless the request carries that value in the `X-Admin-Token` header (digests are compared). A session cookie is neither needed nor accepted in its place. They belong to no workspace.

`GET /api/admin/ledger` returns `200 { budget: { cap_nano, settled_nano, reserved_nano, kill }, by_status[]: { status, runs, reserved_nano, settled_nano }, recent[] (50 at most): { run_id, created_at, purpose, model, prompt_version, status, reserved_nano, settled_nano, input_tokens, output_tokens, stop_reason }, key_configured }`.

`POST /api/admin/eval` runs one labeled evaluation case through the real report step. Body (16 KB limit, as for other JSON routes): `{ run_id, model, input }`. `run_id` is 8 to 64 characters of `A-Z a-z 0-9 _ . : -` and becomes the ledger row's ID. `model` must be one the meter prices. `input` is the object `reportInput` builds for a live job: `{ job: { id, task, site }, notes[]: { id, item_n, text }, photos[]: { id, item_n, label }, checklist[]: { n, label, state, detail, type?, safety? } }`.

- It builds the request with `reportCall` (the live system prompt, user-turn builder, output schema and 4,000-token allowance), calls `meteredClaude` with purpose `eval`, then runs `validateDraft` (the live gate). The live job uses the same two functions.
- It sends no images: an evaluation input has none, so every photo is listed to the model as "not shown", the model is told to write nothing about them, and `output` carries one code-written line per photo. `raw` therefore has no photo lines by design; photo-existence can only be read from `output`.
- It writes one ledger row and nothing else: no workspace, job, revision or audit row.
- `200 { ok: true, output, raw, model, prompt_version, cost_nano, latency_ms, live_would_refuse }`. `live_would_refuse` is `null`, or `{ code: "checklist_open", items[] }` when the input has a `todo` or `open` item: the user route would have refused to draft it, so the result is not something a user could have been shown. `raw` is the model's parsed output before the gate. `output` is after it, in the same layout (`claimed_work`, `observed_evidence`, `uncertain`, `missing_photos`, each entry `{ text, refs, flag? }`) plus `rejected[]` (`{ section, text, refs, reason }`).
- `200 { ok: false, reason: "refusal" | "truncated" | "malformed", detail?, cost_nano }` for a model-side failure. It was paid for and is settled in the ledger. For `malformed`, `detail` says what was wrong without quoting the model: `no_text_block`, `not_json`, or `schema: <path> <rule>; ...` (for example `schema: uncertain.0.text too_big`).
- `402 { error: { code } }` when the meter refuses before paying: `no_key`, `stale_prices`, `unknown_model`, `prompt_too_large`, `cap_reached`, `kill_switch`, `ledger_unavailable`, `duplicate_run` (the `run_id` was used before; nothing is reserved again). The meter makes its free token count before it reserves, so `cap_reached`, `kill_switch` and `duplicate_run` follow one unbilled token-count request.
- `502 { error: { code: "provider_error" } }` when the provider call fails. No provider text is returned. The ledger row is `released` (a 4xx) or `unknown` (reservation held).
- `400 bad_request`, `413 too_large` as elsewhere.

## Pilot sign-in and the pilot's own work order

`POST /api/login` (public) with `{ workspace_id (max 64), invite_code (8 to 128) }` returns `200 { workspace_id, member }` and a 14-day `fp_session` cookie for a workspace of kind `pilot`. Errors: `401 bad_login` with one message whether the workspace is unknown, is not a pilot, or the code is wrong (every member's hash is compared, without early exit); `429 rate_limited` after five attempts per address and workspace in fifteen minutes (the address is stored only as a keyed hash); `400`. Audit: `auth.login`. `POST /api/session/end` signs out.

`GET /api/session` also returns `live: { available, reason, message, model }`. `reason` is one of `demo`, `no_key`, `stale_prices`, `ledger_unavailable`, `kill_switch`, `cap_reached`, or `null` when a live draft can be requested. `analysis_mode` is `live` for every pilot workspace and `recorded` for every sample workspace, whatever is configured on the server.

`GET /api/work-orders` also returns `current` (the newest work order with a checklist; for a technician, the newest assigned to them; `null` in an empty workspace) and `day.sample` (`false` for a pilot, where `day.now_min` is `null`).

`POST /api/work-orders` (supervisor or dispatcher, pilot workspaces only) with `{ task (3 to 120), site (3 to 160), contact? (max 80), technician_id, start_min? (0 to 1439), items[1..20]: { label (2 to 120), type: "tick" | "photo" | "note" | "hand", safety } }` returns `201 { job }`. The order is numbered `FP-1001` upward within the workspace. Errors: `403 not_pilot` in a sample workspace, `403 forbidden` for a technician, `422 unknown_technician`, `422 limit_reached` at 50 orders, `409 version_conflict`, `400`. Audit: `order.create`.

`POST /api/work-orders/:id/report` in a pilot workspace is a paid call. If live drafting is unavailable it answers `503 live_unavailable` with `reason` and the same sentence the screen shows, and creates no job. A job that fails carries a short `error` code; `worker/messages.ts` holds the sentence for each.

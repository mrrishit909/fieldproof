# FieldProof: working notes for Claude Code

Commission and plan: `~/Projects/five-builds-studio/FIVE-BUILDS.md` (section 5) and `PLAN.md`. Design: `design/fieldproof/brief.md`, `prototype.html`, `design/REVIEW.md` item 6. Platform research (read the iOS Safari statement): `research/2026-11-29-proofline-changeproof-fieldproof.md`. API contract: `docs/API.md`. Architecture, testing, limitations and deployment: `docs/`.

## Domain invariants (tests enforce these; do not weaken them)

- A device mutation ID applies at most once. The primary key on `mutations (workspace_id, id)` is the gate; `applyMutation` in `worker/domain.ts` is the only writer. Every step after the gate is keyed by the mutation ID.
- An action is written to IndexedDB before anything is sent (`src/sync.ts`). "Saved on this device" is shown only after that write completed. Sync runs in the foreground only: on open, the `online` event, when the page becomes visible, and "Sync now". There is no Background Sync and none may be assumed.
- Two devices changing one checklist item differently is a conflict. Both versions are kept; nothing is overwritten; approval is refused until a person reconciles it.
- The report step proposes; `checkDraft` in `worker/report.ts` decides. An entry may cite a note, a selected photo or a checklist item (`C-01` ...) on the job; any other ID gets it rejected. A statement about safety, compliance or hidden quality lands in "uncertain" (word list: a floor, do not grow it). Claimed work on a safety-relevant checklist item lands in "uncertain" whatever its wording unless it cites a photo the writer was shown. Whether a claim is on that item is decided by code: its references, or `readsAsSafetyItem` (word overlap with the item's label, beaten by a better-matching ordinary item). Do not make the link depend on the model citing the item, and do not widen it to every claim on a job that has a safety item: both were tried and failed. A conformity or fitness-for-use statement is held unless a cited note records a test. The same gate applies to human edits. An entry citing an invented ID beside a real one is kept under "uncertain" without it; with no real ID it is rejected. Observed evidence must cite a photo the writer was actually shown (`reportCall` returns which); unshown photos are listed by code, and the prompt tells the model to write nothing about them. A prompt attribute is written only when its value is known. Every untrusted field is escaped (`esc`) before it enters the prompt; never interpolate one raw. Bump `PROMPT_VERSION` with any prompt or schema change.
- A report job does not start while a photo it refers to has not arrived.
- The recorded draft is assembled from the visitor's own checklist states, note IDs and photo IDs (`assembleRecorded`), then checked like a live one. It is still a recorded example and is labeled so; no model reads the visitor's text or photos in the demo.
- The live request carries at most four selected photos as JPEG image blocks, and the ledger reservation is computed from a token count of exactly that request. No test may reach the network: `worker/meter.test.ts` replaces the SDK.
- A revision's content never changes (database trigger `revisions_immutable`). An edit is a new revision; it supersedes an earlier approval and voids an earlier customer acceptance. Only a supervisor approves or sends back, and only the latest revision, with no open conflict and no stale checklist. A sent-back revision cannot be approved.
- A customer link exposes the one approved revision of its one job and its listed photos. Only the token's hash is stored. Expired and withdrawn links return `410`.
- Uploaded photos are JPEG, at most 300 KB, with no Exif, XMP or IPTC segment. The browser re-encodes through a canvas and strips segments (`src/photo.ts`); the server checks again (`jpegProblem`).
- Every query is scoped by the session's `workspace_id`. The role is read from the database on every request. Zod on every body, 16 KB cap (300 KB for a photo). React text rendering only; never `dangerouslySetInnerHTML`. No inline styles or scripts in markup (CSP in `public/_headers`).
- Recorded output is always labeled "Recorded example, not a live analysis". A missing key, timeout, refusal, truncation or malformed response ends a job as `failed`, never as a result.

## Run

`npm run preview` (build + local D1 + Worker on port 8788, inspector 9238), `npm test`, `npm run e2e`, `npm run typecheck`. Details in `README.md`. Ports 8787 and 8789 belong to other products: never use or stop them.

## Source policy

- Migrations: add a new numbered file. Never edit an applied one.
- `worker/meter.ts` is the only module that may import the Anthropic SDK. `meter.ts` and `lib.ts` (bidpilot@2ff7bc9) and `migrations/0001_ledger.sql` are copies from bidpilot (first-line comment names the commit); do not edit them here. `meter.ts` carries one local change, stated in its header: it sends with `messages.create` and parses the answer itself, so a response that arrived is always settled and a schema miss is `malformed`, never an exception.
- No ORM, state library, UI kit, CSS framework or R2. Plain CSS with the brief's tokens. 48 px controls (56 px on the phone), 7:1 text contrast, state always also a word.
- Sample images are the original SVG drawings in `worker/fixture.ts`, labelled "Illustrative drawing" inside the image. No stock photos.
- The characters U+2014 and U+2015 must not appear anywhere (files, copy, commits). Build one from a code point if code needs it.
- `reportCall` and `validateDraft` in `worker/report.ts` are the report step. The live job and `POST /api/admin/eval` both use them; never give the eval route its own prompt, schema, token allowance or checks. The operator routes need `ADMIN_TOKEN`, are never linked from the app, and write only the ledger.
- A pilot workspace drafts live or not at all; a sample workspace is always recorded, whatever key is bound. `liveState` in `worker/index.ts` decides and `worker/messages.ts` holds the sentences. Work orders can be created in pilot workspaces only, so the sample's day never changes. Invite codes are stored as hashes and never logged.
- `pilot_interest` is write-only: never add a route that reads it. Only `/` and `/pricing` may be indexed.
- `public/walkthrough/` is the source of the walkthrough; `walkthrough/standalone.html` is generated by `npm run walkthrough`. The skill's `check.mjs` mirrors `checkDraft`; `worker/skill.test.ts` fails if they drift.
- `scripts/deploy.sh` is never run by an agent.
- No invented customers, logos, testimonials or performance numbers. All sample data stays visibly fictional.

## Budget boundary

- Hard cap for this product: 35 USD, in `migrations/0001_ledger.sql`. Smoke stage 2 USD. Nothing has been spent and no call has been made.
- Never export an API key into the shell or the Claude Code process. The key lives only in the Worker environment (`.dev.vars` locally, `wrangler secret` when deployed).
- The public demo never makes a paid call, with or without a key. Tests and CI are fixtures only.
- Do not deploy, push or create a remote without the owner asking.

## Release checklist

1. `npm run typecheck`, `npm test`, `npm run e2e` all green on Chromium and WebKit.
2. Open the screenshots in `evidence/` and read them: landing and workspace at 1440, 1024, 768 and 390, the report, the customer copy and its PDF.
3. On a real iPhone and a real Android phone: install to the Home Screen, take a photo with the real camera, capture with no signal, reopen, watch it synchronize. This has not been done yet; the camera has only been exercised with Chromium's fake media stream.
4. Replace the placeholder `database_id` in `wrangler.jsonc`; apply migrations to a disposable D1 first.
5. Set `SESSION_SECRET` (and the API key only when live mode is being enabled) as secrets.
6. After deploy: check `/`, a refresh on `/work`, the demo journey, a customer link in a private window, a 404, and that no paid call happened.
7. Record the commit, migration state, URL and spend in `five-builds-studio/STATE.json`.

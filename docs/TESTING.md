# Testing

No suite uses a network service, a deployed system or an API key. The Anthropic SDK is replaced by a recorder in the one test that exercises the live path.

| Command | What runs |
|---|---|
| `npm run typecheck` | `tsc --noEmit` over worker, frontend and tests |
| `npm test` | Vitest, 154 tests in 8 files (some shared test modules are counted once per importing file). The API tests drive the real Hono app with `node:sqlite` standing in for D1, built from the real migrations. |
| `npm run e2e` | Playwright against the production build served by `wrangler dev` on port 8788 with a fresh local D1 (`.wrangler/state` is removed first). Projects: `chromium`, `webkit`, and `chromium-camera` (Chromium with a fake media stream). Also rewrites `evidence/`. |
| `UPDATE_EXAMPLES=1 npm run e2e` | Same, and refreshes `examples/completion-report-FP-2262.*` |
| `node scripts/scale.mjs` | Local scale timings (see `evidence/scale.md`) |

CI (`.github/workflows/ci.yml`) runs typecheck, unit tests, build and the Chromium projects, with no secrets.

## What each acceptance test proves

| Test | Proves |
|---|---|
| e2e "demo journey: offline capture of two photos and a note, reconnect, one unresolved item, reviewed report, customer copy" | The commission's demo script end to end. With the browser truly offline, work is kept in IndexedDB and survives a reload served by the service worker; the `online` event syncs it; an out-of-date upload link is replaced; one unresolved item blocks the report; the draft is labeled recorded, one entry is rejected by code and one safety claim is moved; a supervisor edit is a new revision; the customer copy opens in a browser with no session, is accepted, and prints with a repeating heading. |
| e2e and API "acceptance: a reconnect creates exactly one copy of each action" | A request that reaches the server but whose reply is lost, a double "Sync now" and the weak-signal switch all leave one row per mutation ID, with repeats counted. The API version resends everything four times, twice in parallel. |
| e2e and API "acceptance: report generation waits for referenced uploads" | With every action received but two photo files not, the job stays queued naming P-02 and P-03, writes no revision through repeated polls, and starts when the last upload lands. |
| e2e and API "acceptance: the customer link exposes only the approved job" | The token is not a session: every workspace route answers 401 with it. It reads one job's approved revision and that revision's photos; nothing before approval, nothing while a newer revision is unapproved, 410 after withdrawal or expiry; only the hash is stored. |
| e2e and API "conflict: two devices editing the same checklist item must reconcile before final approval" | Two browser contexts on one job write different notes; both are kept; approval is refused (button and API) until a person chooses; the draft made before the choice is stale and must be redrafted. |
| e2e "simulate no signal blocks the network layer; sign-out is guarded..." | With the switch on, no `/api/` request leaves the page; sign-out with pending work asks first, returns focus, and afterwards IndexedDB, local storage and the session are gone. |
| e2e "photos: denied camera falls back..." | Without camera permission the file picker takes focus; a non-image is refused in words; a multi-megabyte JPEG with an Exif block is stored under 300 KB with no Exif; a failed upload shows Retry and succeeds. |
| e2e "camera: take a photo from the live preview" (`chromium-camera`) | The capture path with a synthetic camera. Not evidence about any real device. |
| e2e "crew report on a phone..." | At 390x844 the review state and Approve / Send back are on screen without scrolling; the jump row shows counts and moves focus; a sent-back draft reaches the technician and cannot be approved. |
| e2e "phone first viewport at 390x844..." and "landing at 768x1024..." | The stated first-viewport contents; 48 px controls; no horizontal overflow from 360 to 1440. |
| e2e "accessibility: axe..." | No axe violations (WCAG 2.2 AA tags, plus 7:1 contrast and target size) on landing, start gate, phone, sign-out dialog, dispatch, crew report and customer copy. |
| e2e "walkthrough (app | standalone)" | The walkthrough works by keyboard alone, makes no API request, and the standalone file makes no network request at all. |
| e2e "reflow-320" and "zoom-200" | Nothing extends past the viewport at 320 px or at 200% zoom on the landing and the workspace. |
| unit "evaluator findings in the report step" | Checklist item IDs are citable and nothing outside the job is; the item type and safety flag reach the prompt; a note containing closing tags and an instruction arrives escaped with exactly the system's tags; the prompt states a concrete rule; "will take 150kg" about a safety-relevant item is forced to uncertain unless a photo the writer was shown is cited, and claims about other items on the same job stand. |
| unit "findings from the live evaluations (prompts report-v4 and report-v5)" | An unshown photo gets a code-written line and nothing the model says about it stands as observed; an attribute with no known value is not written; the user turn ends with the citable IDs; an invented ID beside a real one is removed and the entry held as uncertain; a missing-photo entry must cite what lacks the photo. |
| unit "held-out findings: the safety link and conformity statements (prompt report-v6)" | A claim worded like the safety item is held with no checklist ID or the wrong one, and released by a shown photo; ordinary claims on the same job stand; the overlap rule's stated false positive and false negative behave as documented; conformity statements are held unless a cited note records a test. |
| unit "report draft checks" | Unknown IDs rejected; safety and hidden-quality claims moved to uncertain; observed needs a photo, claimed needs a note; the recorded draft follows the visitor's ticks, IDs and words; an embedded instruction stays content. |
| unit "live report call (mocked client, no network)" | The live request shape (notes and checklist as text, photos as base64 JPEG blocks, four at most), that the reservation is computed from a count of that same message, and that refusal, truncation, an unparsed reply and a lost reply are never a success. |
| unit "operator routes" (mocked SDK) | Both admin routes are absent without `ADMIN_TOKEN` and refuse a wrong token or a session; the eval route sends the live prompt, schema and token allowance and runs the live gate (an invented ID is in `raw` and rejected in `output`); a duplicate `run_id` reserves nothing; a reached cap returns 402 with no paid call; nothing but the ledger is written. |
| unit and e2e "pilot" (`worker/pilot.test.ts` with a mocked SDK, `e2e/pilot.spec.ts`) | Sign-in: wrong code, unknown workspace and a sample workspace get one refusal; rate limit; sign out. An empty workspace, one work order with caps and role checks. Tenant boundary between two pilots and between pilot and sample. The live draft sends the uploaded photos as images, is labeled with model and prompt version and never as recorded. Each reason live is off has its own sentence; no job is created when it is. The sample stays recorded with a key bound. |
| unit "ledger" | Concurrent reservations near the cap admit only what fits; a run ID never reserves twice; the kill switch and stale prices refuse. |
| API "revisions, approval and acknowledgement", "send back", "photo upload", "pilot interest" | Role checks; the immutability trigger; an edit after sign-off voids the acceptance; upload token expiry; metadata and size refusal; the pilot form's consent, private storage and both rate caps. |
| unit "assemble-job-report check script" | The dependency-free check script gives the same result as `checkDraft` on the committed examples. |

## By hand, not automated

A real phone, a real camera, Home Screen install, a screen reader, a printed page on paper, and any live model call. See `LIMITATIONS.md`.

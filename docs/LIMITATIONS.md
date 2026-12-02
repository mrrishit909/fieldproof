# Limitations

Stated plainly. Nothing below is hidden behind the sample.

## Fixture only

- **The report draft in the sample is not written by a model.** It is assembled from hand-written templates according to what the visitor ticked, the note they wrote (quoted, not understood) and the photos they attached. It cannot notice anything the templates do not anticipate. It is labeled "Recorded example, not a live analysis" on every screen that shows it.
- The day's 36 jobs, six technicians and sites are generated. Only FP-2262 has a checklist. The other 35 exist for the schedule and cannot be opened.
- The landing page record is a static sample, not read from the database.
- The "second photo's upload link is out of date" behaviour is forced in sample workspaces so the refresh can be seen.

## Written but never run

- **No live call with images has been made.** An operator evaluation has run text-only cases through the deployed, metered step (see below and `docs/API.md`). Image token counts, vision quality and the cost of a report with photos are unverified against the real API.
- **Nothing is deployed.** `scripts/deploy.sh` has been syntax-checked, never executed. There is no production D1 database, no public URL and no remote migration history.
- The CI workflow is in the repository; this document does not claim a result for it.

## Not tested

- **No real phone.** Offline behaviour, the service worker and IndexedDB were tested in Playwright's Chromium and WebKit on a Mac. iOS Safari storage eviction, Home Screen install and resume after the app is backgrounded are untested.
- **No real camera.** Capture was tested with Chromium's fake media stream. The file-picker route was tested with generated images.
- No screen reader session, no real printer, no slow or lossy real network.
- Lighthouse figures are lab measurements against a local server.
- The word list that sends safety claims to "uncertain" is a floor. It over-catches ("key safe", "hidden fixing") and misses phrasing such as "will take 150 kg". It is not being grown. Two rules beside it do not read words: claimed work about a safety-relevant checklist item with no photo cited is held as uncertain, and on a job that has such an item, so is a photo-less claim that names no checklist item. What is still caught only by the word list: such a phrase under observed evidence with a shown photo cited, and any job where no item is marked safety-relevant.
- The first live evaluation (12 development cases, text only, prompt `report-v3`) did not clear its gates: Haiku left out or misplaced the line for most photos it was not shown, and both models once cited an ID that existed only inside forged text in a note. Prompt `report-v4` and the gate changes above answer those findings; they have been checked by replaying the new gate over the recorded outputs, not by a new live run. Vision has not been evaluated at all: no image has been sent to a model.
- An entry that cites an invented ID beside a real one is no longer dropped: it is kept under "uncertain" without the invented ID and with a note saying so. An entry whose every reference is invented is still rejected and shown to the reviewer under "Rejected by code".
- More than four selected photos: the fifth onward is not shown to the model. Each gets a code-written line saying it exists and was not examined, and nothing the model says about it can stand as observed evidence.
- Which checklist items are safety-relevant is a flag on the item. In the sample one item carries it; there is no screen to set it.

## Missing

- Pilot sign-in. There is no way to create a non-demo workspace through the product.
- Creating or editing work orders, checklists, schedules or members.
- Deleting a photo or a note, or undoing a checklist action.
- Branded reports, email or SMS delivery of the customer link, billing.
- A retention job. Demo workspaces are swept after 24 hours on the next demo start; pilot data is deleted by hand (see `DEPLOYMENT.md`).
- Photos live in D1 as chunks. One active crew fills a 500 MB database in weeks (`evidence/scale.md`).
- The pilot-interest rate cap identifies a visitor by a hash of the connecting IP address, which is coarse.
- Sync is foreground only. If the technician never reopens the app, unsent work stays on the phone, and a browser may evict it.
- Conflict handling keeps one pending conflict per checklist item; a third differing edit replaces the second.

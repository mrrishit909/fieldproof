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
- The word list that sends safety claims to "uncertain" is a floor. It over-catches ("key safe", "hidden fixing") and misses phrasing such as "will take 150 kg". It is not being grown.
- Conformity and fitness-for-use statements (conforms, meets a requirement, passed, approved, fit or ready for use) are held unless a cited note records an inspection or test. This is a closed set of statement forms, so a new way of saying "it is fine to use" can get past it; and "a note records a test" is decided by the note containing a word such as "test" or "inspection", which a note can do without describing a real test.
- Which claims are about the safety-relevant checklist item is decided by code, not by the model naming the item: by the entry's references, or by word overlap between the claim and the item's label. The overlap rule is checkable but crude. It holds too much when one sentence merges ordinary and safety-item work (the whole entry is held), and when a safety item's label is made of everyday words. It holds too little when the claim describes the work in words the label does not use ("gunned the mastic" against a label "Apply sealant bead"), or in another language. On the twelve development cases, replayed, it left no safety-item claim standing and held no purely ordinary claim; it held two merged entries. That is a replay on cases the rule was written against, not a measurement on new ones.
- Live evaluations so far: three development runs and one held-out run, text only. The held-out run found that a claim about the safety item could stand when the model did not cite that item, and that a compliance statement was stopped only by the word list. Prompt `report-v6` and the two rules above answer those findings. The gate change was checked by replaying it over recorded development outputs. **The prompt change has not been measured at all**, and cannot be until a re-run on cases that were not used to write it. Vision has not been evaluated: no image has been sent to a model.
- An entry that cites an invented ID beside a real one is no longer dropped: it is kept under "uncertain" without the invented ID and with a note saying so. An entry whose every reference is invented is still rejected and shown to the reviewer under "Rejected by code".
- More than four selected photos: the fifth onward is not shown to the model. Each gets a code-written line saying it exists and was not examined, and nothing the model says about it can stand as observed evidence.
- Which checklist items are safety-relevant is a flag on the item. In the sample one item carries it; there is no screen to set it.

## The pilot path, as built

- A pilot workspace has exactly two people, a supervisor and a technician, created by the operator. Nobody can be added, renamed or removed through the product, and a lost invite code has to be replaced by hand.
- A pilot can create work orders (task, site, contact, technician, up to 20 checklist lines with a kind and a safety flag; 50 orders per workspace). A work order cannot be edited or deleted once created, and neither can a checklist line.
- The technician screen shows one job: the newest work order assigned to them. Earlier jobs stay readable at `/report/FP-<number>` but cannot be reopened on the phone.
- A live draft sends at most four photos. No live draft with real photographs has been evaluated; vision quality is unknown.
- When live drafting is off, a pilot cannot draft at all. There is no recorded fallback, by decision.
- Work order times are taken from the browser's clock when the order is created; there is no scheduling.
- The wording rule that links a claim to a safety-relevant line also holds claims that merely mention the same object (a second loose bracket on a job whose safety line is "Refix bracket"). They appear under "uncertain" with the reason; the supervisor can move them back by citing a photo.

## Missing

- Self-serve sign-up, password reset, member management.
- Editing or deleting work orders and checklists; schedules.
- Deleting a photo or a note, or undoing a checklist action.
- Branded reports, email or SMS delivery of the customer link, billing.
- A retention job. Demo workspaces are swept after 24 hours on the next demo start; pilot data is deleted by hand (see `DEPLOYMENT.md`).
- Photos live in D1 as chunks. One active crew fills a 500 MB database in weeks (`evidence/scale.md`).
- The pilot-interest rate cap identifies a visitor by a hash of the connecting IP address, which is coarse.
- Sync is foreground only. If the technician never reopens the app, unsent work stays on the phone, and a browser may evict it.
- Conflict handling keeps one pending conflict per checklist item; a third differing edit replaces the second.

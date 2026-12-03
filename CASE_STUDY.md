# FieldProof: case study (draft)

**Live URL:** https://fieldproof.mrrishit909.workers.dev. **Live model:** claude-sonnet-5-5, about $0.010 to $0.014 per report draft. Nothing here is from a customer: there are none.

## The buyer decision

The owner of a small maintenance company invoices only after the customer accepts the work. The decision FieldProof serves is: **can this job be closed, with proof the customer accepts, before the technician leaves the site?** That breaks into four questions the screens answer in words: is this action still only on the phone, does the office have it exactly once, what is the report allowed to claim, and which exact text did the customer accept.

## One technical tradeoff: no background sync

iOS Safari has no Background Sync, and a Safari tab's storage can be evicted after seven days without a visit. A native wrapper would fix both and cost an app-store release per platform. The build stays a web app and takes the consequence openly:

- Every action is written to IndexedDB first, under an ID made on the phone, and the banner says "Saved on this device" with a count until the office confirms it.
- Sync runs only while the app is open (on open, on reconnect, when the page becomes visible, on "Sync now"), so the server must tolerate any amount of resending. The mutation ID is a primary key; a resend returns the first result and is counted.
- Sign-out is guarded when work is pending, and the app asks to be added to the Home Screen.

What this does not solve: a technician who never reopens the app. That risk is stated in `docs/LIMITATIONS.md`, and a real-device pilot is what would show whether it forces a native wrapper.

A second, smaller one: the report writer proposes and code disposes. A draft entry that cites a note or photo ID not on the job is rejected, and any statement about safety or hidden quality is moved to "uncertain" by a word list. The list is crude: it over-catches and misses phrasing, so it is kept as a floor and backed by a rule that does not read words at all (claimed work about a safety-relevant checklist item with no photo cited is held as uncertain). Over-caution was chosen because a missed safety claim on a customer-facing report is worse.

## Measured results

All from this repository on a development Mac, 2026-11-29. Lab only.

| Measure | Result | Source |
|---|---|---|
| Unit and API tests | 81 passing | `npm test` |
| End-to-end tests | 38 passing, 7 skipped by design (Chromium, WebKit, Chromium with a fake camera) | `npm run e2e` |
| Named acceptance cases (one copy per action on reconnect; report waits for uploads; customer link exposes only the approved job) | pass in Chromium and WebKit | `docs/TESTING.md` |
| Lighthouse, mobile, landing | performance 97, accessibility 100, LCP 2.3 s, CLS 0.004 | `evidence/lighthouse.md` |
| Lighthouse, mobile, phone workspace | performance 98 (74 before a layout-shift fix), accessibility 100, LCP 2.2 s, CLS 0.001 (0.987 before) | `evidence/lighthouse.md` |
| axe, including 7:1 contrast and target size | 0 violations on the scanned screens | e2e accessibility test |
| Stored photo from a multi-megabyte JPEG with Exif | under 300 KB, no Exif segment | e2e photo test |
| Hot queries at about 10,000 rows per table, local SQLite | 1 to 40 microseconds median | `evidence/scale.md` |
| Printable customer copy | 3 pages on Letter and on A4, heading repeated on each | `evidence/customer-copy-*.pdf` |
| Held-out evaluation, 8 synthetic cases, Sonnet 5.5, text only | 0 critical failures and 0 invented IDs in what a user sees; 2 of 44 items omitted; median cost $0.0103 (target $0.01); one compliance claim was stopped only by the word list | `five-builds` evaluation records |
| Live pilot journey on the deployed site | work order, phone capture with two drawn photos sent as images, draft, approval, customer acceptance; the draft stated nothing as done and held the safety item as uncertain ($0.013) | 2026-12-03 |
| Model spend, all development, evaluation and live runs | $0.47 | production ledger |

Not measured: anything on a real phone, any real user, and model accuracy on real photographs (the evaluation sent no images).

## What a pilot would have to show

Whether technicians finish the checklist on site, whether supervisors approve from a phone, whether customers open and accept the link, and how often unsent work is lost on iOS. The price (79 USD a month per crew) is a hypothesis and is labeled as one on `/pricing`.

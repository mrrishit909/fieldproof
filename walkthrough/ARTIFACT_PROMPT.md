# Prompt to recreate the FieldProof walkthrough as a Claude.ai Artifact

Paste the text below into Claude.ai. It describes `walkthrough/standalone.html` (built by `npm run walkthrough` from `public/walkthrough/`). The result should be one HTML file with inline CSS and JavaScript, no external requests, no storage and no API calls.

---

Build a single self-contained HTML artifact called "FieldProof walkthrough: one door, from no signal to an accepted report". It is a simulation that runs entirely in the page. Plain HTML, CSS and vanilla JavaScript; no libraries, no network requests, no localStorage. Build every DOM node with `createElement` and `textContent`, never `innerHTML`.

Subject: one fictional maintenance job, replacing the hardware on door D-14. The page answers "Can this job be closed, with proof the customer accepts?" in four numbered sections, each a white panel with a 2 px dark border on a pale ground.

Look: text and rules #0B2545, structure and "synchronized" #0B4F8A, "saved on this device" and primary actions #FFB000, ground #E8EFF6, failure #8A2A0B, white panels. Headings in a condensed uppercase face (fallback Arial Narrow), body in Verdana or the system sans. Every control at least 48 px high. Focus: 3 px dark outline plus a 7 px amber ring. Every state is also written as a word, never colour alone. Respect `prefers-reduced-motion` by removing all transitions.

State: `signal` (true), `phone` (list of actions with `id`, `key`, `label`, `ref`, `synced`), `office` (list), `repeats` (0), `approved`, `accepted`, `rev` (1), `voided`.

Section 1, "Capture on site, with or without signal". A switch (`role="switch"`) labelled "Phone has signal". A banner that reads "Synchronized. 0 items waiting." on blue, or "Saved on this device. N items waiting. No signal." on amber. Five buttons, one per action: a tick (old lever set removed, new set fitted), photo P-02 (after, corridor side), photo P-03 (after, latch edge), note N-02 ("New latch and lever set fitted. Door latches by itself."), and a key handover. Pressing one appends the action to the phone list with a new ID m-001, m-002 and so on, disables that button, and if there is signal, synchronizes. Two lists side by side: "On this phone" (ID, label, chip "Saved on this device" or "Synchronized") and "At the office" (ID, label, chip "Recorded once"), then a line "Office has N actions. Repeat sends ignored: R."

Synchronizing sends every unsynced phone action to the office. The office rule is the point of the page: it keeps one copy per ID; if an ID arrives again it adds one to `repeats` and changes nothing else.

Section 2, "A weak signal sends things twice". One button, "Send everything again (the reply was lost)", which sends every phone action to the office again. The office count must not change; `repeats` goes up.

Section 3, "What the report is allowed to say". Five fixed draft lines, each with a section chip, text, citation chips and a verdict chip computed in code from what the office currently has (N-01 and P-01 always exist): "New latch and lever set fitted." cites N-02; "After fitting, the lever sits level." cites P-02; "The latch faceplate sits flush with the door edge." cites P-03; "The new lock case is fire rated and safely fixed inside the door." cites P-02 and is a safety claim; "The strike plate is aligned on the frame." cites P-09, which never exists. Verdicts: if any cited ID is not at the office, "Rejected" with "Cites X, which the office does not have."; otherwise if it is the safety claim, "Moved to uncertain" with "A photo cannot certify hidden repair quality or safety."; otherwise "Stands".

Section 4, "Approve, accept, and what an edit does". "Supervisor: approve revision N" is disabled, with the reason shown in a sentence, until all five actions are at the office. Then "Customer: accept this revision" records acceptance "for revision N only". "Supervisor: edit the report after sign-off" increments the revision, clears approval and acceptance, and shows: "Revision N is a new draft. Revision N-1 is kept unchanged, its approval is superseded and the customer's acceptance of it no longer applies." "Start again" resets everything.

Accessibility: a skip link, one `h1`, an `aria-live="polite"` status region that announces each change in a sentence, native buttons throughout, focus moved to the next sensible button after approve, accept and edit. State near the top that the data is fictional, nothing is sent and no model is called.

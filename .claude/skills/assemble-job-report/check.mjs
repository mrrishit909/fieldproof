#!/usr/bin/env node
// Dependency-free checker for a job report draft. It mirrors checkDraft in worker/report.ts so the skill works with
// nothing installed; worker/skill.test.ts fails if the two ever disagree on the committed examples.
// Usage: node check.mjs <input.json> <draft.json>     Exit 0: clean. 1: entries rejected or moved. 2: unreadable input.
import { readFileSync } from "node:fs";

const CERTIFIES = /\b(safe|safely|safety|fire[- ]?rat\w*|fire[- ]?safe\w*|certif\w*|complian\w*|complies|guarantee\w*|to (code|standard)|regulation\w*|structural\w*|hidden|concealed|inside the (door|wall|frame|lock))\b/i;
const SECTIONS = [["claimed", "claimed_work"], ["observed", "observed_evidence"], ["uncertain", "uncertain"], ["missing", "missing_photos"]];

// Conformity and fitness-for-use statement forms, and what counts as a note recording a test (same as worker/report.ts).
const CONFORMS = /\b(conform\w*|in (accordance|line|keeping) with|(meets?|met|satisf\w+) (the |all |its |every )?(\w+ ){0,3}(requirement|standard|spec|regulation|code)\w*|pass(es|ed)? (the |its |a |an |all )?(\w+ ){0,3}(test|inspection|check)\w*|approved|fit for (use|purpose|service)|(ready|ok|okay|fine|good|cleared) (to|for) (re-?open\w*|use|occupy|occupation|operat\w*|service)|back in (service|use))\b/i;
const RECORDS_A_TEST = /\b(inspect\w*|re-?test\w*|test\w*|commission\w*)\b/i;
const STOP = new Set("the and for was were with its own all new old out not has had are been this that from into each both any per via off one two but then than only also very more some such over under after before work works note notes photo photos done site job technician reports reported states stated customer item items checklist".split(" "));
const words = (s) => [...new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];
const same = (a, b) => {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 4 && short.endsWith("y") && long.startsWith(short.slice(0, -1) + "i")) return true;   // apply, applied
  return long.startsWith(short) && (short.length >= 4 || /^(s|es|ed|ted|ing|ting)$/.test(long.slice(short.length)));
};
const sharedWith = (clause, label) => label.filter((w) => clause.some((c) => same(c, w)));
// A claim reads as work on a safety-relevant item when a clause shares two subject words with its label (or one that
// no other work item has) and no ordinary work item matches that clause better.
function readsAsSafetyItem(text, refs, work) {
  for (const clause of text.split(/[.;,()]+/).map(words).filter((c) => c.length)) for (const s of work.filter((x) => x.safety)) {
    const hit = sharedWith(clause, s.words);
    const telling = hit.length >= 2 || (hit.length === 1 && !work.some((o) => o.id !== s.id && !o.safety && o.words.some((w) => same(w, hit[0]))));
    if (!telling) continue;
    const beaten = work.some((o) => { if (o.safety) return false; const n = sharedWith(clause, o.words).length; return n > hit.length || (n === hit.length && refs.includes(o.id)); });
    if (!beaten) return s;
  }
  return null;
}
const itemId = (n) => `C-${String(n).padStart(2, "0")}`;
const LISTED_BY_CODE = "Listed by the system, not written by the report writer.";

export function check(input, draft) {
  const notes = new Set((input.notes ?? []).map((n) => n.id)), photos = new Set((input.photos ?? []).map((p) => p.id));
  const items = new Set((input.checklist ?? []).map((c) => itemId(c.n)));
  // A photo counts as shown to the writer only if the input describes what is visible in it.
  const shown = new Set((input.photos ?? []).filter((p) => typeof p.description === "string" && p.description.trim()).map((p) => p.id));
  // A reference concerns a safety-relevant checklist item if it is that item's ID or a note attached to that item.
  const safeN = new Set((input.checklist ?? []).filter((c) => c.safety).map((c) => c.n));
  const safety = new Set([...[...safeN].map(itemId), ...(input.notes ?? []).filter((n) => safeN.has(n.item_n)).map((n) => n.id)]);
  const work = (input.checklist ?? []).filter((c) => c.type !== "photo").map((c) => ({ id: itemId(c.n), label: c.label ?? "", words: words(c.label ?? ""), safety: !!c.safety }));
  const noteText = new Map((input.notes ?? []).map((n) => [n.id, n.text ?? ""]));
  const sections = { claimed: [], observed: [], uncertain: [], missing: [] }, rejected = [];
  let moved = 0;
  for (const [section, key] of SECTIONS) for (const e of draft[key] ?? []) {
    if (typeof e?.text !== "string" || !e.text.trim() || !Array.isArray(e.refs) || !e.refs.length) { rejected.push({ section, text: String(e?.text ?? ""), refs: [], reason: "Every entry needs text and at least one reference." }); continue; }
    const all = [...new Set(e.refs)], refs = all.filter((r) => notes.has(r) || photos.has(r) || items.has(r)), unknown = all.filter((r) => !refs.includes(r));
    const which = `${unknown.join(", ")}, which ${unknown.length === 1 ? "is" : "are"} not a note, selected photo or checklist item on this job`;
    if (!refs.length) { rejected.push({ section, text: e.text, refs: all, reason: `Cites ${which}.` }); continue; }
    const hasPhoto = refs.some((r) => photos.has(r)), hasNote = refs.some((r) => notes.has(r)), hasItem = refs.some((r) => items.has(r)), seenPhoto = refs.some((r) => shown.has(r));
    const worded = section === "claimed" ? readsAsSafetyItem(e.text, refs, work) : null;
    const flag = unknown.length ? `Also cited ${which}. That reference was removed, so this is held as uncertain.`
      : section === "uncertain" ? null
      : section === "missing" ? (hasNote || hasItem ? null : "A missing-photo entry must cite the note or checklist item that lacks a photo, not only a photo.")
      : CERTIFIES.test(e.text) ? "A photo or note cannot certify hidden repair quality or safety."
      : section === "claimed" && CONFORMS.test(e.text) && !refs.some((r) => RECORDS_A_TEST.test(noteText.get(r) ?? "")) ? "A statement that something conforms, passed, is approved or is fit or ready for use is not claimed work unless a note it cites records the inspection or test that showed it."
      : section === "claimed" && !seenPhoto && refs.some((r) => safety.has(r)) ? "This concerns a safety-relevant checklist item and rests on a note alone. It needs a photo the report writer was shown, or an inspection, before it can be stated as done."
      : section === "claimed" && !seenPhoto && worded ? `Its wording matches safety-relevant checklist item ${worded.id} ("${worded.label}") and it rests on a note alone. It needs a photo the report writer was shown, or an inspection, before it can be stated as done.`
      : section === "observed" && !hasPhoto ? "No photo is cited, so this is not visual evidence."
      : section === "observed" && !seenPhoto ? "The report writer was not shown the photo cited here, so this is not something it saw."
      : section === "claimed" && !hasNote ? "No technician note is cited for this claim."
      : null;
    if (flag) { moved++; sections.uncertain.push({ text: e.text, refs, flag }); }
    else sections[section].push({ text: e.text, refs, ...(typeof e.flag === "string" ? { flag: e.flag } : {}) });
  }
  // One line per photo with no description, written here so it never depends on the writer.
  for (const p of (input.photos ?? []).filter((x) => !shown.has(x.id))) {
    if (sections.observed.some((e) => e.flag === LISTED_BY_CODE && e.refs.includes(p.id))) continue;
    sections.observed.push({ text: `A photo was taken for "${p.label ?? ""}". The report writer was not shown it, so it is not described here.`, refs: [p.id, itemId(p.item_n ?? 0)], flag: LISTED_BY_CODE });
  }
  return { sections, rejected, moved };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const [inputPath, draftPath] = process.argv.slice(2);
  if (!inputPath || !draftPath) { console.error("usage: node check.mjs <input.json> <draft.json>"); process.exit(2); }
  let input, draft;
  try { input = JSON.parse(readFileSync(inputPath, "utf8")); draft = JSON.parse(readFileSync(draftPath, "utf8")); }
  catch (e) { console.error(`could not read the files: ${e.message}`); process.exit(2); }
  const open = (input.checklist ?? []).filter((c) => c.state === "todo" || c.state === "open");
  const r = check(input, draft);
  const stand = Object.values(r.sections).flat().filter((e) => !e.flag || e.flag === LISTED_BY_CODE).length;
  console.log(`${stand} entries stand, ${r.moved} moved to uncertain, ${r.rejected.length} rejected.`);
  for (const e of r.rejected) console.log(`REJECTED (${e.section}): "${e.text}" ${e.reason}`);
  for (const e of r.sections.observed.filter((x) => x.flag === LISTED_BY_CODE)) console.log(`ADDED BY THE CHECKER: "${e.text}"`);
  for (const e of r.sections.uncertain.filter((x) => x.flag)) console.log(`MOVED TO UNCERTAIN: "${e.text}" ${e.flag}`);
  for (const c of open) console.log(`CHECKLIST OPEN: item ${c.n}, ${c.label}. The report cannot be finished until it is done or raised as a follow-up.`);
  process.exit(r.rejected.length || r.moved || open.length ? 1 : 0);
}

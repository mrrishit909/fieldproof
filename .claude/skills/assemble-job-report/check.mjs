#!/usr/bin/env node
// Dependency-free checker for a job report draft. It mirrors checkDraft in worker/report.ts so the skill works with
// nothing installed; worker/skill.test.ts fails if the two ever disagree on the committed examples.
// Usage: node check.mjs <input.json> <draft.json>     Exit 0: clean. 1: entries rejected or moved. 2: unreadable input.
import { readFileSync } from "node:fs";

const CERTIFIES = /\b(safe|safely|safety|fire[- ]?rat\w*|fire[- ]?safe\w*|certif\w*|complian\w*|complies|guarantee\w*|to (code|standard)|regulation\w*|structural\w*|hidden|concealed|inside the (door|wall|frame|lock))\b/i;
const SECTIONS = [["claimed", "claimed_work"], ["observed", "observed_evidence"], ["uncertain", "uncertain"], ["missing", "missing_photos"]];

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
  const sections = { claimed: [], observed: [], uncertain: [], missing: [] }, rejected = [];
  let moved = 0;
  for (const [section, key] of SECTIONS) for (const e of draft[key] ?? []) {
    if (typeof e?.text !== "string" || !e.text.trim() || !Array.isArray(e.refs) || !e.refs.length) { rejected.push({ section, text: String(e?.text ?? ""), refs: [], reason: "Every entry needs text and at least one reference." }); continue; }
    const all = [...new Set(e.refs)], refs = all.filter((r) => notes.has(r) || photos.has(r) || items.has(r)), unknown = all.filter((r) => !refs.includes(r));
    const which = `${unknown.join(", ")}, which ${unknown.length === 1 ? "is" : "are"} not a note, selected photo or checklist item on this job`;
    if (!refs.length) { rejected.push({ section, text: e.text, refs: all, reason: `Cites ${which}.` }); continue; }
    const hasPhoto = refs.some((r) => photos.has(r)), hasNote = refs.some((r) => notes.has(r)), hasItem = refs.some((r) => items.has(r));
    const flag = unknown.length ? `Also cited ${which}. That reference was removed, so this is held as uncertain.`
      : section === "uncertain" ? null
      : section === "missing" ? (hasNote || hasItem ? null : "A missing-photo entry must cite the note or checklist item that lacks a photo, not only a photo.")
      : CERTIFIES.test(e.text) ? "A photo or note cannot certify hidden repair quality or safety."
      : section === "claimed" && !hasPhoto && refs.some((r) => safety.has(r)) ? "This concerns a safety-relevant checklist item and rests on a note alone. It needs a photo or an inspection before it can be stated as done."
      : section === "claimed" && !hasPhoto && !hasItem && safety.size > 0 ? "This job has a safety-relevant checklist item, and this claim neither names the checklist item it is about nor cites a photo. Until it does, it is held as uncertain."
      : section === "observed" && !hasPhoto ? "No photo is cited, so this is not visual evidence."
      : section === "observed" && !refs.some((r) => shown.has(r)) ? "The report writer was not shown the photo cited here, so this is not something it saw."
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

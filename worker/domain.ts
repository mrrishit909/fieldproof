// Demo seed, the job view, device sync (at most once per mutation ID), report revisions and the report job.
// Every query here is scoped by workspace_id.
import { z } from "zod";
import recorded from "../fixtures/recorded-report.json";
import { ITEMS, LIVE_JOB, MEMBERS, SEED_NOTE, SEED_PHOTO, doorSvg, workOrders } from "./fixture";
import { sha256Hex, type d1 } from "./lib";
import { PaidCallRefused, meteredClaude } from "./meter";
import { Draft, MAX_LIVE_IMAGES, PROMPT_VERSION, assembleRecorded, reportCall, validateDraft, type Rejected, type ReportInput, type Sections, type Template } from "./report";

export type Sql = ReturnType<typeof d1>;
export type Role = "technician" | "supervisor" | "dispatcher";
export const RECORDED_LABEL = recorded.label;
export const DEFAULT_MODEL = "claude-haiku-5-5";
const LIVE_TIMEOUT_MS = 90_000;
const CHUNK = 100_000;
const iso = () => new Date().toISOString();

// Every table that holds workspace rows, in an order that is safe to delete in.
const WS_TABLES = ["audit_events", "share_links", "acknowledgements", "revisions", "jobs", "photo_chunks", "photos", "notes", "mutations", "work_items", "work_orders", "members"];

export async function wipeWorkspace(db: Sql, ws: string, andWorkspace = false) {
  for (const t of WS_TABLES) await db.run(`DELETE FROM ${t} WHERE workspace_id = ?`, ws);
  if (andWorkspace) await db.run("DELETE FROM workspaces WHERE id = ?", ws);
}

// Restores the committed synthetic day. Safe to run again; refuses anything that is not a demo workspace.
export async function seedDemo(db: Sql, ws: string): Promise<Record<string, number>> {
  const w = await db.first<{ kind: string }>("SELECT kind FROM workspaces WHERE id = ?", ws);
  if (w?.kind !== "demo") throw new Error("seed refused: not a demo workspace");
  await wipeWorkspace(db, ws);
  // One statement per table: rows travel as a single JSON parameter (D1 allows 100 bound parameters per statement).
  const load = (table: string, cols: string[], rows: object[]) => db.run(
    `INSERT INTO ${table} (workspace_id, ${cols.join(", ")}) SELECT ?1, ${cols.map((c) => `json_extract(value, '$.${c}')`).join(", ")} FROM json_each(?2)`,
    ws, JSON.stringify(rows));
  const t = "2026-11-29T10:30:00.000Z";
  const n = {
    members: await load("members", ["id", "display_name", "role"], MEMBERS),
    work_orders: await load("work_orders", ["id", "technician_id", "task", "site", "contact", "start_min", "end_min", "status"], workOrders()),
    work_items: await load("work_items", ["job_id", "n", "type", "label", "why", "state", "value", "sig", "mutation_id", "safety"],
      ITEMS.map((i) => ({ ...i, job_id: LIVE_JOB, value: i.value ? JSON.stringify(i.value) : null, safety: i.safety ? 1 : 0 }))),
    mutations: await load("mutations", ["id", "device_id", "job_id", "item_n", "kind", "payload", "base_version", "received_at", "result"], [
      { id: "seed-m-001", device_id: "seed-device", job_id: LIVE_JOB, item_n: 1, kind: "tick", payload: "{}", base_version: 1, received_at: t, result: "applied" },
      { id: "seed-m-002", device_id: "seed-device", job_id: LIVE_JOB, item_n: 2, kind: "photo", payload: "{}", base_version: 1, received_at: t, result: "applied" }]),
    notes: await load("notes", ["id", "job_id", "item_n", "text", "mutation_id", "created_at"], [{ ...SEED_NOTE, job_id: LIVE_JOB, created_at: t }]),
  };
  // The seeded "before" image is the original drawing itself, stored through the same chunk table as an upload.
  const svg = new TextEncoder().encode(doorSvg("before"));
  await db.run("INSERT INTO photos (workspace_id, id, job_id, item_n, label, mutation_id, status, mime, bytes, sha256, created_at, uploaded_at) VALUES (?,?,?,?,?,?, 'uploaded', 'image/svg+xml', ?, ?, ?, ?)",
    ws, SEED_PHOTO.id, LIVE_JOB, SEED_PHOTO.item_n, SEED_PHOTO.label, SEED_PHOTO.mutation_id, svg.length, await sha256Hex(doorSvg("before")), t, t);
  await db.run("INSERT INTO photo_chunks (workspace_id, photo_id, seq, data) VALUES (?,?,0,?)", ws, SEED_PHOTO.id, svg);
  return { ...n, photos: 1 };
}

/* ---------- the job view ---------- */

type ItemRow = { n: number; type: string; label: string; why: string | null; safety: number; state: string; value: string | null; sig: string | null; mutation_id: string | null; version: number; conflict: string | null };
export type ItemValue = { photo_id?: string; note_id?: string; text?: string; received_by?: string; reason?: string };
export type Conflict = { mutation_id: string; device_id: string; kind: string; state: string; value: ItemValue; sig: string; at: string };
const parse = <T,>(s: string | null): T | null => (s ? JSON.parse(s) as T : null);

// What a person reads for an item's value.
export function valueText(v: ItemValue | null): string | null {
  if (!v) return null;
  return v.text ?? (v.received_by ? `Received by ${v.received_by}` : v.reason ? `Follow-up: ${v.reason}` : v.photo_id ? `Photo ${v.photo_id}` : v.note_id ? `Note ${v.note_id}` : null);
}

const items = async (db: Sql, ws: string, job: string) =>
  (await db.all<ItemRow>("SELECT n, type, label, why, safety, state, value, sig, mutation_id, version, conflict FROM work_items WHERE workspace_id = ? AND job_id = ? ORDER BY n", ws, job))
    .map((r) => ({ n: r.n, type: r.type, label: r.label, why: r.why, safety: r.safety === 1, state: r.state, version: r.version, mutation_id: r.mutation_id, sig: r.sig,
      value: parse<ItemValue>(r.value), conflict: parse<Conflict>(r.conflict) }));

type RevRow = { rev: number; content: string; source: string; created_by: string; created_at: string; source_version: number; status: string; approved_by: string | null; approved_at: string | null; returned_by: string | null; returned_at: string | null; return_note: string | null };

export async function jobView(db: Sql, ws: string, id: string) {
  const o = await db.first<{ id: string; technician_id: string; task: string; site: string; contact: string | null; start_min: number; end_min: number; status: string; data_version: number; technician: string }>(
    `SELECT o.id, o.technician_id, o.task, o.site, o.contact, o.start_min, o.end_min, o.status, o.data_version, m.display_name AS technician
     FROM work_orders o JOIN members m ON m.workspace_id = o.workspace_id AND m.id = o.technician_id WHERE o.workspace_id = ? AND o.id = ?`, ws, id);
  if (!o) return null;
  const its = await items(db, ws, id);
  const office = await db.first<{ actions: number; repeats: number }>("SELECT COUNT(*) AS actions, COALESCE(SUM(repeats), 0) AS repeats FROM mutations WHERE workspace_id = ? AND job_id = ? AND result != 'rejected'", ws, id);
  const latest = await db.first<{ rev: number; status: string; source_version: number; return_note: string | null; returned_at: string | null }>("SELECT rev, status, source_version, return_note, returned_at FROM revisions WHERE workspace_id = ? AND job_id = ? ORDER BY rev DESC LIMIT 1", ws, id);
  const job = await db.first<Job>("SELECT id, kind, status, mode, input, error, result, created_at, updated_at FROM jobs WHERE workspace_id = ? AND json_extract(input, '$.job_id') = ? ORDER BY created_at DESC LIMIT 1", ws, id);
  return {
    ...o, status: its.length ? liveStatus(its, latest?.status) : o.status,
    items: its,
    notes: await db.all<{ id: string; item_n: number; text: string }>("SELECT id, item_n, text FROM notes WHERE workspace_id = ? AND job_id = ? ORDER BY id", ws, id),
    photos: await db.all<{ id: string; item_n: number; label: string; status: string; bytes: number | null; mime: string | null }>("SELECT id, item_n, label, status, bytes, mime FROM photos WHERE workspace_id = ? AND job_id = ? ORDER BY id", ws, id),
    office: { actions: office?.actions ?? 0, repeats: office?.repeats ?? 0 },
    report: latest ? { rev: latest.rev, status: latest.status, stale: latest.source_version !== o.data_version, returned: latest.returned_at ? latest.return_note ?? "" : null } : null,
    report_job: job,
  };
}
export type JobView = NonNullable<Awaited<ReturnType<typeof jobView>>>;

const liveStatus = (its: { state: string }[], rev?: string) =>
  rev === "approved" ? "Report approved" : rev ? "Awaiting review" : its.some((i) => i.state === "followup") ? "Follow-up raised" : "On site";

export async function listOrders(db: Sql, ws: string) {
  const rows = await db.all<{ id: string; technician_id: string; technician: string; task: string; site: string; contact: string | null; start_min: number; end_min: number; status: string }>(
    `SELECT o.id, o.technician_id, m.display_name AS technician, o.task, o.site, o.contact, o.start_min, o.end_min, o.status
     FROM work_orders o JOIN members m ON m.workspace_id = o.workspace_id AND m.id = o.technician_id WHERE o.workspace_id = ? ORDER BY o.start_min, o.id LIMIT 200`, ws);
  // Orders with a checklist get their status from what actually happened, not from the seed.
  const live = await db.all<{ job_id: string }>("SELECT DISTINCT job_id FROM work_items WHERE workspace_id = ?", ws);
  for (const l of live) {
    const v = await jobView(db, ws, l.job_id), row = rows.find((r) => r.id === l.job_id);
    if (v && row) Object.assign(row, { status: v.status, live: true, office_actions: v.office.actions });
  }
  return rows as (typeof rows[number] & { live?: boolean; office_actions?: number })[];
}

// One work order with its checklist, numbered after the workspace's last one. Returns null if the number was taken
// by a request made at the same moment (the caller answers 409 and nothing is half-written).
export async function createOrder(db: Sql, ws: string, o: { task: string; site: string; contact?: string; technician_id: string; start_min?: number; items: { label: string; type: string; safety: boolean }[] }): Promise<string | null> {
  const last = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM work_orders WHERE workspace_id = ?", ws);
  const id = `FP-${1001 + (last?.n ?? 0)}`, d = new Date();
  const start = o.start_min ?? d.getUTCHours() * 60 + d.getUTCMinutes();
  const made = await db.run("INSERT OR IGNORE INTO work_orders (workspace_id, id, technician_id, task, site, contact, start_min, end_min, status) VALUES (?,?,?,?,?,?,?,?, 'On site')",
    ws, id, o.technician_id, o.task, o.site, o.contact || null, start, Math.min(start + 90, 1439));
  if (made !== 1) return null;
  await db.run(`INSERT INTO work_items (workspace_id, job_id, n, type, label, state, safety)
    SELECT ?1, ?2, key + 1, json_extract(value, '$.type'), json_extract(value, '$.label'), 'todo', json_extract(value, '$.safety') FROM json_each(?3)`,
    ws, id, JSON.stringify(o.items.map((i) => ({ ...i, safety: i.safety ? 1 : 0 }))));
  return id;
}

/* ---------- device sync ---------- */

const Key = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const base = { id: Key, job_id: z.string().max(16), item_n: z.number().int().min(1).max(99), base_version: z.number().int().min(1), client_at: z.string().max(40).optional() };
export const Mutation = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("tick") }),
  z.object({ ...base, kind: z.literal("photo"), bytes: z.number().int().min(1).max(300_000) }),
  z.object({ ...base, kind: z.literal("note"), text: z.string().trim().min(1).max(600) }),
  z.object({ ...base, kind: z.literal("handover"), received_by: z.string().trim().min(1).max(80) }),
  z.object({ ...base, kind: z.literal("followup"), reason: z.string().trim().min(1).max(200) }),
]);
export type Mutation = z.infer<typeof Mutation>;
export type SyncResult = { id: string; result: "applied" | "conflict" | "rejected"; duplicate: boolean; detail: string | null; photo_id?: string; note_id?: string };

const ITEM_TYPE: Record<string, string | null> = { tick: "tick", photo: "photo", note: "note", handover: "hand", followup: null };
const pad = (n: number) => String(n).padStart(2, "0");

// Applies one device mutation. The INSERT on (workspace_id, id) is the gate: a second send of the same ID changes nothing
// and returns what the first send decided. Every step after the gate is itself keyed by the mutation ID, so a crash
// between steps is finished by the resend, not doubled.
export async function applyMutation(db: Sql, ws: string, who: { member: string; role: Role }, deviceId: string, m: Mutation, now = iso()): Promise<SyncResult> {
  const fresh = await db.run("INSERT OR IGNORE INTO mutations (workspace_id, id, device_id, job_id, item_n, kind, payload, base_version, received_at, result) VALUES (?,?,?,?,?,?,?,?,?, 'pending')",
    ws, m.id, deviceId, m.job_id, m.item_n, m.kind, JSON.stringify(m), m.base_version, now);
  if (fresh !== 1) {
    const prior = (await db.first<{ result: string; detail: string | null }>("SELECT result, detail FROM mutations WHERE workspace_id = ? AND id = ?", ws, m.id))!;
    await db.run("UPDATE mutations SET repeats = repeats + 1 WHERE workspace_id = ? AND id = ?", ws, m.id);
    if (prior.result !== "pending") return { id: m.id, result: prior.result as SyncResult["result"], duplicate: true, detail: prior.detail, ...(await sideIds(db, ws, m.id)) };
  }
  const done = async (result: SyncResult["result"], detail: string | null = null): Promise<SyncResult> => {
    await db.run("UPDATE mutations SET result = ?, detail = ? WHERE workspace_id = ? AND id = ?", result, detail, ws, m.id);
    return { id: m.id, result, duplicate: fresh !== 1, detail, ...(await sideIds(db, ws, m.id)) };
  };

  const order = await db.first<{ technician_id: string }>("SELECT technician_id FROM work_orders WHERE workspace_id = ? AND id = ?", ws, m.job_id);
  const item = (await items(db, ws, m.job_id)).find((i) => i.n === m.item_n);
  if (!order || !item) return done("rejected", "This checklist item does not exist.");
  if (who.role !== "technician" || order.technician_id !== who.member) return done("rejected", "This job is assigned to another technician.");
  const want = ITEM_TYPE[m.kind];
  if (want && want !== item.type) return done("rejected", `Item ${item.n} does not take a ${m.kind}.`);
  if (item.mutation_id === m.id) return done("applied");   // finished by an earlier, interrupted attempt

  // Side rows first: a note or a photo record, one per mutation ID.
  let value: ItemValue = {}, sig = "done";
  if (m.kind === "note") {
    const id = await sideRow(db, ws, "notes", "N", m.id, (nid) => db.run("INSERT OR IGNORE INTO notes (workspace_id, id, job_id, item_n, text, mutation_id, created_at) VALUES (?,?,?,?,?,?,?)", ws, nid, m.job_id, m.item_n, m.text, m.id, now));
    value = { note_id: id, text: m.text }; sig = `note:${m.text}`;
  } else if (m.kind === "photo") {
    const id = await sideRow(db, ws, "photos", "P", m.id, (pid) => db.run("INSERT OR IGNORE INTO photos (workspace_id, id, job_id, item_n, label, mutation_id, status, bytes, created_at) VALUES (?,?,?,?,?,?, 'pending', ?, ?)", ws, pid, m.job_id, m.item_n, item.label, m.id, m.bytes, now));
    value = { photo_id: id }; sig = `photo:${m.id}`;
  } else if (m.kind === "handover") { value = { received_by: m.received_by }; sig = `hand:${m.received_by}`; }
  else if (m.kind === "followup") { value = { reason: m.reason }; sig = `followup:${m.reason}`; }
  const state = m.kind === "followup" ? "followup" : "done";

  // Another device got there first. Same outcome: nothing to decide. Different outcome: keep both and ask a person.
  const conflict = async () => {
    const c: Conflict = { mutation_id: m.id, device_id: deviceId, kind: m.kind, state, value, sig, at: now };
    await db.run("UPDATE work_items SET conflict = ? WHERE workspace_id = ? AND job_id = ? AND n = ?", JSON.stringify(c), ws, m.job_id, m.item_n);
    return done("conflict", "Another device changed this item first. Both versions are kept until someone chooses.");
  };
  if (item.version !== m.base_version) return item.sig === sig ? done("applied", "Another device had already recorded the same thing.") : conflict();
  const changed = await db.run("UPDATE work_items SET state = ?, value = ?, sig = ?, mutation_id = ?, version = version + 1 WHERE workspace_id = ? AND job_id = ? AND n = ? AND version = ?",
    state, JSON.stringify(value), sig, m.id, ws, m.job_id, m.item_n, m.base_version);
  if (changed !== 1) return conflict();
  await db.run("UPDATE work_orders SET data_version = data_version + 1 WHERE workspace_id = ? AND id = ?", ws, m.job_id);
  return done("applied");
}

async function sideIds(db: Sql, ws: string, mutationId: string) {
  const p = await db.first<{ id: string }>("SELECT id FROM photos WHERE workspace_id = ? AND mutation_id = ?", ws, mutationId);
  const n = await db.first<{ id: string }>("SELECT id FROM notes WHERE workspace_id = ? AND mutation_id = ?", ws, mutationId);
  return { ...(p ? { photo_id: p.id } : {}), ...(n ? { note_id: n.id } : {}) };
}

// ponytail: IDs are count + 1 with a retry on collision. Fine for one crew; use a per-workspace counter row if many devices insert at once.
async function sideRow(db: Sql, ws: string, table: "notes" | "photos", prefix: string, mutationId: string, insert: (id: string) => Promise<number>): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const had = await db.first<{ id: string }>(`SELECT id FROM ${table} WHERE workspace_id = ? AND mutation_id = ?`, ws, mutationId);
    if (had) return had.id;
    const c = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ?`, ws);
    await insert(`${prefix}-${pad((c?.n ?? 0) + 1 + attempt)}`);
  }
  throw new Error("could not allocate an id");
}

export async function reconcile(db: Sql, ws: string, job: string, n: number, version: number, keep: "current" | "incoming"): Promise<"ok" | "not_found" | "no_conflict" | "version_conflict"> {
  const item = (await items(db, ws, job)).find((i) => i.n === n);
  if (!item) return "not_found";
  if (!item.conflict) return "no_conflict";
  const c = item.conflict;
  const changed = keep === "current"
    ? await db.run("UPDATE work_items SET conflict = NULL, version = version + 1 WHERE workspace_id = ? AND job_id = ? AND n = ? AND version = ?", ws, job, n, version)
    : await db.run("UPDATE work_items SET conflict = NULL, state = ?, value = ?, sig = ?, mutation_id = ?, version = version + 1 WHERE workspace_id = ? AND job_id = ? AND n = ? AND version = ?",
      c.state, JSON.stringify(c.value), c.sig, c.mutation_id, ws, job, n, version);
  if (changed !== 1) return "version_conflict";
  if (keep === "incoming") await db.run("UPDATE work_orders SET data_version = data_version + 1 WHERE workspace_id = ? AND id = ?", ws, job);
  return "ok";
}

/* ---------- photo bytes ---------- */

export async function storePhoto(db: Sql, ws: string, photoId: string, bytes: Uint8Array, mime: string, now = iso()) {
  for (let seq = 0; seq * CHUNK < bytes.length; seq++)
    await db.run("INSERT OR REPLACE INTO photo_chunks (workspace_id, photo_id, seq, data) VALUES (?,?,?,?)", ws, photoId, seq, bytes.slice(seq * CHUNK, (seq + 1) * CHUNK));
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await db.run("UPDATE photos SET status = 'uploaded', mime = ?, bytes = ?, sha256 = ?, uploaded_at = ? WHERE workspace_id = ? AND id = ?", mime, bytes.length, hash, now, ws, photoId);
}

export async function readPhoto(db: Sql, ws: string, photoId: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const p = await db.first<{ mime: string | null; status: string }>("SELECT mime, status FROM photos WHERE workspace_id = ? AND id = ?", ws, photoId);
  if (!p || p.status !== "uploaded" || !p.mime) return null;
  const chunks = await db.all<{ data: ArrayLike<number> | ArrayBuffer }>("SELECT data FROM photo_chunks WHERE workspace_id = ? AND photo_id = ? ORDER BY seq", ws, photoId);
  // D1 returns a BLOB as an array of numbers; node:sqlite returns a Uint8Array.
  const parts = chunks.map((c) => new Uint8Array(c.data as ArrayBuffer));
  const out = new Uint8Array(parts.reduce((n, p2) => n + p2.length, 0));
  let at = 0;
  for (const p2 of parts) { out.set(p2, at); at += p2.length; }
  return { mime: p.mime, bytes: out };
}

/* ---------- report revisions ---------- */

export type ReportContent = {
  job: { id: string; task: string; site: string; technician: string };
  sections: Sections;
  rejected: Rejected[];
  checklist: { total: number; done: number; items: { n: number; label: string; state: string; detail: string | null; type?: string; safety?: boolean }[]; photo_items_without_photo: number[] };
  photos: { id: string; item_n: number; label: string }[];
  notes: { id: string; item_n: number; text: string }[];
  generated: { mode: "recorded" | "live"; label: string | null; model: string; prompt_version: string; run_id: string };
};

export async function listRevisions(db: Sql, ws: string, job: string) {
  const names = new Map((await db.all<{ id: string; display_name: string }>("SELECT id, display_name FROM members WHERE workspace_id = ?", ws)).map((m) => [m.id, m.display_name]));
  const acks = await db.all<{ rev: number; name: string; at: string; voided_at: string | null }>("SELECT rev, name, at, voided_at FROM acknowledgements WHERE workspace_id = ? AND job_id = ?", ws, job);
  const rows = await db.all<RevRow>("SELECT rev, content, source, created_by, created_at, source_version, status, approved_by, approved_at, returned_by, returned_at, return_note FROM revisions WHERE workspace_id = ? AND job_id = ? ORDER BY rev DESC LIMIT 50", ws, job);
  return rows.map((r) => ({ rev: r.rev, source: r.source, status: r.status, created_at: r.created_at, created_by: names.get(r.created_by) ?? r.created_by, source_version: r.source_version,
    approved_by: r.approved_by ? names.get(r.approved_by) ?? r.approved_by : null, approved_at: r.approved_at,
    returned: r.returned_at ? { by: names.get(r.returned_by ?? "") ?? r.returned_by, at: r.returned_at, note: r.return_note ?? "" } : null,
    acknowledgement: acks.find((a) => a.rev === r.rev) ?? null, content: JSON.parse(r.content) as ReportContent }));
}
export type Revision = Awaited<ReturnType<typeof listRevisions>>[number];

// The only way a revision comes to exist. An earlier approval is superseded and an earlier acceptance is voided:
// the customer accepted that exact text, not this one.
export async function addRevision(db: Sql, ws: string, job: string, content: ReportContent, source: "model" | "technician" | "supervisor", by: string, sourceVersion: number, baseRev: number | null, now = iso()): Promise<number | null> {
  const last = await db.first<{ rev: number }>("SELECT MAX(rev) AS rev FROM revisions WHERE workspace_id = ? AND job_id = ?", ws, job);
  if (baseRev != null && (last?.rev ?? 0) !== baseRev) return null;
  const rev = (last?.rev ?? 0) + 1;
  const ok = await db.run("INSERT OR IGNORE INTO revisions (workspace_id, job_id, rev, content, source, created_by, created_at, source_version) VALUES (?,?,?,?,?,?,?,?)",
    ws, job, rev, JSON.stringify(content), source, by, now, sourceVersion);
  if (ok !== 1) return null;
  await db.run("UPDATE revisions SET status = 'superseded' WHERE workspace_id = ? AND job_id = ? AND rev < ? AND status = 'approved'", ws, job, rev);
  await db.run("UPDATE acknowledgements SET voided_at = ? WHERE workspace_id = ? AND job_id = ? AND rev < ? AND voided_at IS NULL", now, ws, job, rev);
  return rev;
}

// What the report step is given: notes and photos still attached to a checklist item, and the checklist itself.
export async function reportInput(db: Sql, ws: string, v: JobView, photoIds: string[]): Promise<ReportInput & { technician: string; photo_items_without_photo: number[] }> {
  const live = new Set(v.items.flatMap((i) => [i.value?.note_id, i.value?.photo_id]).filter(Boolean) as string[]);
  const photos = v.photos.filter((p) => live.has(p.id) && photoIds.includes(p.id));
  return {
    job: { id: v.id, task: v.task, site: v.site }, technician: v.technician,
    notes: v.notes.filter((n) => live.has(n.id)),
    photos: photos.map((p) => ({ id: p.id, item_n: p.item_n, label: p.label })),
    // The item type travels with the checklist so the report step knows which lines require a photo, and which are safety-relevant.
    checklist: v.items.map((i) => ({ n: i.n, label: i.label, state: i.state, type: i.type, safety: i.safety, detail: i.type === "note" || i.type === "photo" ? (i.value?.note_id ?? i.value?.photo_id ?? valueText(i.value)) : valueText(i.value) })),
    photo_items_without_photo: v.items.filter((i) => i.type === "photo" && !photos.some((p) => p.item_n === i.n)).map((i) => i.n),
  };
}

/* ---------- the report job ---------- */

export type Job = { id: string; kind: string; status: string; mode: string; input: string; error: string | null; result: string | null; created_at: string; updated_at: string };
export const getJob = (db: Sql, ws: string, id: string) =>
  db.first<Job>("SELECT id, kind, status, mode, input, error, result, created_at, updated_at FROM jobs WHERE workspace_id = ? AND id = ?", ws, id);

// Runs a queued report job to reviewable or failed. It does not start while any photo it refers to has not arrived:
// the job stays queued and says what it is waiting for. Called again when an upload lands and on every status poll.
// A job that is no longer queued is left alone, so a retried request cannot run it twice.
// Live mode goes through meteredClaude; nothing else may call the provider.
export async function runJob(db: Sql, env: { ANTHROPIC_API_KEY?: string; CLAUDE_MODEL?: string }, ws: string, id: string): Promise<void> {
  const queued = await getJob(db, ws, id);
  if (queued?.status !== "queued") return;
  const input = JSON.parse(queued.input) as { job_id: string; photo_ids: string[]; by: string };
  const view = await jobView(db, ws, input.job_id);
  const waiting = (view?.photos ?? []).filter((p) => input.photo_ids.includes(p.id) && p.status !== "uploaded").map((p) => p.id);
  if (waiting.length) {
    await db.run("UPDATE jobs SET result = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'queued'", JSON.stringify({ waiting_for: waiting }), iso(), ws, id);
    return;
  }
  if (await db.run("UPDATE jobs SET status = 'running', result = NULL, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'queued'", iso(), ws, id) !== 1) return;
  try {
    if (!view) throw new JobFailure("no_job");
    const inp = await reportInput(db, ws, view, input.photo_ids);
    let draft: Draft, runId: string, model: string, shown: string[];
    if (queued.mode === "recorded") {
      if (recorded.job_id !== input.job_id) throw new JobFailure("no_recording");
      // Assembled from this visitor's ticks, note and photo IDs, then validated exactly like a live result.
      // The recorded example stands for a run in which the writer was shown every selected photo.
      draft = Draft.parse(assembleRecorded(recorded.templates as Template[], inp)); runId = `recorded:${id}`; model = recorded.model;
      shown = inp.photos.map((p) => p.id);
    } else {
      runId = `${ws}:${id}`; model = env.CLAUDE_MODEL ?? DEFAULT_MODEL;
      // The selected photos themselves go to the model, so "observed" is observed. Seeded drawings are SVG and are not sent.
      const images: { id: string; jpeg: Uint8Array }[] = [];
      for (const p of inp.photos) {
        if (images.length >= MAX_LIVE_IMAGES) break;
        const stored = await readPhoto(db, ws, p.id);
        if (stored?.mime === "image/jpeg") images.push({ id: p.id, jpeg: stored.bytes });
      }
      const call = reportCall(inp, images);
      shown = call.shown;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // A timeout fails the job here. The ledger keeps the reservation until the call settles or a person reconciles it.
      const r = await Promise.race([
        meteredClaude(env, db, { runId, purpose: "report", model, ...call.request }),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new JobFailure("timeout")), LIVE_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
      if (!r.ok) throw new JobFailure(r.reason);
      draft = r.data;
    }
    // Cancelled while the work was in flight: the draft is not applied.
    if ((await getJob(db, ws, id))?.status !== "running") return;
    const checked = validateDraft(draft, inp, shown);
    const content: ReportContent = {
      job: { ...inp.job, technician: inp.technician }, sections: checked.sections, rejected: checked.rejected,
      checklist: { total: inp.checklist.length, done: inp.checklist.filter((c) => c.state === "done").length, items: inp.checklist, photo_items_without_photo: inp.photo_items_without_photo },
      photos: inp.photos, notes: inp.notes,
      generated: { mode: queued.mode as "recorded" | "live", label: queued.mode === "recorded" ? RECORDED_LABEL : null, model, prompt_version: PROMPT_VERSION, run_id: runId },
    };
    const rev = await addRevision(db, ws, input.job_id, content, "model", input.by, view.data_version, null);
    if (rev == null) throw new JobFailure("revision_race");
    await db.run("UPDATE jobs SET status = 'reviewable', result = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'running'",
      JSON.stringify({ rev, rejected: checked.rejected.length, moved_to_uncertain: checked.moved, run_id: runId, model, prompt_version: PROMPT_VERSION }), iso(), ws, id);
  } catch (e) {
    // Only a short code is stored: provider messages can carry note text.
    const code = e instanceof JobFailure ? e.code : e instanceof PaidCallRefused ? e.reason : e instanceof z.ZodError ? "malformed" : "provider_error";
    await db.run("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'running'", code, iso(), ws, id);
  }
}
class JobFailure extends Error { constructor(public code: string) { super(code); } }

// An upload landed: any report job that was waiting for it gets another try.
export async function kickWaitingJobs(db: Sql, env: { ANTHROPIC_API_KEY?: string; CLAUDE_MODEL?: string }, ws: string) {
  for (const j of await db.all<{ id: string }>("SELECT id FROM jobs WHERE workspace_id = ? AND status = 'queued' LIMIT 10", ws)) await runJob(db, env, ws, j.id);
}

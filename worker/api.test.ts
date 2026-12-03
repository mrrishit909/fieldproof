// API tests against the real Hono app, with node:sqlite standing in for D1.
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import app from "./index";
import { getJob, runJob, seedDemo } from "./domain";
import { d1 } from "./lib";
import { jpeg } from "./report.test";

const JOB = "FP-2262";
const SECRET = "test-secret";

function world(extraEnv: Record<string, string> = {}) {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync(new URL("../migrations", import.meta.url)).sort()) raw.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const DB = { prepare: (sql: string) => ({ bind: (...p: never[]) => ({
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...p).changes) } }),
    first: async () => raw.prepare(sql).get(...p) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...p) }),
  }) }) } as unknown as D1Database;
  const env = { DB, SESSION_SECRET: SECRET, ASSETS: { fetch: async () => new Response("<html>shell</html>") }, ...extraEnv };
  const call = async (method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const raw2 = body instanceof Uint8Array;
    const res = await app.request(path, { method, body: body === undefined ? undefined : raw2 ? body as BodyInit : typeof body === "string" ? body : JSON.stringify(body),
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { "Content-Type": raw2 ? "image/jpeg" : "application/json" }), ...headers } }, env);
    const buf = new Uint8Array(await res.arrayBuffer()), text = new TextDecoder().decode(buf);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, res, text, buf, json: (res.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : null as any };
  };
  const start = async (role = "technician") => {
    const r = await call("POST", "/api/demo/start", undefined, { role });
    return { cookie: r.res.headers.get("set-cookie")!.split(";")[0]!, ws: r.json.workspace_id as string, setCookie: r.res.headers.get("set-cookie")!, counts: r.json.counts };
  };
  const as = async (cookie: string, member: string) => (await call("POST", "/api/demo/actor", cookie, { member_id: member })).res.headers.get("set-cookie")!.split(";")[0]!;
  const job = async (cookie: string) => (await call("GET", `/api/work-orders/${JOB}`, cookie)).json.job;
  const sync = (cookie: string, mutations: object[], device = "device-aaaa") => call("POST", "/api/sync", cookie, { device_id: device, mutations });
  const upload = async (cookie: string, photo: string, bytes: Uint8Array = jpeg()) => {
    const t = await call("POST", `/api/photos/${photo}/upload-token`, cookie, {});
    return call("PUT", `/api/photos/${photo}/blob?token=${t.json.token}`, cookie, bytes);
  };
  const m = (n: number, kind: string, extra: object = {}, id = `mut-item-${n}`) => ({ id, job_id: JOB, item_n: n, base_version: 1, kind, ...extra });
  // Everything a technician does in the demo script, as six device mutations and two uploads.
  const finish = async (cookie: string, uploads = true) => {
    const r = await sync(cookie, [m(3, "tick"), m(4, "tick"), m(5, "photo", { bytes: 30 }), m(6, "photo", { bytes: 30 }), m(7, "note", { text: "Old set removed, new set fitted. Door latches by itself." }), m(8, "handover", { received_by: "Marguerite Oyelaran-Hughes" })]);
    if (uploads) { await upload(cookie, "P-02"); await upload(cookie, "P-03"); }
    return r;
  };
  // Like the screen: load the job, then ask for a draft from that view of it.
  const draft = async (cookie: string, key = "report-key-1", photo_ids = ["P-01", "P-02", "P-03"]) =>
    call("POST", `/api/work-orders/${JOB}/report`, cookie, { idempotency_key: key, photo_ids, data_version: (await job(cookie))?.data_version ?? 1 });
  const revs = async (cookie: string) => (await call("GET", `/api/work-orders/${JOB}/revisions`, cookie)).json.revisions as any[];
  const events = (ws: string) => (raw.prepare("SELECT action FROM audit_events WHERE workspace_id = ? ORDER BY id").all(ws) as { action: string }[]).map((e) => e.action);
  return { raw, env, call, start, as, job, sync, upload, m, finish, draft, revs, events };
}

// A technician finishes, a report is drafted and the supervisor approves it and makes a customer link.
async function approved(w: ReturnType<typeof world>) {
  const s = await w.start();
  await w.finish(s.cookie);
  await w.draft(s.cookie);
  const sup = await w.as(s.cookie, "sup");
  const ok = await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, sup);
  const link = await w.call("POST", `/api/work-orders/${JOB}/share`, sup, {});
  return { ...s, sup, ok, link, token: link.json?.token as string };
}

describe("demo session and seed", () => {
  it("starts a disposable workspace with a signed httpOnly SameSite=Lax cookie and the synthetic day", async () => {
    const w = world();
    expect((await w.call("GET", "/api/session")).status).toBe(401);
    const s = await w.start();
    expect(s.setCookie).toMatch(/HttpOnly/i);
    expect(s.setCookie).toMatch(/SameSite=Lax/i);
    expect(s.counts).toEqual({ members: 8, work_orders: 36, work_items: 8, mutations: 2, notes: 1, photos: 1 });
    const session = (await w.call("GET", "/api/session", s.cookie)).json;
    expect(session).toMatchObject({ workspace: { kind: "demo" }, member: { role: "technician", display_name: "Imre Vasquez-Lindqvist" }, analysis_mode: "recorded", recorded_label: "Recorded example, not a live analysis" });
    expect((await w.call("GET", "/api/work-orders", s.cookie)).json.orders).toHaveLength(36);
    const j = await w.job(s.cookie);
    expect(j.items.map((i: any) => i.state)).toEqual(["done", "done", "todo", "todo", "todo", "todo", "todo", "open"]);
    expect(j.office).toEqual({ actions: 2, repeats: 0 });
    const seeded = await w.call("GET", "/api/photos/P-01/blob", s.cookie);
    expect(seeded.res.headers.get("content-type")).toBe("image/svg+xml");
    expect(seeded.text).toContain("ILLUSTRATIVE DRAWING");
    expect((await w.call("GET", "/api/session", s.cookie.replace(/.$/, "x"))).status).toBe(401); // tampered signature
  });

  it("reset restores the fixture exactly, and the seed refuses a workspace that is not a demo", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie);
    expect((await w.job(s.cookie)).office.actions).toBe(8);
    const reset = await w.call("POST", "/api/demo/reset", s.cookie);
    expect(reset.json.counts).toEqual(s.counts);
    expect((await w.job(s.cookie)).office.actions).toBe(2);
    w.raw.exec("INSERT INTO workspaces (id, name, kind, created_at) VALUES ('pilot1','Pilot','pilot','2026-11-29')");
    await expect(seedDemo(d1(w.env.DB), "pilot1")).rejects.toThrow(/not a demo/);
    await expect(seedDemo(d1(w.env.DB), "missing")).rejects.toThrow(/not a demo/);
  });

  it("keeps each workspace to itself", async () => {
    const w = world(), a = await w.start(), b = await w.start();
    await w.finish(a.cookie);
    expect((await w.job(b.cookie)).office.actions).toBe(2);
    expect((await w.call("GET", "/api/photos/P-02/blob", b.cookie)).status).toBe(404);
    await w.draft(a.cookie);
    expect(await w.revs(b.cookie)).toEqual([]);
    expect((await w.call("GET", "/api/jobs/report-key-1", b.cookie)).status).toBe(404);
  });

  it("refuses oversized and malformed bodies and cross-site writes", async () => {
    const w = world(), s = await w.start();
    expect((await w.sync(s.cookie, [w.m(7, "note", { text: "x".repeat(601) })])).status).toBe(400);
    expect((await w.call("POST", "/api/sync", s.cookie, "x".repeat(17_000))).status).toBe(413);
    expect((await w.sync(s.cookie, [w.m(3, "tick")], "short")).status).toBe(400);
    expect((await w.call("POST", "/api/demo/reset", s.cookie, undefined, { Origin: "https://elsewhere.example" })).status).toBe(403);
  });
});

describe("device sync", () => {
  it("acceptance: a reconnect creates exactly one copy of each action", async () => {
    const w = world(), s = await w.start();
    const first = await w.finish(s.cookie, false);
    expect(first.json.results.map((r: any) => [r.result, r.duplicate])).toEqual(Array(6).fill(["applied", false]));
    // The reply was lost, so the phone sends everything again, twice, and once more in parallel.
    const again = await w.finish(s.cookie, false);
    expect(again.json.results.map((r: any) => [r.result, r.duplicate])).toEqual(Array(6).fill(["applied", true]));
    await Promise.all([w.finish(s.cookie, false), w.finish(s.cookie, false)]);
    const j = await w.job(s.cookie);
    expect(j.office).toEqual({ actions: 8, repeats: 18 });
    expect(j.notes.map((n: any) => n.id)).toEqual(["N-01", "N-02"]);
    expect(j.photos.map((p: any) => p.id)).toEqual(["P-01", "P-02", "P-03"]);
    expect(j.items.map((i: any) => i.version)).toEqual([1, 1, 2, 2, 2, 2, 2, 2]);
    expect(again.json.results[2].photo_id).toBe("P-02");
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM mutations WHERE workspace_id = ?").get(s.ws)).toEqual({ n: 8 });
    expect(w.events(s.ws).filter((e) => e === "mutation.applied")).toHaveLength(6);
  });

  it("only the assigned technician can sync, and the wrong kind for an item is rejected once", async () => {
    const w = world(), s = await w.start();
    expect((await w.sync(await w.as(s.cookie, "sup"), [w.m(3, "tick")])).status).toBe(403);
    expect((await w.sync(await w.as(s.cookie, "disp"), [w.m(3, "tick")])).status).toBe(403);
    const r = await w.sync(s.cookie, [w.m(3, "note", { text: "not a note item" }), { ...w.m(3, "tick", {}, "other-job-1"), job_id: "FP-2268" }, w.m(44, "tick", {}, "no-such-item")]);
    expect(r.json.results.map((x: any) => x.result)).toEqual(["rejected", "rejected", "rejected"]);
    expect((await w.job(s.cookie)).items[2].state).toBe("todo");
  });

  it("conflict: two devices editing the same checklist item must be reconciled before final approval", async () => {
    const w = world(), s = await w.start();
    await w.sync(s.cookie, [w.m(3, "tick"), w.m(4, "tick"), w.m(5, "photo", { bytes: 30 }), w.m(6, "photo", { bytes: 30 }), w.m(8, "handover", { received_by: "M. Oyelaran-Hughes" })]);
    await w.upload(s.cookie, "P-02"); await w.upload(s.cookie, "P-03");
    // Device B writes the note first. Device A wrote a different one while offline, from the same base version.
    const b = await w.sync(s.cookie, [w.m(7, "note", { text: "Latch tested five times." }, "device-b-note")], "device-bbbb");
    const a = await w.sync(s.cookie, [w.m(7, "note", { text: "Latch sticks slightly, told the office." }, "device-a-note")], "device-aaaa");
    expect([b.json.results[0].result, a.json.results[0].result]).toEqual(["applied", "conflict"]);
    // Two devices recording the same thing is not a conflict.
    expect((await w.sync(s.cookie, [w.m(3, "tick", {}, "device-b-tick")], "device-bbbb")).json.results[0].result).toBe("applied");
    let j = await w.job(s.cookie);
    expect(j.items[6]).toMatchObject({ value: { text: "Latch tested five times." }, conflict: { value: { text: "Latch sticks slightly, told the office." }, device_id: "device-aaaa" } });

    await w.draft(s.cookie);
    const sup = await w.as(s.cookie, "sup");
    const blocked = await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, sup);
    expect(blocked.status).toBe(422);
    expect(blocked.json.error).toMatchObject({ code: "unreconciled_conflict", items: [7] });

    expect((await w.call("POST", `/api/work-orders/${JOB}/items/7/reconcile`, await w.as(s.cookie, "disp"), { version: j.items[6].version, keep: "incoming" })).status).toBe(403);
    expect((await w.call("POST", `/api/work-orders/${JOB}/items/7/reconcile`, sup, { version: 1, keep: "incoming" })).status).toBe(409);
    const fixed = await w.call("POST", `/api/work-orders/${JOB}/items/7/reconcile`, sup, { version: j.items[6].version, keep: "incoming" });
    expect(fixed.json.job.items[6]).toMatchObject({ conflict: null, value: { text: "Latch sticks slightly, told the office.", note_id: "N-03" } });
    // The checklist changed under the draft, so that draft can no longer be approved.
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, sup)).json.error.code).toBe("stale");
    await w.draft(s.cookie, "report-key-2");
    j = await w.job(s.cookie);
    expect(j.report).toEqual({ rev: 2, status: "draft", stale: false, returned: null });
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions/2/approve`, sup)).status).toBe(200);
    expect((await w.revs(sup))[0].content.notes.map((n: any) => n.id)).toEqual(["N-01", "N-03"]);
    // The recorded draft follows what happened on this job: it quotes and cites the note that won, by its real ID.
    const claimed = (await w.revs(sup))[0].content.sections.claimed;
    expect(claimed.find((e: any) => e.text.includes("Latch sticks slightly, told the office."))!.refs).toEqual(["N-03", "C-07"]);
    expect(claimed.some((e: any) => e.refs.includes("N-02"))).toBe(false);
  });
});

describe("photo upload", () => {
  it("an expired upload token is refused and a fresh one works; a resend stores nothing twice", async () => {
    const w = world(), s = await w.start();
    await w.sync(s.cookie, [w.m(5, "photo", { bytes: 30 })]);
    expect((await w.job(s.cookie)).photos[1]).toMatchObject({ id: "P-02", status: "pending" });
    expect((await w.call("GET", "/api/photos/P-02/blob", s.cookie)).status).toBe(404);
    const old = await w.call("POST", "/api/photos/P-02/upload-token", s.cookie, { demo_expired: true });
    const refused = await w.call("PUT", `/api/photos/P-02/blob?token=${old.json.token}`, s.cookie, jpeg());
    expect([refused.status, refused.json.error.code]).toEqual([401, "upload_token_expired"]);
    // A token for another photo, or the session cookie itself, is not an upload token.
    const other = await w.call("POST", "/api/photos/P-01/upload-token", s.cookie, {});
    expect((await w.call("PUT", `/api/photos/P-02/blob?token=${other.json.token}`, s.cookie, jpeg())).status).toBe(401);
    expect((await w.call("PUT", `/api/photos/P-02/blob?token=${s.cookie.split("=")[1]}`, s.cookie, jpeg())).status).toBe(401);
    const big = jpeg([], 250_000);
    expect((await w.upload(s.cookie, "P-02", big)).status).toBe(201);
    expect((await w.upload(s.cookie, "P-02", jpeg())).json).toEqual({ photo_id: "P-02", stored: false });
    const back = await w.call("GET", "/api/photos/P-02/blob", s.cookie);
    expect(back.buf.length).toBe(big.length);          // three chunks reassembled
    expect(Buffer.from(back.buf).equals(Buffer.from(big))).toBe(true);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM photo_chunks WHERE workspace_id = ? AND photo_id = 'P-02'").get(s.ws)).toEqual({ n: 3 });
  });

  it("images with camera metadata, non-JPEG bytes and anything over 300 KB are not stored", async () => {
    const w = world(), s = await w.start();
    await w.sync(s.cookie, [w.m(5, "photo", { bytes: 30 })]);
    expect((await w.upload(s.cookie, "P-02", jpeg([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]))).json.error.code).toBe("metadata_present");
    expect((await w.upload(s.cookie, "P-02", new TextEncoder().encode("<svg></svg>"))).json.error.code).toBe("not_jpeg");
    expect((await w.upload(s.cookie, "P-02", jpeg([], 300_001))).status).toBe(413);
    expect((await w.job(s.cookie)).photos[1].status).toBe("pending");
  });
});

describe("report", () => {
  it("is refused while a checklist item is unresolved; a follow-up resolves it", async () => {
    const w = world(), s = await w.start();
    await w.sync(s.cookie, [w.m(3, "tick"), w.m(4, "tick"), w.m(5, "photo", { bytes: 30 }), w.m(6, "photo", { bytes: 30 }), w.m(7, "note", { text: "Done." })]);
    const r = await w.draft(s.cookie);
    expect(r.status).toBe(422);
    expect(r.json.error).toMatchObject({ code: "checklist_open", items: [8] });
    await w.sync(s.cookie, [w.m(8, "followup", { reason: "No site contact to receive the keys." })]);
    expect((await w.job(s.cookie)).status).toBe("Follow-up raised");
    expect((await w.draft(s.cookie, "report-key-2", ["P-01", "P-77"])).json.error.code).toBe("unknown_photo");
    expect((await w.draft(s.cookie, "report-key-3")).status).toBe(202);
  });

  it("a draft requested from a view the office has moved past is refused, so a late photo cannot be left out", async () => {
    const w = world(), s = await w.start();
    // The screen loaded the job when only the ticks, the first photo, the note and the handover had arrived.
    await w.sync(s.cookie, [w.m(3, "tick"), w.m(4, "tick"), w.m(5, "photo", { bytes: 30 }), w.m(7, "note", { text: "Fitted." }), w.m(8, "handover", { received_by: "M. Oyelaran-Hughes" })]);
    const seen = await w.job(s.cookie);
    // Then the last photo's action arrives. The checklist is now complete at the office, but the screen has not reloaded.
    await w.sync(s.cookie, [w.m(6, "photo", { bytes: 30 })]);
    await w.upload(s.cookie, "P-02"); await w.upload(s.cookie, "P-03");
    const stale = await w.call("POST", `/api/work-orders/${JOB}/report`, s.cookie, { idempotency_key: "report-key-1", photo_ids: ["P-01", "P-02"], data_version: seen.data_version });
    expect([stale.status, stale.json.error.code, stale.json.error.current_data_version]).toEqual([409, "stale_view", seen.data_version + 1]);
    expect(await w.revs(s.cookie)).toEqual([]);
    expect((await w.call("GET", "/api/jobs/report-key-1", s.cookie)).status).toBe(404);   // no job was created
    expect((await w.call("POST", `/api/work-orders/${JOB}/report`, s.cookie, { idempotency_key: "report-key-1", photo_ids: ["P-01", "P-02"] })).status).toBe(400);   // the version is required
    // From the current view the same request works, and nothing the technician took is missing.
    const fresh = await w.job(s.cookie);
    expect((await w.call("POST", `/api/work-orders/${JOB}/report`, s.cookie, { idempotency_key: "report-key-2", photo_ids: fresh.photos.map((p: any) => p.id), data_version: fresh.data_version })).status).toBe(202);
    const [r] = await w.revs(s.cookie);
    expect(r.content.photos.map((p: any) => p.id)).toEqual(["P-01", "P-02", "P-03"]);
    expect(r.content.rejected.map((e: any) => e.refs)).toEqual([["P-09"]]);
  });

  it("acceptance: report generation waits for referenced uploads", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie, false);                     // every action has arrived, neither new photo has
    const r = await w.draft(s.cookie);
    expect(r.status).toBe(202);
    expect(r.json.job).toMatchObject({ status: "queued", result: JSON.stringify({ waiting_for: ["P-02", "P-03"] }) });
    expect(await w.revs(s.cookie)).toEqual([]);
    await w.upload(s.cookie, "P-02");
    expect((await w.call("GET", "/api/jobs/report-key-1", s.cookie)).json.job).toMatchObject({ status: "queued", result: JSON.stringify({ waiting_for: ["P-03"] }) });
    expect(await w.revs(s.cookie)).toEqual([]);
    await w.upload(s.cookie, "P-03");                    // the last upload starts the job
    const done = (await w.call("GET", "/api/jobs/report-key-1", s.cookie)).json.job;
    expect(done.status).toBe("reviewable");
    expect(JSON.parse(done.result)).toMatchObject({ rev: 1, rejected: 1, moved_to_uncertain: 3, model: "recorded-fixture", prompt_version: "report-v6" });
    // The same key again returns the same job and writes no second revision.
    expect((await w.draft(s.cookie)).json).toMatchObject({ reused: true, job: { status: "reviewable" } });
    expect(await w.revs(s.cookie)).toHaveLength(1);
  });

  it("the draft attributes every entry, rejects the invented photo and keeps the safety claim uncertain", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie); await w.draft(s.cookie);
    const [r] = await w.revs(s.cookie);
    expect(r).toMatchObject({ rev: 1, source: "model", status: "draft", content: { generated: { mode: "recorded", label: "Recorded example, not a live analysis" } } });
    const c = r.content;
    const citable = [...c.notes.map((k: any) => k.id), ...c.photos.map((k: any) => k.id), ...c.checklist.items.map((k: any) => `C-0${k.n}`)];
    for (const e of Object.values(c.sections).flat() as any[]) expect(e.refs.every((x: string) => citable.includes(x))).toBe(true);
    expect(c.checklist.items[3]).toMatchObject({ n: 4, type: "tick", safety: true });
    expect(c.checklist.items[4]).toMatchObject({ n: 5, type: "photo", safety: false });
    expect(c.sections.missing).toEqual([{ text: "No photo shows the strike plate on the frame.", refs: ["C-04"] }]);
    expect(c.rejected).toMatchObject([{ refs: ["P-09"] }]);
    expect(c.sections.observed.some((e: any) => /fire rated/.test(e.text))).toBe(false);
    expect(c.sections.uncertain.some((e: any) => /fire rated/.test(e.text) && e.flag)).toBe(true);
    expect(c.checklist).toMatchObject({ total: 8, done: 8, photo_items_without_photo: [] });
    // A photo left out of the selection cannot be cited.
    await w.draft(s.cookie, "report-key-2", ["P-01", "P-02"]);
    const [r2] = await w.revs(s.cookie);
    expect(r2.content.rejected.map((e: any) => e.refs)).toEqual([["P-03"], ["P-09"]]);
    expect(r2.content.checklist.photo_items_without_photo).toEqual([6]);
  });

  it("a live job with no key, and a cancelled job, never end as a result", async () => {
    const w = world(), s = await w.start(), db = d1(w.env.DB);
    await w.finish(s.cookie);
    w.raw.prepare("INSERT INTO jobs (workspace_id, id, kind, status, input, mode, created_at, updated_at) VALUES (?, 'live-job-1', 'report', 'queued', ?, 'live', 'x', 'x')").run(s.ws, JSON.stringify({ job_id: JOB, photo_ids: ["P-01"], by: "t0" }));
    await runJob(db, {}, s.ws, "live-job-1");
    expect(await getJob(db, s.ws, "live-job-1")).toMatchObject({ status: "failed", error: "no_key", result: null });
    expect(await w.revs(s.cookie)).toEqual([]);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 0 });
    await w.sync(s.cookie, [w.m(5, "photo", { bytes: 30 }, "second-photo-5")]);   // conflict on item 5, new pending photo P-04
    await w.draft(s.cookie, "report-key-9", ["P-04"]);
    expect((await w.call("POST", "/api/jobs/report-key-9/cancel", s.cookie)).json.job.status).toBe("cancelled");
    await w.upload(s.cookie, "P-04");
    expect((await w.call("GET", "/api/jobs/report-key-9", s.cookie)).json.job.status).toBe("cancelled");
  });
});

describe("revisions, approval and acknowledgement", () => {
  it("role checks: only a supervisor approves or shares; a dispatcher cannot edit", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie); await w.draft(s.cookie);
    const [r] = await w.revs(s.cookie), disp = await w.as(s.cookie, "disp");
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, s.cookie)).status).toBe(403);
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, disp)).status).toBe(403);
    expect((await w.call("POST", `/api/work-orders/${JOB}/share`, s.cookie, {})).status).toBe(403);
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions`, disp, { base_rev: 1, sections: r.content.sections })).status).toBe(403);
    expect((await w.call("POST", `/api/work-orders/${JOB}/report`, disp, { idempotency_key: "report-key-5", photo_ids: [], data_version: 1 })).status).toBe(403);
  });

  it("an edit creates a new immutable revision; the database refuses to change an old one", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie); await w.draft(s.cookie);
    const [r1] = await w.revs(s.cookie);
    const sections = { ...r1.content.sections, claimed: [...r1.content.sections.claimed, { text: "Two keys handed over.", refs: ["N-02", "C-08"] }] };
    const edit = await w.call("POST", `/api/work-orders/${JOB}/revisions`, s.cookie, { base_rev: 1, sections });
    expect(edit.status).toBe(201);
    const all = await w.revs(s.cookie);
    expect(all.map((r) => [r.rev, r.source, r.status])).toEqual([[2, "technician", "draft"], [1, "model", "draft"]]);
    // Three claims stand; the quoted note, which includes the fitting of the safety-relevant latch, is held as uncertain.
    expect(all[1].content.sections.claimed).toHaveLength(3);
    expect(all[0].content.sections.claimed).toHaveLength(4);
    expect(all[1].content.sections.uncertain.some((e: any) => e.text.startsWith("As written by the technician") && /Its wording matches safety-relevant checklist item C-04/.test(e.flag))).toBe(true);
    expect(() => w.raw.prepare("UPDATE revisions SET content = '{}' WHERE workspace_id = ? AND rev = 1").run(s.ws)).toThrow(/immutable/);
    // The same gate applies to people: no invented references, no certifying from a photo, no editing a stale copy.
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions`, s.cookie, { base_rev: 1, sections })).status).toBe(409);
    const bad = (extra: object) => w.call("POST", `/api/work-orders/${JOB}/revisions`, s.cookie, { base_rev: 2, sections: { ...sections, ...extra } });
    expect((await bad({ observed: [{ text: "Hinges fine.", refs: ["P-44"] }] })).json.error.code).toBe("unknown_reference");
    expect((await bad({ observed: [{ text: "The door is now fire safe.", refs: ["P-02"] }] })).json.error.code).toBe("cannot_certify");
    // People may cite a checklist item too, but only one on this job, and the safety-item rule applies to them as well.
    expect((await bad({ missing: [{ text: "No photo of the hinges.", refs: ["C-12"] }] })).json.error.code).toBe("unknown_reference");
    expect((await bad({ claimed: [...sections.claimed, { text: "Latch will hold under load.", refs: ["N-02", "C-04"] }] })).json.error.code).toBe("cannot_certify");
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions`, s.cookie, { base_rev: 2, sections: { ...sections, missing: [{ text: "No photo of the old latch.", refs: ["C-03"] }] } })).status).toBe(201);
    expect(await w.revs(s.cookie)).toHaveLength(3);
  });

  it("the customer acknowledges one exact revision; an edit after sign-off voids it and supersedes the approval", async () => {
    const w = world(), a = await approved(w);
    expect(a.ok.status).toBe(200);
    expect((await w.call("POST", `/api/public/report/${a.token}/ack`, undefined, { rev: 2, name: "Marguerite Oyelaran-Hughes", accept: true })).status).toBe(409);
    expect((await w.call("POST", `/api/public/report/${a.token}/ack`, undefined, { rev: 1, name: "M", accept: true })).status).toBe(400);
    const ack = await w.call("POST", `/api/public/report/${a.token}/ack`, undefined, { rev: 1, name: "Marguerite Oyelaran-Hughes", accept: true });
    expect(ack.status).toBe(201);
    expect((await w.call("POST", `/api/public/report/${a.token}/ack`, undefined, { rev: 1, name: "Someone Else", accept: true })).json.acknowledgement.name).toBe("Marguerite Oyelaran-Hughes");
    expect((await w.call("GET", `/api/public/report/${a.token}`)).json).toMatchObject({ state: "approved", rev: 1, acknowledgement: { name: "Marguerite Oyelaran-Hughes" } });

    const [r1] = await w.revs(a.sup);
    const edit = await w.call("POST", `/api/work-orders/${JOB}/revisions`, a.sup, { base_rev: 1, sections: { ...r1.content.sections, missing: [] } });
    expect(edit.status).toBe(201);
    const all = await w.revs(a.sup);
    expect(all.map((r) => [r.rev, r.status])).toEqual([[2, "draft"], [1, "superseded"]]);
    expect(all[1].acknowledgement.voided_at).not.toBeNull();
    expect(all[1].content.sections.missing).toHaveLength(1);   // revision 1 still reads as it was accepted
    // The link shows nothing until the new revision is approved, and the old acceptance does not carry over.
    expect((await w.call("GET", `/api/public/report/${a.token}`)).json).toEqual({ state: "in_revision", job_id: JOB, expires_at: a.link.json.expires_at });
    await w.call("POST", `/api/work-orders/${JOB}/revisions/2/approve`, a.sup);
    expect((await w.call("GET", `/api/public/report/${a.token}`)).json).toMatchObject({ state: "approved", rev: 2, acknowledgement: null });
    expect(w.events(a.ws)).toEqual(expect.arrayContaining(["revision.approve", "share.create", "report.acknowledge", "revision.create"]));
  });
});

describe("send back", () => {
  it("a supervisor sends a draft back with a reason; it cannot then be approved, and the next revision can", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie); await w.draft(s.cookie);
    const sup = await w.as(s.cookie, "sup"), url = `/api/work-orders/${JOB}/revisions/1/return`;
    expect((await w.call("POST", url, s.cookie, { note: "Please add the strike plate photo." })).status).toBe(403);
    expect((await w.call("POST", url, sup, { note: "" })).status).toBe(400);
    const back = await w.call("POST", url, sup, { note: "Please add the strike plate photo." });
    expect(back.json.revisions[0]).toMatchObject({ status: "draft", returned: { by: "Odalys Brennan-Whitcombe", note: "Please add the strike plate photo." } });
    expect((await w.job(s.cookie)).report).toMatchObject({ rev: 1, returned: "Please add the strike plate photo." });
    expect((await w.call("POST", url, sup, { note: "Again." })).json.error.code).toBe("already_decided");
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, sup)).json.error.code).toBe("returned");
    const [r1] = await w.revs(s.cookie);
    await w.call("POST", `/api/work-orders/${JOB}/revisions`, s.cookie, { base_rev: 1, sections: { ...r1.content.sections, missing: [] } });
    expect((await w.call("POST", `/api/work-orders/${JOB}/revisions/2/approve`, sup)).status).toBe(200);
    expect((await w.revs(sup)).map((r) => [r.rev, r.status, !!r.returned])).toEqual([[2, "approved", false], [1, "draft", true]]);
    expect(w.events(s.ws)).toContain("revision.return");
  });
});

describe("pilot interest", () => {
  const ok = { email: "owner@example.org", organisation: "Example Maintenance Ltd", note: "Two crews.", consent: true };
  it("is stored privately with explicit consent, needs no session, and has no read route", async () => {
    const w = world();
    expect((await w.call("POST", "/api/pilot-interest", undefined, ok)).status).toBe(201);
    expect(w.raw.prepare("SELECT email, organisation, note, consent FROM pilot_interest").all()).toEqual([{ email: "owner@example.org", organisation: "Example Maintenance Ltd", note: "Two crews.", consent: 1 }]);
    for (const bad of [{ ...ok, consent: false }, { ...ok, consent: undefined }, { ...ok, email: "not-an-email" }, { ...ok, organisation: "" }, { ...ok, note: "x".repeat(1001) }])
      expect((await w.call("POST", "/api/pilot-interest", undefined, bad)).status).toBe(400);
    const s = await w.start();
    for (const cookie of [undefined, s.cookie, await w.as(s.cookie, "sup")]) expect((await w.call("GET", "/api/pilot-interest", cookie)).status).toBe(404);
    expect((await w.call("GET", "/pricing")).status).toBe(200);
  });
  it("is rate-capped per visitor and overall, and stores a hash, never the address", async () => {
    const w = world(), from = (ip: string) => ({ "CF-Connecting-IP": ip });
    for (let i = 0; i < 3; i++) expect((await w.call("POST", "/api/pilot-interest", undefined, ok, from("203.0.113.7"))).status).toBe(201);
    const mine = await w.call("POST", "/api/pilot-interest", undefined, ok, from("203.0.113.7"));
    expect([mine.status, mine.json.error.code]).toEqual([429, "too_many"]);
    expect((await w.call("POST", "/api/pilot-interest", undefined, ok, from("203.0.113.8"))).status).toBe(201);   // another visitor is not affected
    const rows = w.raw.prepare("SELECT DISTINCT visitor_hash FROM pilot_interest").all() as { visitor_hash: string }[];
    expect(rows).toHaveLength(2);
    for (const r of rows) { expect(r.visitor_hash).toMatch(/^[0-9a-f]{32}$/); expect(r.visitor_hash).not.toContain("203"); }
    // The overall cap still holds when every request comes from a different address.
    for (let i = 0; i < 16; i++) expect((await w.call("POST", "/api/pilot-interest", undefined, ok, from(`198.51.100.${i}`))).status).toBe(201);
    expect((await w.call("POST", "/api/pilot-interest", undefined, ok, from("198.51.100.200"))).status).toBe(429);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM pilot_interest").get()).toEqual({ n: 20 });
    w.raw.exec("UPDATE pilot_interest SET at = '2026-01-01T00:00:00.000Z'");   // an hour later the form works again
    expect((await w.call("POST", "/api/pilot-interest", undefined, ok, from("203.0.113.7"))).status).toBe(201);
  });
  it("only the marketing routes may be indexed", async () => {
    const w = world();
    expect((await w.call("GET", "/pricing")).res.headers.get("x-robots-tag")).toBeNull();
    expect((await w.call("GET", "/work")).res.headers.get("x-robots-tag")).toBe("noindex");
    expect((await w.call("GET", "/r/" + "a".repeat(43))).res.headers.get("x-robots-tag")).toBe("noindex");
    expect((await w.call("GET", "/api/session")).res.headers.get("x-robots-tag")).toBe("noindex");
  });
});

describe("customer link", () => {
  it("acceptance: the customer link exposes only the approved job", async () => {
    const w = world(), s = await w.start();
    await w.finish(s.cookie); await w.draft(s.cookie);
    const sup = await w.as(s.cookie, "sup");
    expect((await w.call("POST", `/api/work-orders/${JOB}/share`, sup, {})).json.error.code).toBe("not_approved");
    await w.call("POST", `/api/work-orders/${JOB}/revisions/1/approve`, sup);
    const link = await w.call("POST", `/api/work-orders/${JOB}/share`, sup, {});
    const token = link.json.token as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM share_links WHERE token_hash = ?").get(token)).toEqual({ n: 0 });   // only the hash is stored

    const pub = await w.call("GET", `/api/public/report/${token}`);       // no cookie at all
    expect(pub.status).toBe(200);
    expect(Object.keys(pub.json).sort()).toEqual(["acknowledgement", "approved_at", "approved_by", "content", "expires_at", "job_id", "rev", "state"]);
    expect(pub.json).toMatchObject({ job_id: JOB, rev: 1, approved_by: "Odalys Brennan-Whitcombe" });
    expect((await w.call("GET", `/api/public/report/${token}/photos/P-02`)).res.headers.get("content-type")).toBe("image/jpeg");
    // The token opens nothing else: no other job, no schedule, no session, no photo outside the report.
    for (const p of ["/api/work-orders", `/api/work-orders/${JOB}`, "/api/work-orders/FP-2268", "/api/session", "/api/audit", "/api/photos/P-02/blob"])
      expect((await w.call("GET", p, `fp_session=${token}`)).status).toBe(401);
    await w.sync(s.cookie, [w.m(5, "photo", { bytes: 30 }, "later-photo-5")]);
    await w.upload(s.cookie, "P-04");
    expect((await w.call("GET", `/api/public/report/${token}/photos/P-04`)).status).toBe(404);
    expect((await w.call("GET", `/api/public/report/${token.slice(0, -1)}x`)).status).toBe(404);
    // A link from another workspace reads its own job only.
    const other = await approved(w);
    expect((await w.call("GET", `/api/public/report/${other.token}`)).json.content.job.id).toBe(JOB);
    expect(w.raw.prepare("SELECT COUNT(DISTINCT workspace_id) AS n FROM share_links").get()).toEqual({ n: 2 });
  });

  it("expires and can be revoked", async () => {
    const w = world(), a = await approved(w);
    const second = await w.call("POST", `/api/work-orders/${JOB}/share`, a.sup, { expires_in_hours: 1 });
    w.raw.prepare("UPDATE share_links SET expires_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(second.json.id);
    const gone = await w.call("GET", `/api/public/report/${second.json.token}`);
    expect([gone.status, gone.json.error.code]).toEqual([410, "expired"]);
    expect((await w.call("POST", `/api/public/report/${second.json.token}/ack`, undefined, { rev: 1, name: "Late Reader", accept: true })).status).toBe(410);
    expect((await w.call("DELETE", `/api/share/${a.link.json.id}`, a.cookie)).status).toBe(403);
    expect((await w.call("DELETE", `/api/share/${a.link.json.id}`, a.sup)).status).toBe(200);
    const revoked = await w.call("GET", `/api/public/report/${a.token}`);
    expect([revoked.status, revoked.json.error.code]).toEqual([410, "revoked"]);
    expect((await w.call("GET", `/api/public/report/${a.token}/photos/P-02`)).status).toBe(410);
    expect((await w.call("POST", `/api/work-orders/${JOB}/share`, a.sup, { expires_in_hours: 9999 })).status).toBe(400);
  });
});

describe("second device and app shell", () => {
  it("a one-time code joins a second device to the same sample workspace", async () => {
    const w = world(), s = await w.start();
    const code = (await w.call("POST", "/api/demo/device-code", s.cookie)).json.code;
    const join = await w.call("POST", "/api/demo/join", undefined, { code });
    expect(join.json.workspace_id).toBe(s.ws);
    expect((await w.call("POST", "/api/demo/join", undefined, { code })).status).toBe(404);
    const second = join.res.headers.get("set-cookie")!.split(";")[0]!;
    expect((await w.call("GET", "/api/session", second)).json.member.id).toBe("t0");
  });

  it("serves the shell for known routes and a real 404 for the rest; sign-out drops the cookie", async () => {
    const w = world(), s = await w.start();
    expect((await w.call("GET", "/work")).status).toBe(200);
    expect((await w.call("GET", `/report/${JOB}`)).status).toBe(200);
    expect((await w.call("GET", "/nope")).status).toBe(404);
    expect((await w.call("GET", "/api/nope", s.cookie)).status).toBe(404);
    expect((await w.call("POST", "/api/session/end", s.cookie)).res.headers.get("set-cookie")).toMatch(/fp_session=;/);
  });
});

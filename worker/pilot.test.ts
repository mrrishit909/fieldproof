// The pilot path through the same routes the screens call, with the SDK replaced by a recorder.
// No request leaves this process and no key here is real.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: { countTokens: any[]; create: any[] } = { countTokens: [], create: [] };
let reply: any;
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error { status?: number; }
  class Anthropic {
    static APIError = APIError;
    constructor(public opts: unknown) {}
    messages = {
      countTokens: async (req: unknown) => { calls.countTokens.push(req); return { input_tokens: 3000 }; },
      create: async (req: unknown) => { calls.create.push(req); if (reply instanceof Error) throw reply; return reply; },
    };
  }
  return { default: Anthropic };
});
vi.mock("@anthropic-ai/sdk/helpers/zod", () => ({ zodOutputFormat: (schema: unknown) => ({ type: "json_schema", schema }) }));

import app from "./index";
import { LIVE_OFF, draftFailure } from "./messages";
import { NOTE_ONLY_ON_SAFETY_ITEM, PROMPT_VERSION } from "./report";
import { jpeg } from "./report.test";

const said = (json: unknown, stop_reason = "end_turn") => ({ content: [{ type: "text", text: JSON.stringify(json) }], stop_reason, usage: { input_tokens: 2900, output_tokens: 350 }, _request_id: "req_pilot" });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function world(extraEnv: Record<string, string> = {}) {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync(new URL("../migrations", import.meta.url)).sort()) raw.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const DB = { prepare: (sql: string) => ({ bind: (...p: never[]) => ({
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...p).changes) } }),
    first: async () => raw.prepare(sql).get(...p) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...p) }),
  }) }) } as unknown as D1Database;
  const env = { DB, SESSION_SECRET: "test-secret", ASSETS: { fetch: async () => new Response("shell") }, ...extraEnv };
  const call = async (method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const bin = body instanceof Uint8Array;
    const res = await app.request(path, { method, body: body === undefined ? undefined : bin ? body as BodyInit : JSON.stringify(body),
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { "Content-Type": bin ? "image/jpeg" : "application/json" }), ...headers } }, env);
    const text = await res.text();
    return { status: res.status, res, text, json: (res.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : null as any };
  };
  // What scripts/create-pilot.mjs writes: an empty pilot workspace, one supervisor, one technician, a hash per code.
  const pilot = (ws: string) => {
    raw.prepare("INSERT INTO workspaces (id, name, kind, created_at) VALUES (?, ?, 'pilot', '2026-12-02T09:00:00.000Z')").run(ws, `Crew ${ws}`);
    raw.prepare("INSERT INTO members (workspace_id, id, display_name, role, invite_hash) VALUES (?, 'sup_1', 'Sup of ' || ?, 'supervisor', ?)").run(ws, ws, sha(`sup-code-${ws}`));
    raw.prepare("INSERT INTO members (workspace_id, id, display_name, role, invite_hash) VALUES (?, 'tech_1', 'Tech of ' || ?, 'technician', ?)").run(ws, ws, sha(`tech-code-${ws}`));
  };
  const login = async (ws: string, who: "sup" | "tech", ip = "198.51.100.1") => {
    const r = await call("POST", "/api/login", undefined, { workspace_id: ws, invite_code: `${who}-code-${ws}` }, { "CF-Connecting-IP": ip });
    return r.res.headers.get("set-cookie")!.split(";")[0]!;
  };
  return { raw, call, pilot, login };
}

const order = { task: "Refix loose handrail bracket, stair B", site: "Castlefield Works, rear stair", contact: "Site office",
  technician_id: "tech_1", items: [
    { label: "Photo before: loose bracket", type: "photo", safety: false },
    { label: "Refix bracket with new fixings", type: "tick", safety: true },
    { label: "Photo after: bracket fixed", type: "photo", safety: false },
    { label: "Work note for the customer", type: "note", safety: false },
    { label: "Tell the site office the stair is open", type: "hand", safety: false }] };
const before = jpeg([], 2000), after = jpeg([], 3000);

// Everything the technician does on the phone, as the sync and upload requests the phone sends.
async function capture(w: ReturnType<typeof world>, tech: string, job: string) {
  const m = (n: number, kind: string, extra: object = {}) => ({ id: `mut-${job}-${n}`, job_id: job, item_n: n, base_version: 1, kind, ...extra });
  const r = await w.call("POST", "/api/sync", tech, { device_id: "device-pilot-1", mutations: [m(1, "photo", { bytes: before.length }), m(2, "tick"), m(3, "photo", { bytes: after.length }),
    m(4, "note", { text: "Old fixings pulled, two new anchors in, bracket solid now. Third bracket down also loose, not on this order." }), m(5, "handover", { received_by: "Dolores at the site office" })] });
  expect(r.json.results.map((x: any) => x.result)).toEqual(["applied", "applied", "applied", "applied", "applied"]);
  for (const [id, bytes] of [["P-01", before], ["P-02", after]] as const) {
    const t = await w.call("POST", `/api/photos/${id}/upload-token`, tech, {});
    expect((await w.call("PUT", `/api/photos/${id}/blob?token=${t.json.token}`, tech, bytes)).status).toBe(201);
  }
  return (await w.call("GET", `/api/work-orders/${job}`, tech)).json.job;
}
const modelDraft = {
  claimed_work: [{ text: "Old fixings removed and two new anchors fitted to the bracket.", refs: ["N-01", "C-02"] }, { text: "Barrier tape and cones removed from the stair on leaving.", refs: ["N-01"] }],
  observed_evidence: [{ text: "The bracket hangs away from the wall at its lower fixing.", refs: ["P-01"] }, { text: "The bracket sits against the wall with two fixing heads visible.", refs: ["P-02"] }],
  uncertain: [{ text: "How well the new anchors hold cannot be seen in a photo.", refs: ["C-02", "P-02"] }],
  missing_photos: [],
};

beforeEach(() => { calls.countTokens.length = 0; calls.create.length = 0; reply = said(modelDraft); });
afterEach(() => { vi.useRealTimers(); });

describe("pilot sign-in", () => {
  it("wrong code, unknown workspace and a sample workspace all get the same refusal; the right code opens a pilot session", async () => {
    const w = world(); w.pilot("pilot_a");
    const demo = (await w.call("POST", "/api/demo/start", undefined, {})).json.workspace_id;
    const attempt = (workspace_id: string, invite_code: string, ip: string) => w.call("POST", "/api/login", undefined, { workspace_id, invite_code }, { "CF-Connecting-IP": ip });
    const refusals = [await attempt("pilot_a", "definitely-not-the-code", "198.51.100.2"), await attempt("pilot_zz", "sup-code-pilot_a", "198.51.100.3"), await attempt(demo, "sup-code-pilot_a", "198.51.100.4")];
    for (const r of refusals) expect([r.status, r.json]).toEqual([401, { error: { code: "bad_login", message: "That workspace and invite code do not match." } }]);
    expect((await attempt("pilot_a", "short", "198.51.100.5")).status).toBe(400);
    const ok = await attempt("pilot_a", "sup-code-pilot_a", "198.51.100.6");
    expect(ok.json).toEqual({ workspace_id: "pilot_a", member: { id: "sup_1", display_name: "Sup of pilot_a", role: "supervisor" } });
    const setCookie = ok.res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/HttpOnly/i); expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).not.toContain("sup-code");                                   // the code is in no cookie
    const session = (await w.call("GET", "/api/session", setCookie.split(";")[0])).json;
    expect(session).toMatchObject({ workspace: { id: "pilot_a", kind: "pilot", expires_at: null }, member: { role: "supervisor" }, analysis_mode: "live" });
    expect(session.members.map((m: any) => m.role).sort()).toEqual(["supervisor", "technician"]);
    // Only hashes are stored, and nothing about the code is in the audit log.
    expect(JSON.stringify(w.raw.prepare("SELECT * FROM members WHERE workspace_id = 'pilot_a'").all())).not.toContain("sup-code");
    expect(w.raw.prepare("SELECT action, subject, detail FROM audit_events WHERE workspace_id = 'pilot_a'").all()).toEqual([{ action: "auth.login", subject: "sup_1", detail: null }]);
  });

  it("is rate limited: five attempts per address and workspace in fifteen minutes, then even the right code waits", async () => {
    const w = world(); w.pilot("pilot_a");
    const attempt = (code: string, ip = "203.0.113.9") => w.call("POST", "/api/login", undefined, { workspace_id: "pilot_a", invite_code: code }, { "CF-Connecting-IP": ip });
    for (let i = 0; i < 5; i++) expect((await attempt("wrong-code-000" + i)).status).toBe(401);
    const sixth = await attempt("tech-code-pilot_a");
    expect([sixth.status, sixth.json.error.code]).toEqual([429, "rate_limited"]);
    expect(sixth.res.headers.get("set-cookie")).toBeNull();
    expect((await attempt("tech-code-pilot_a", "203.0.113.10")).status).toBe(200);    // another address is not locked out
    expect(JSON.stringify(w.raw.prepare("SELECT key FROM rate_limits").all())).not.toContain("203.0.113");   // no address is stored
    w.raw.exec("UPDATE rate_limits SET window_start = window_start - 901");
    expect((await attempt("tech-code-pilot_a")).status).toBe(200);
  });

  it("sign out drops the session", async () => {
    const w = world(); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup");
    const out = await w.call("POST", "/api/session/end", sup);
    expect(out.res.headers.get("set-cookie")).toMatch(/fp_session=;/);
    expect((await w.call("GET", "/api/session")).status).toBe(401);
  });
});

describe("a pilot workspace starts empty and takes one work order", () => {
  it("has no sample data, and says exactly why live drafting is off", async () => {
    const w = world(); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup");
    expect((await w.call("GET", "/api/work-orders", sup)).json).toEqual({ day: { start_min: 420, end_min: 1080, now_min: null, sample: false }, orders: [], current: null });
    expect((await w.call("GET", "/api/work-orders/FP-2262", sup)).status).toBe(404);
    expect((await w.call("GET", "/api/session", sup)).json.live).toEqual({ available: false, reason: "no_key", message: LIVE_OFF.no_key, model: null });
    // Sample-only controls do nothing for a pilot.
    for (const p of ["/api/demo/reset", "/api/demo/device-code"]) expect((await w.call("POST", p, sup)).json.error.code).toBe("not_demo");
    expect((await w.call("POST", "/api/demo/actor", sup, { member_id: "tech_1" })).json.error.code).toBe("not_demo");
  });

  it("each reason live drafting can be off is reported with its own sentence, and available says which model", async () => {
    const w = world({ ANTHROPIC_API_KEY: "test-key-not-real", CLAUDE_MODEL: "claude-sonnet-5-5" }); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup");
    const live = async () => (await w.call("GET", "/api/session", sup)).json.live;
    expect(await live()).toEqual({ available: true, reason: null, message: null, model: "claude-sonnet-5-5" });
    w.raw.exec("UPDATE budget SET kill = 1");
    expect(await live()).toMatchObject({ available: false, reason: "kill_switch", message: LIVE_OFF.kill_switch });
    w.raw.exec("UPDATE budget SET kill = 0, settled_nano = cap_nano");
    expect(await live()).toMatchObject({ available: false, reason: "cap_reached", message: LIVE_OFF.cap_reached });
    w.raw.exec("UPDATE budget SET settled_nano = 0; DELETE FROM budget");
    expect(await live()).toMatchObject({ available: false, reason: "ledger_unavailable", message: LIVE_OFF.ledger_unavailable });
    // Every reason has a sentence a person can act on, and none of them is the same sentence.
    const reasons = ["demo", "no_key", "stale_prices", "ledger_unavailable", "kill_switch", "cap_reached"];
    expect(new Set(reasons.map((r) => LIVE_OFF[r])).size).toBe(reasons.length);
    for (const code of ["prompt_too_large", "unknown_model", "refusal", "truncated", "malformed", "timeout", "provider_error"]) expect(draftFailure(code)).not.toContain("did not finish (");
    expect(draftFailure("something_new")).toBe("The draft did not finish (something_new).");
  });

  it("stale prices switch live drafting off", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-06-01T10:00:00Z"));
    const w = world({ ANTHROPIC_API_KEY: "test-key-not-real" }); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup");
    expect((await w.call("GET", "/api/session", sup)).json.live).toMatchObject({ available: false, reason: "stale_prices", message: LIVE_OFF.stale_prices });
  });

  it("a supervisor creates the work order; a technician cannot; the sample cannot; inputs are capped and validated", async () => {
    const w = world(); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup"), tech = await w.login("pilot_a", "tech");
    expect((await w.call("POST", "/api/work-orders", tech, order)).status).toBe(403);
    const demo = (await w.call("POST", "/api/demo/start", undefined, { role: "supervisor" })).res.headers.get("set-cookie")!.split(";")[0]!;
    const refused = await w.call("POST", "/api/work-orders", demo, { ...order, technician_id: "t0" });
    expect([refused.status, refused.json.error.code]).toEqual([403, "not_pilot"]);
    expect((await w.call("GET", "/api/work-orders", demo)).json.orders).toHaveLength(36);          // the sample's day is untouched
    const line = order.items[1]!;
    for (const bad of [{ ...order, task: "ab" }, { ...order, site: "x".repeat(161) }, { ...order, items: [] }, { ...order, items: Array(21).fill(line) },
      { ...order, items: [{ ...line, label: "x".repeat(121) }] }, { ...order, items: [{ ...line, type: "video" }] }, { ...order, start_min: 2000 }])
      expect((await w.call("POST", "/api/work-orders", sup, bad)).status).toBe(400);
    expect((await w.call("POST", "/api/work-orders", sup, { ...order, technician_id: "sup_1" })).json.error.code).toBe("unknown_technician");
    expect((await w.call("POST", "/api/work-orders", sup, { ...order, technician_id: "t0" })).json.error.code).toBe("unknown_technician");

    const made = await w.call("POST", "/api/work-orders", sup, order);
    expect(made.status).toBe(201);
    expect(made.json.job).toMatchObject({ id: "FP-1001", task: order.task, site: order.site, contact: "Site office", technician: "Tech of pilot_a", status: "On site", data_version: 1 });
    expect(made.json.job.items.map((i: any) => [i.n, i.type, i.state, i.safety, i.version])).toEqual([[1, "photo", "todo", false, 1], [2, "tick", "todo", true, 1], [3, "photo", "todo", false, 1], [4, "note", "todo", false, 1], [5, "hand", "todo", false, 1]]);
    expect((await w.call("GET", "/api/work-orders", tech)).json).toMatchObject({ current: "FP-1001", orders: [{ id: "FP-1001", live: true }] });
    expect(w.raw.prepare("SELECT action, subject FROM audit_events WHERE action = 'order.create'").all()).toEqual([{ action: "order.create", subject: "FP-1001" }]);
    // The workspace holds 50 at most.
    w.raw.exec("INSERT INTO work_orders (workspace_id, id, technician_id, task, site, start_min, end_min, status) SELECT 'pilot_a', 'FP-9' || substr('000' || value, -3), 'tech_1', 't', 's', 1, 2, 'Scheduled' FROM json_each('[" + Array.from({ length: 49 }, (_, i) => i).join(",") + "]')");
    expect((await w.call("POST", "/api/work-orders", sup, order)).json.error.code).toBe("limit_reached");
  });

  it("tenant boundary: one pilot cannot read another's job, photos or report, nor can the sample, in either direction", async () => {
    const w = world({ ANTHROPIC_API_KEY: "test-key-not-real" }); w.pilot("pilot_a"); w.pilot("pilot_b");
    const supA = await w.login("pilot_a", "sup"), techA = await w.login("pilot_a", "tech"), supB = await w.login("pilot_b", "sup"), techB = await w.login("pilot_b", "tech");
    await w.call("POST", "/api/work-orders", supA, order);
    await capture(w, techA, "FP-1001");
    const jobA = (await w.call("GET", "/api/work-orders/FP-1001", techA)).json.job;
    expect((await w.call("POST", "/api/work-orders/FP-1001/report", techA, { idempotency_key: "pilot-a-draft-1", photo_ids: ["P-01", "P-02"], data_version: jobA.data_version })).status).toBe(202);
    const demo = (await w.call("POST", "/api/demo/start", undefined, { role: "supervisor" })).res.headers.get("set-cookie")!.split(";")[0]!;
    for (const outsider of [supB, techB, demo]) {
      for (const p of ["/api/work-orders/FP-1001", "/api/photos/P-02/blob", "/api/jobs/pilot-a-draft-1"]) expect((await w.call("GET", p, outsider)).status, p).toBe(404);
      expect((await w.call("GET", "/api/work-orders/FP-1001/revisions", outsider)).json.revisions).toEqual([]);
      // A supervisor elsewhere is told the revision does not exist; a technician is refused by role before anything is looked up.
      expect((await w.call("POST", "/api/work-orders/FP-1001/revisions/1/approve", outsider)).status).toBe(outsider === techB ? 403 : 404);
    }
    expect((await w.call("GET", "/api/work-orders", supB)).json).toMatchObject({ orders: [], current: null });
    // B's own first order gets its own number 1001, and B's technician cannot write to it through A's IDs.
    expect((await w.call("POST", "/api/work-orders", supB, order)).json.job.id).toBe("FP-1001");
    expect((await w.call("GET", "/api/work-orders/FP-1001", techB)).json.job.office.actions).toBe(0);
    // A pilot session cannot read the sample's job either.
    expect((await w.call("GET", "/api/work-orders/FP-2262", supA)).status).toBe(404);
  });
});

describe("the live report step for a pilot (mocked SDK)", () => {
  it("the whole journey: work order, capture, live draft with the photos sent as images, approval, customer link, acceptance", async () => {
    const w = world({ ANTHROPIC_API_KEY: "test-key-not-real", CLAUDE_MODEL: "claude-sonnet-5-5" }); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup"), tech = await w.login("pilot_a", "tech");
    await w.call("POST", "/api/work-orders", sup, order);
    const job = await capture(w, tech, "FP-1001");
    expect(job.items.every((i: any) => i.state === "done")).toBe(true);

    const draft = await w.call("POST", "/api/work-orders/FP-1001/report", tech, { idempotency_key: "pilot-draft-0001", photo_ids: ["P-01", "P-02"], data_version: job.data_version });
    expect(draft.status).toBe(202);
    expect(draft.json.job).toMatchObject({ status: "reviewable", mode: "live", error: null });
    expect(JSON.parse(draft.json.job.result)).toMatchObject({ rev: 1, model: "claude-sonnet-5-5", prompt_version: PROMPT_VERSION, rejected: 0 });

    // Exactly one paid request, and it carried both photos as the bytes that were uploaded.
    expect(calls.create).toHaveLength(1);
    const content = calls.create[0].messages[0].content as any[];
    expect(calls.create[0]).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 4000 });
    expect(content.filter((b) => b.type === "image").map((b) => b.source)).toEqual([
      { type: "base64", media_type: "image/jpeg", data: Buffer.from(before).toString("base64") }, { type: "base64", media_type: "image/jpeg", data: Buffer.from(after).toString("base64") }]);
    expect(content.filter((b) => b.type === "text" && b.text.includes('image="follows"'))).toHaveLength(2);
    expect(content[0].text).toContain('<checklist_item id="C-02" type="tick" photo_required="no" safety_relevant="yes" state="done">Refix bracket with new fixings</checklist_item>');
    expect(calls.countTokens[0].messages).toBe(calls.create[0].messages);

    // The result is labeled live, with model and prompt version, and never as a recorded example.
    const [r] = (await w.call("GET", "/api/work-orders/FP-1001/revisions", sup)).json.revisions;
    expect(r.content.generated).toEqual({ mode: "live", label: null, model: "claude-sonnet-5-5", prompt_version: PROMPT_VERSION, run_id: "pilot_a:pilot-draft-0001" });
    expect(JSON.stringify(r.content)).not.toContain("Recorded example");
    // The same gate as the sample: what the model saw in a shown photo stands; the note-only claim on the safety item is held.
    expect(r.content.sections.observed.map((e: any) => e.refs)).toEqual([["P-01"], ["P-02"]]);
    expect(r.content.sections.claimed.map((e: any) => e.refs)).toEqual([["N-01"]]);
    expect(r.content.sections.uncertain[0]).toMatchObject({ refs: ["N-01", "C-02"], flag: NOTE_ONLY_ON_SAFETY_ITEM });
    expect(w.raw.prepare("SELECT purpose, model, status FROM ledger").all()).toEqual([{ purpose: "report", model: "claude-sonnet-5-5", status: "settled" }]);

    // Review states work as in the sample: the technician cannot approve, the supervisor can, then the customer accepts.
    expect((await w.call("POST", "/api/work-orders/FP-1001/revisions/1/approve", tech)).status).toBe(403);
    expect((await w.call("POST", "/api/work-orders/FP-1001/revisions/1/approve", sup)).status).toBe(200);
    const link = await w.call("POST", "/api/work-orders/FP-1001/share", sup, {});
    const pub = await w.call("GET", `/api/public/report/${link.json.token}`);
    expect(pub.json).toMatchObject({ state: "approved", job_id: "FP-1001", rev: 1, approved_by: "Sup of pilot_a", content: { generated: { mode: "live", label: null } } });
    expect((await w.call("GET", `/api/public/report/${link.json.token}/photos/P-02`)).res.headers.get("content-type")).toBe("image/jpeg");
    expect((await w.call("POST", `/api/public/report/${link.json.token}/ack`, undefined, { rev: 1, name: "Dolores Achterberg", accept: true })).status).toBe(201);
    // Asking again with the same key is not a second paid call.
    expect((await w.call("POST", "/api/work-orders/FP-1001/report", tech, { idempotency_key: "pilot-draft-0001", photo_ids: ["P-01", "P-02"], data_version: job.data_version })).json.reused).toBe(true);
    expect(calls.create).toHaveLength(1);
  });

  it("when live drafting is off the request is refused with the reason, no job is created and nothing recorded stands in", async () => {
    const w = world(); w.pilot("pilot_a");                                   // no key
    const sup = await w.login("pilot_a", "sup"), tech = await w.login("pilot_a", "tech");
    await w.call("POST", "/api/work-orders", sup, order);
    const job = await capture(w, tech, "FP-1001");
    const ask = (key: string, cookie = tech) => w.call("POST", "/api/work-orders/FP-1001/report", cookie, { idempotency_key: key, photo_ids: ["P-01", "P-02"], data_version: job.data_version });
    const off = await ask("pilot-draft-nokey");
    expect([off.status, off.json.error]).toEqual([503, { code: "live_unavailable", message: LIVE_OFF.no_key, reason: "no_key" }]);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM jobs").get()).toEqual({ n: 0 });
    expect((await w.call("GET", "/api/work-orders/FP-1001/revisions", sup)).json.revisions).toEqual([]);
    expect(calls.countTokens.length + calls.create.length).toBe(0);
  });

  it("a refusal, a cut-off reply and a provider error fail the job with a plain sentence and write no revision", async () => {
    const w = world({ ANTHROPIC_API_KEY: "test-key-not-real" }); w.pilot("pilot_a");
    const sup = await w.login("pilot_a", "sup"), tech = await w.login("pilot_a", "tech");
    await w.call("POST", "/api/work-orders", sup, order);
    const job = await capture(w, tech, "FP-1001");
    const ask = (key: string) => w.call("POST", "/api/work-orders/FP-1001/report", tech, { idempotency_key: key, photo_ids: ["P-01", "P-02"], data_version: job.data_version });
    reply = { ...said(modelDraft, "refusal"), content: [] };
    expect((await ask("pilot-fail-0001")).json.job).toMatchObject({ status: "failed", error: "refusal", mode: "live" });
    reply = said(modelDraft, "max_tokens");
    expect((await ask("pilot-fail-0002")).json.job).toMatchObject({ status: "failed", error: "truncated" });
    reply = new Error("socket hang up");
    expect((await ask("pilot-fail-0003")).json.job).toMatchObject({ status: "failed", error: "provider_error" });
    expect((await w.call("GET", "/api/work-orders/FP-1001/revisions", sup)).json.revisions).toEqual([]);
    expect(draftFailure("refusal")).toContain("declined");
    // The kill switch stops the next request before any call.
    w.raw.exec("UPDATE budget SET kill = 1");
    const before2 = calls.create.length;
    expect((await ask("pilot-fail-0004")).json.error).toMatchObject({ code: "live_unavailable", reason: "kill_switch" });
    expect(calls.create.length).toBe(before2);
  });

  it("the public sample stays recorded whatever is bound: a key on the server changes nothing for it", async () => {
    const w = world({ ANTHROPIC_API_KEY: "test-key-not-real", CLAUDE_MODEL: "claude-sonnet-5-5" });
    const demo = (await w.call("POST", "/api/demo/start", undefined, {})).res.headers.get("set-cookie")!.split(";")[0]!;
    const session = (await w.call("GET", "/api/session", demo)).json;
    expect(session).toMatchObject({ analysis_mode: "recorded", live: { available: false, reason: "demo", message: LIVE_OFF.demo } });
    const m = (n: number, kind: string, extra: object = {}) => ({ id: `demo-mut-${n}`, job_id: "FP-2262", item_n: n, base_version: 1, kind, ...extra });
    await w.call("POST", "/api/sync", demo, { device_id: "device-demo-1", mutations: [m(3, "tick"), m(4, "tick"), m(5, "photo", { bytes: 30 }), m(6, "photo", { bytes: 30 }), m(7, "note", { text: "Done." }), m(8, "handover", { received_by: "M. O-H" })] });
    for (const id of ["P-02", "P-03"]) { const t = await w.call("POST", `/api/photos/${id}/upload-token`, demo, {}); await w.call("PUT", `/api/photos/${id}/blob?token=${t.json.token}`, demo, jpeg()); }
    const job = (await w.call("GET", "/api/work-orders/FP-2262", demo)).json.job;
    const draft = await w.call("POST", "/api/work-orders/FP-2262/report", demo, { idempotency_key: "demo-draft-0001", photo_ids: ["P-01", "P-02", "P-03"], data_version: job.data_version });
    expect(draft.json.job).toMatchObject({ status: "reviewable", mode: "recorded" });
    const [r] = (await w.call("GET", "/api/work-orders/FP-2262/revisions", demo)).json.revisions;
    expect(r.content.generated).toMatchObject({ mode: "recorded", label: "Recorded example, not a live analysis", model: "recorded-fixture" });
    expect(calls.countTokens.length + calls.create.length).toBe(0);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 0 });
  });
});

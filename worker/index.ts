// HTTP surface: same-origin /api/* plus the app shell. Contract: docs/API.md.
// Every handler below the session gate reads c.var.s and scopes its SQL by s.ws.
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { d1, newId, readSession, sha256Hex, signSession, type Session } from "./lib";
import { DEFAULT_MODEL, Mutation, RECORDED_LABEL, addRevision, createOrder, applyMutation, getJob, jobView, kickWaitingJobs, listOrders, listRevisions, readPhoto, reconcile, runJob, seedDemo, storePhoto, wipeWorkspace, type Role, type Sql } from "./domain";
import { ACTORS, DAY_END_MIN, DAY_START_MIN, SAMPLE_NOW_MIN } from "./fixture";
import { MAX_PHOTO_BYTES, PROMPT_VERSION, ReportInputBody, SectionsBody, checkDraft, jpegProblem, knownFrom, reportCall, sectionsToDraft, unfinished, validateDraft } from "./report";
import { PaidCallRefused, meteredClaude, pricesStale } from "./meter";
import { LIVE_OFF } from "./messages";

type Env = { ADMIN_TOKEN?: string; DB: D1Database; ASSETS: { fetch(req: Request | URL | string): Promise<Response> }; SESSION_SECRET?: string; ANTHROPIC_API_KEY?: string; CLAUDE_MODEL?: string };
type Who = Omit<Session, "role"> & { role: Role; name: string; db: Sql };
type App = { Bindings: Env; Variables: { s: Who } };
type C = Context<App>;

const COOKIE = "fp_session";
const DEMO_TTL_MS = 24 * 3600 * 1000;
const PILOT_TTL_MS = 14 * 24 * 3600 * 1000;   // a pilot member signs in again after two weeks
const MAX_PILOT_ORDERS = 50;                   // work orders one pilot workspace may hold
const MAX_DEMO_WORKSPACES = 400;   // refuse new demos beyond this until old ones expire
const MAX_BODY = 16 * 1024;
const UPLOAD_TOKEN_MS = 5 * 60 * 1000;
const APP_ROUTES = /^\/(|pricing|login|orders\/new|report|work|report\/FP-\d{1,6}|r\/[A-Za-z0-9_-]{20,64})$/;
const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY" };

type Status = 400 | 401 | 402 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 500 | 503;
const fail = (c: C, status: Status, code: string, message: string, extra: object = {}) => c.json({ error: { code, message, ...extra } }, status);
const now = () => new Date().toISOString();
const audit = (s: { db: Sql; ws: string; member: string }, action: string, subject: string, detail?: object) =>
  s.db.run("INSERT INTO audit_events (workspace_id, at, actor, action, subject, detail) VALUES (?,?,?,?,?,?)", s.ws, now(), s.member, action, subject, detail ? JSON.stringify(detail) : null);

async function body<S extends z.ZodType>(c: C, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; res: Response }> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, res: fail(c, 400, "bad_request", "The request body is not valid.", { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }) };
}
const Key = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

// The cookie carries workspace and member only. The role in it is a least-privilege placeholder:
// the real role is read from the members table on every request.
const sessionFor = (ws: string, member: string, exp: number, kind: Session["kind"] = "demo"): Session => ({ ws, member, role: "reader", kind, exp });
async function startSession(c: C, s: Session) {
  setCookie(c, COOKIE, await signSession(c.env.SESSION_SECRET!, s), {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: Math.floor((s.exp - Date.now()) / 1000), secure: new URL(c.req.url).protocol === "https:" });
}
// Fixed-window rate limit. Returns false once the key has been used more than max times in the window.
async function allow(db: Sql, key: string, max: number, windowSec: number): Promise<boolean> {
  const t = Math.floor(Date.now() / 1000);
  await db.run(`INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1) ON CONFLICT(key) DO UPDATE SET
    count = CASE WHEN window_start + ?3 <= ?2 THEN 1 ELSE count + 1 END, window_start = CASE WHEN window_start + ?3 <= ?2 THEN ?2 ELSE window_start END`, key, t, windowSec);
  return ((await db.first<{ count: number }>("SELECT count FROM rate_limits WHERE key = ?", key))?.count ?? 0) <= max;
}
// Compares every character whatever the inputs are, so the time taken does not say where two strings differ.
const sameText = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return d === 0; };
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// Jobs run after the response where the runtime allows it; tests have no execution context and run them inline.
async function background(c: C, work: Promise<unknown>) {
  try { c.executionCtx.waitUntil(work); } catch { await work; }
}

const app = new Hono<App>();

app.onError((e, c) => { console.error(e instanceof Error ? e.message : "error"); return fail(c, 500, "server_error", "Something went wrong on the server. Nothing was changed."); });
app.use("/api/*", (c, next) => {
  const photo = /^\/api\/photos\/[^/]+\/blob$/.test(c.req.path);
  return bodyLimit({ maxSize: photo ? MAX_PHOTO_BYTES : MAX_BODY,
    onError: (c2) => c2.json({ error: { code: "too_large", message: photo ? "A photo may be at most 300 KB after compression." : "The request body is larger than 16 KB." } }, 413) })(c, next);
});
app.use("/api/*", async (c, next) => {
  if (!c.env.SESSION_SECRET) return fail(c, 500, "not_configured", "SESSION_SECRET is not set on the server.");
  if (c.req.method !== "GET") {
    // Cookie auth: refuse cross-site writes outright.
    const origin = c.req.header("Origin");
    if (origin && new URL(origin).host !== new URL(c.req.url).host) return fail(c, 403, "cross_origin", "Cross-site requests are not accepted.");
  }
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex");
  for (const [k, v] of Object.entries(HEADERS)) c.header(k, v);
});

/* ---------- public demo, no sign-up ---------- */

app.post("/api/demo/start", async (c) => {
  const b = await body(c, z.object({ role: z.enum(["technician", "supervisor", "dispatcher"]).default("technician") }).default({ role: "technician" }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB);
  // Sweep expired demo workspaces, then refuse if the table is still full.
  const stale = await db.all<{ id: string }>("SELECT id FROM workspaces WHERE kind = 'demo' AND expires_at < ? LIMIT 20", now());
  for (const w of stale) await wipeWorkspace(db, w.id, true);
  const live = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM workspaces WHERE kind = 'demo'");
  if ((live?.n ?? 0) >= MAX_DEMO_WORKSPACES) return fail(c, 503, "demo_full", "The sample is at capacity. Try again later.");
  const ws = newId("demo"), exp = Date.now() + DEMO_TTL_MS;
  await db.run("INSERT INTO workspaces (id, name, kind, created_at, expires_at) VALUES (?, 'Sample crew', 'demo', ?, ?)", ws, now(), new Date(exp).toISOString());
  const counts = await seedDemo(db, ws);
  const m = (await db.first<{ id: string; display_name: string; role: Role }>("SELECT id, display_name, role FROM members WHERE workspace_id = ? AND role = ? ORDER BY id LIMIT 1", ws, b.data.role))!;
  await startSession(c, sessionFor(ws, m.id, exp));
  await audit({ db, ws, member: m.id }, "demo.start", ws);
  return c.json({ workspace_id: ws, member: m, counts, expires_at: new Date(exp).toISOString() }, 201);
});

// A second device joins the same sample workspace with a one-time code shown on the first. Demo only.
app.post("/api/demo/join", async (c) => {
  const b = await body(c, z.object({ code: z.string().min(20).max(64) }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB);
  const w = await db.first<{ id: string; expires_at: string }>("SELECT id, expires_at FROM workspaces WHERE kind = 'demo' AND join_hash = ? AND expires_at > ?", await sha256Hex(b.data.code), now());
  if (!w) return fail(c, 404, "not_found", "That device code is not valid any more. Ask for a new one on the first device.");
  await db.run("UPDATE workspaces SET join_hash = NULL WHERE id = ?", w.id);
  await startSession(c, sessionFor(w.id, "t0", Date.parse(w.expires_at)));
  await audit({ db, ws: w.id, member: "t0" }, "demo.join", w.id);
  return c.json({ workspace_id: w.id }, 201);
});

/* ---------- pilot sign-in: workspace ID plus invite code ---------- */

// Pilot workspaces are created by the operator (scripts/create-pilot.mjs). There is no sign-up and no password reset.
// The failure message is the same whether the workspace does not exist, is not a pilot, or the code is wrong.
app.post("/api/login", async (c) => {
  const b = await body(c, z.object({ workspace_id: z.string().trim().min(1).max(64), invite_code: z.string().trim().min(8).max(128) }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB);
  const from = (await sha256Hex(`${c.env.SESSION_SECRET}|login|${c.req.header("CF-Connecting-IP") ?? "unknown"}`)).slice(0, 24);
  if (!(await allow(db, `login:${from}:${b.data.workspace_id}`, 5, 900))) return fail(c, 429, "rate_limited", "Too many sign-in attempts. Wait 15 minutes and try again.");
  const members = await db.all<{ id: string; display_name: string; role: Role; invite_hash: string }>(
    "SELECT m.id, m.display_name, m.role, m.invite_hash FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND w.kind = 'pilot' AND m.invite_hash IS NOT NULL", b.data.workspace_id);
  const given = await sha256Hex(b.data.invite_code);
  let m: (typeof members)[number] | undefined;
  for (const x of members) if (sameText(x.invite_hash, given)) m = x;   // every row is compared: no early exit
  if (!m) return fail(c, 401, "bad_login", "That workspace and invite code do not match.");
  await startSession(c, sessionFor(b.data.workspace_id, m.id, Date.now() + PILOT_TTL_MS, "pilot"));
  await audit({ db, ws: b.data.workspace_id, member: m.id }, "auth.login", m.id);
  return c.json({ workspace_id: b.data.workspace_id, member: { id: m.id, display_name: m.display_name, role: m.role } });
});

/* ---------- pilot interest: write-only, stored privately ---------- */

// There is no route that reads this table. Two caps: per visitor and overall. The visitor is the connecting IP address,
// stored only as a keyed hash (HMAC-like: SHA-256 over the server secret and the address), never the address itself.
// ponytail: an IP is a coarse identity (shared offices, mobile carriers). Put Turnstile in front if the form is abused.
const PILOT_PER_HOUR = 20, PILOT_PER_VISITOR_PER_HOUR = 3;
app.post("/api/pilot-interest", async (c) => {
  const b = await body(c, z.object({ email: z.string().trim().max(200).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/), organisation: z.string().trim().min(2).max(120), note: z.string().trim().max(1000).optional(), consent: z.literal(true) }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB), since = new Date(Date.now() - 3600_000).toISOString();
  const visitor = (await sha256Hex(`${c.env.SESSION_SECRET}|pilot|${c.req.header("CF-Connecting-IP") ?? "unknown"}`)).slice(0, 32);
  const mine = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM pilot_interest WHERE visitor_hash = ? AND at > ?", visitor, since);
  if ((mine?.n ?? 0) >= PILOT_PER_VISITOR_PER_HOUR) return fail(c, 429, "too_many", "You have already sent this form a few times in the last hour. We have your details.");
  const recent = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM pilot_interest WHERE at > ?", since);
  if ((recent?.n ?? 0) >= PILOT_PER_HOUR) return fail(c, 429, "too_many", "Too many requests in the last hour. Please try again later.");
  await db.run("INSERT INTO pilot_interest (at, email, organisation, note, consent, visitor_hash) VALUES (?,?,?,?,1,?)", now(), b.data.email, b.data.organisation, b.data.note || null, visitor);
  return c.json({ received: true }, 201);
});

/* ---------- customer link: public, token only ---------- */

async function linked(c: C) {
  const db = d1(c.env.DB);
  const l = await db.first<{ workspace_id: string; id: string; job_id: string; expires_at: string; revoked_at: string | null }>(
    "SELECT workspace_id, id, job_id, expires_at, revoked_at FROM share_links WHERE token_hash = ?", await sha256Hex(c.req.param("token") ?? ""));
  if (!l) return { res: fail(c, 404, "not_found", "This link is not valid.") };
  if (l.revoked_at) return { res: fail(c, 410, "revoked", "This link was withdrawn by the company that sent it.") };
  if (l.expires_at <= now()) return { res: fail(c, 410, "expired", "This link has expired. Ask the company for a new one.") };
  // Only the one approved revision of the one linked job is ever read through a token.
  const rev = (await listRevisions(db, l.workspace_id, l.job_id)).find((r) => r.status === "approved") ?? null;
  return { db, link: l, rev };
}

app.get("/api/public/report/:token", async (c) => {
  const x = await linked(c);
  if ("res" in x) return x.res;
  if (!x.rev) return c.json({ state: "in_revision", job_id: x.link.job_id, expires_at: x.link.expires_at });
  const r = x.rev;
  return c.json({ state: "approved", job_id: x.link.job_id, expires_at: x.link.expires_at, rev: r.rev, content: r.content, approved_by: r.approved_by, approved_at: r.approved_at,
    acknowledgement: r.acknowledgement && !r.acknowledgement.voided_at ? { name: r.acknowledgement.name, at: r.acknowledgement.at } : null });
});

app.get("/api/public/report/:token/photos/:id", async (c) => {
  const x = await linked(c);
  if ("res" in x) return x.res;
  if (!x.rev?.content.photos.some((p) => p.id === c.req.param("id"))) return fail(c, 404, "not_found", "That photo is not part of this report.");
  const p = await readPhoto(x.db, x.link.workspace_id, c.req.param("id"));
  return p ? c.body(p.bytes as never, 200, { "Content-Type": p.mime, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" }) : fail(c, 404, "not_found", "That photo is not stored.");
});

app.post("/api/public/report/:token/ack", async (c) => {
  const x = await linked(c);
  if ("res" in x) return x.res;
  const b = await body(c, z.object({ rev: z.number().int().min(1), name: z.string().trim().min(2).max(80), accept: z.literal(true) }));
  if (!b.ok) return b.res;
  if (!x.rev || x.rev.rev !== b.data.rev) return fail(c, 409, "revision_changed", "The report changed after you opened it. Reload to read the current revision before accepting.");
  const t = now(), ws = x.link.workspace_id;
  const fresh = await x.db.run("INSERT OR IGNORE INTO acknowledgements (workspace_id, job_id, rev, name, at) VALUES (?,?,?,?,?)", ws, x.link.job_id, b.data.rev, b.data.name, t);
  if (fresh === 1) await audit({ db: x.db, ws, member: `customer:${x.link.id}` }, "report.acknowledge", x.link.job_id, { rev: b.data.rev, name: b.data.name });
  const a = (await x.db.first<{ name: string; at: string }>("SELECT name, at FROM acknowledgements WHERE workspace_id = ? AND job_id = ? AND rev = ?", ws, x.link.job_id, b.data.rev))!;
  return c.json({ acknowledgement: a, rev: b.data.rev }, fresh === 1 ? 201 : 200);
});

/* ---------- operator only: the spend ledger and the evaluation run ---------- */

// Not part of any workspace and never linked from the app. Disabled (404) unless ADMIN_TOKEN is set as a secret.
// A session is neither needed nor accepted in place of the token.
async function operator(c: C): Promise<Response | null> {
  if (!c.env.ADMIN_TOKEN) return fail(c, 404, "not_found", "No such endpoint.");
  // Compare digests so the comparison does not depend on where the strings differ.
  if (await sha256Hex(c.req.header("X-Admin-Token") ?? "") !== await sha256Hex(c.env.ADMIN_TOKEN)) return fail(c, 401, "bad_token", "A valid X-Admin-Token header is required.");
  return null;
}

app.get("/api/admin/ledger", async (c) => {
  const no = await operator(c);
  if (no) return no;
  const db = d1(c.env.DB);
  return c.json({
    budget: await db.first("SELECT cap_nano, settled_nano, reserved_nano, kill FROM budget WHERE id = 1"),
    by_status: await db.all("SELECT status, COUNT(*) AS runs, COALESCE(SUM(reserved_nano), 0) AS reserved_nano, COALESCE(SUM(settled_nano), 0) AS settled_nano FROM ledger GROUP BY status ORDER BY status"),
    recent: await db.all("SELECT run_id, created_at, purpose, model, prompt_version, status, reserved_nano, settled_nano, input_tokens, output_tokens, stop_reason FROM ledger ORDER BY created_at DESC LIMIT 50"),
    key_configured: !!c.env.ANTHROPIC_API_KEY,
  });
});

// One labeled evaluation case through the real report step: the same system prompt, user-turn builder, output schema
// and token allowance as the live job (reportCall), the same metered call, then the same gate (validateDraft).
// It writes nothing but its ledger row: no workspace, job, revision or audit row. No photos are sent, because an
// evaluation input carries none; every photo is therefore listed to the model as "not shown".
app.post("/api/admin/eval", async (c) => {
  const no = await operator(c);
  if (no) return no;
  const b = await body(c, z.object({ run_id: z.string().regex(/^[A-Za-z0-9_.:-]{8,64}$/), model: z.string().min(1).max(64), input: ReportInputBody }));
  if (!b.ok) return b.res;
  const started = Date.now(), call = reportCall(b.data.input, []);
  // The user route does not draft while a checklist item is todo or open. An evaluation may still run such an input;
  // the response says so, so nobody mistakes the result for something a user could have been shown.
  const open = unfinished(b.data.input.checklist);
  const live_would_refuse = open.length ? { code: "checklist_open", items: open } : null;
  let r;
  try {
    r = await meteredClaude(c.env, d1(c.env.DB), { runId: b.data.run_id, purpose: "eval", model: b.data.model, ...call.request });
  } catch (e) {
    if (e instanceof PaidCallRefused) return c.json({ error: { code: e.reason } }, 402);
    // Provider text can carry case content, so only a code leaves the Worker. The ledger row says released or unknown.
    return c.json({ error: { code: "provider_error" } }, 502);
  }
  // detail names schema paths and rule codes only (see meter.ts), never model text.
  if (!r.ok) return c.json({ ok: false, reason: r.reason, ...(r.detail ? { detail: r.detail } : {}), cost_nano: r.costNano });
  const checked = validateDraft(r.data, b.data.input, call.shown);
  return c.json({ ok: true,
    // Post-validation, in the Draft layout the scorer reads. Entries the gate moved carry a flag; rejected ones are listed apart.
    output: { claimed_work: checked.sections.claimed, observed_evidence: checked.sections.observed, uncertain: checked.sections.uncertain, missing_photos: checked.sections.missing, rejected: checked.rejected },
    raw: r.data, model: r.model, prompt_version: PROMPT_VERSION, cost_nano: r.costNano, latency_ms: Date.now() - started, live_would_refuse });
});

/* ---------- session gate ---------- */

const OPEN = /^\/api\/(demo\/(start|join)|login$|public\/|pilot-interest$|admin\/)/;
app.use("/api/*", async (c, next) => {
  if (OPEN.test(c.req.path)) return next();
  const s = await readSession(c.env.SESSION_SECRET!, getCookie(c, COOKIE));
  if (!s) return fail(c, 401, "no_session", "No session. Start the sample to continue.");
  const db = d1(c.env.DB);
  // Role and membership come from the database on every request, not from the cookie.
  const m = await db.first<{ display_name: string; role: Role; kind: Session["kind"] }>(
    "SELECT m.display_name, m.role, w.kind FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.id = ?", s.ws, s.member);
  if (!m) return fail(c, 401, "no_session", "This sample workspace has expired. Start a new one.");
  c.set("s", { ...s, role: m.role, kind: m.kind, name: m.display_name, db });
  await next();
});

// A pilot workspace drafts live or not at all: it never falls back to the recorded example. The sample is always recorded.
const mode = (c: C) => (c.var.s.kind === "pilot" ? "live" : "recorded");
// Whether a live draft can be requested now, and if not, the one reason. Checked again by the meter when the call is made.
async function liveState(c: C): Promise<{ available: boolean; reason: string | null; message: string | null; model: string | null }> {
  const off = (reason: string) => ({ available: false, reason, message: LIVE_OFF[reason]!, model: null });
  if (c.var.s.kind !== "pilot") return off("demo");
  if (!c.env.ANTHROPIC_API_KEY) return off("no_key");
  if (pricesStale()) return off("stale_prices");
  const b = await c.var.s.db.first<{ cap_nano: number; settled_nano: number; reserved_nano: number; kill: number }>("SELECT cap_nano, settled_nano, reserved_nano, kill FROM budget WHERE id = 1").catch(() => null);
  if (!b) return off("ledger_unavailable");
  if (b.kill) return off("kill_switch");
  if (b.settled_nano + b.reserved_nano >= b.cap_nano) return off("cap_reached");
  return { available: true, reason: null, message: null, model: c.env.CLAUDE_MODEL ?? DEFAULT_MODEL };
}
const denied = (c: C, needs: string) => fail(c, 403, "forbidden", `${c.var.s.name} is signed in as ${c.var.s.role}. Only ${needs} can do this.`);
const isCrew = (s: Who) => s.role === "technician" || s.role === "supervisor";

app.post("/api/demo/reset", async (c) => {
  const s = c.var.s;
  if (s.kind !== "demo") return fail(c, 403, "not_demo", "Only a sample workspace can be reset.");
  const counts = await seedDemo(s.db, s.ws);
  await audit(s, "demo.reset", s.ws);
  return c.json({ workspace_id: s.ws, counts });
});

// Lets a visitor try each role. Demo only: a pilot member's role is set by the owner, not chosen.
app.post("/api/demo/actor", async (c) => {
  const s = c.var.s;
  if (s.kind !== "demo") return fail(c, 403, "not_demo", "Only a sample workspace can switch actor.");
  const b = await body(c, z.object({ member_id: z.string().max(64) }));
  if (!b.ok) return b.res;
  const m = await s.db.first<{ id: string; display_name: string; role: Role }>("SELECT id, display_name, role FROM members WHERE workspace_id = ? AND id = ?", s.ws, b.data.member_id);
  if (!m || !ACTORS.includes(m.id)) return fail(c, 404, "not_found", "No such sample actor in this workspace.");
  await startSession(c, sessionFor(s.ws, m.id, s.exp));
  await audit(s, "demo.actor", m.id);
  return c.json({ member: m });
});

app.post("/api/demo/device-code", async (c) => {
  const s = c.var.s;
  if (s.kind !== "demo") return fail(c, 403, "not_demo", "Only a sample workspace can add a device this way.");
  const code = randomToken();
  await s.db.run("UPDATE workspaces SET join_hash = ? WHERE id = ?", await sha256Hex(code), s.ws);
  await audit(s, "demo.device_code", s.ws);
  return c.json({ code }, 201);
});

app.post("/api/session/end", (c) => { deleteCookie(c, COOKIE, { path: "/" }); return c.json({ ended: true }); });

/* ---------- reads ---------- */

app.get("/api/session", async (c) => {
  const s = c.var.s;
  const all = await s.db.all<{ id: string; display_name: string; role: Role }>("SELECT id, display_name, role FROM members WHERE workspace_id = ? ORDER BY id", s.ws);
  // The sample lets a visitor act as three of its people. A pilot lists its real members, so a work order can be assigned.
  const members = s.kind === "demo" ? all.filter((m) => ACTORS.includes(m.id)).sort((a, b) => ACTORS.indexOf(a.id) - ACTORS.indexOf(b.id)) : all;
  const w = await s.db.first<{ name: string; expires_at: string | null }>("SELECT name, expires_at FROM workspaces WHERE id = ?", s.ws);
  return c.json({ workspace: { id: s.ws, kind: s.kind, name: w?.name, expires_at: w?.expires_at }, member: { id: s.member, display_name: s.name, role: s.role },
    members, analysis_mode: mode(c), live: await liveState(c), recorded_label: RECORDED_LABEL });
});

// `current` is the job the technician screen and the report link open: the newest work order that has a checklist
// (for a technician, the newest one assigned to them). The sample's day is a fixed fictional date; a pilot's is today.
app.get("/api/work-orders", async (c) => {
  const s = c.var.s, orders = await listOrders(s.db, s.ws);
  const mine = orders.filter((o) => o.live && (s.role !== "technician" || o.technician_id === s.member));
  return c.json({ day: { start_min: DAY_START_MIN, end_min: DAY_END_MIN, now_min: s.kind === "demo" ? SAMPLE_NOW_MIN : null, sample: s.kind === "demo" },
    orders, current: mine.map((o) => o.id).sort().at(-1) ?? null });
});

// A pilot's own input: one work order with its checklist. Supervisor or dispatcher, pilot workspaces only, so the
// public sample cannot be changed by a visitor. Every field is length-capped and the checklist is at most 20 lines.
const NewOrder = z.object({
  task: z.string().trim().min(3).max(120), site: z.string().trim().min(3).max(160), contact: z.string().trim().max(80).optional(),
  technician_id: z.string().max(64), start_min: z.number().int().min(0).max(1439).optional(),
  items: z.array(z.object({ label: z.string().trim().min(2).max(120), type: z.enum(["tick", "photo", "note", "hand"]), safety: z.boolean().default(false) })).min(1).max(20),
});
app.post("/api/work-orders", async (c) => {
  const s = c.var.s;
  if (s.kind !== "pilot") return fail(c, 403, "not_pilot", "Work orders can be created in a pilot workspace only. The sample's day is fixed.");
  if (s.role === "technician") return denied(c, "a supervisor or dispatcher");
  const b = await body(c, NewOrder);
  if (!b.ok) return b.res;
  const tech = await s.db.first<{ role: Role }>("SELECT role FROM members WHERE workspace_id = ? AND id = ?", s.ws, b.data.technician_id);
  if (tech?.role !== "technician") return fail(c, 422, "unknown_technician", "Choose a technician who is a member of this workspace.");
  const n = await s.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM work_orders WHERE workspace_id = ?", s.ws);
  if ((n?.n ?? 0) >= MAX_PILOT_ORDERS) return fail(c, 422, "limit_reached", `A pilot workspace holds at most ${MAX_PILOT_ORDERS} work orders. Ask the operator to clear old ones.`);
  const id = await createOrder(s.db, s.ws, b.data);
  if (!id) return fail(c, 409, "version_conflict", "Another work order was created at the same moment. Try again.");
  await audit(s, "order.create", id, { technician_id: b.data.technician_id, items: b.data.items.length });
  return c.json({ job: await jobView(s.db, s.ws, id) }, 201);
});

app.get("/api/work-orders/:id", async (c) => {
  const v = await jobView(c.var.s.db, c.var.s.ws, c.req.param("id"));
  return v ? c.json({ job: v, analysis_mode: mode(c) }) : fail(c, 404, "not_found", "No such job in this workspace.");
});

app.get("/api/work-orders/:id/revisions", async (c) => {
  const s = c.var.s;
  const links = await s.db.all("SELECT id, created_at, expires_at, revoked_at FROM share_links WHERE workspace_id = ? AND job_id = ? ORDER BY created_at DESC LIMIT 20", s.ws, c.req.param("id"));
  return c.json({ revisions: await listRevisions(s.db, s.ws, c.req.param("id")), links });
});

app.get("/api/photos/:id/blob", async (c) => {
  const p = await readPhoto(c.var.s.db, c.var.s.ws, c.req.param("id"));
  // Stored bytes are served with their own locked-down policy so an image can never run anything.
  return p ? c.body(p.bytes as never, 200, { "Content-Type": p.mime, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" }) : fail(c, 404, "not_found", "That photo has not arrived yet.");
});

app.get("/api/audit", async (c) => {
  const s = c.var.s;
  return c.json({ events: await s.db.all(
    `SELECT a.id, a.at, a.action, a.subject, a.detail, COALESCE(m.display_name, a.actor) AS actor_name FROM audit_events a
     LEFT JOIN members m ON m.workspace_id = a.workspace_id AND m.id = a.actor WHERE a.workspace_id = ? ORDER BY a.id DESC LIMIT 50`, s.ws) });
});

/* ---------- device sync: each mutation ID applies at most once ---------- */

app.post("/api/sync", async (c) => {
  const s = c.var.s;
  if (s.role !== "technician") return denied(c, "a technician");
  const b = await body(c, z.object({ device_id: Key, mutations: z.array(Mutation).min(1).max(10) }));
  if (!b.ok) return b.res;
  const results = [];
  for (const m of b.data.mutations) {
    const r = await applyMutation(s.db, s.ws, s, b.data.device_id, m);
    if (!r.duplicate) await audit(s, `mutation.${r.result}`, m.id, { job_id: m.job_id, item_n: m.item_n, kind: m.kind, device_id: b.data.device_id });
    results.push(r);
  }
  return c.json({ results });
});

app.post("/api/work-orders/:id/items/:n/reconcile", async (c) => {
  const s = c.var.s, id = c.req.param("id"), n = Number(c.req.param("n"));
  if (!isCrew(s)) return denied(c, "a technician or supervisor");
  const b = await body(c, z.object({ version: z.number().int().min(1), keep: z.enum(["current", "incoming"]) }));
  if (!b.ok) return b.res;
  const r = await reconcile(s.db, s.ws, id, n, b.data.version, b.data.keep);
  if (r === "not_found") return fail(c, 404, "not_found", "No such checklist item in this workspace.");
  if (r === "no_conflict") return fail(c, 409, "no_conflict", "This item has no conflict to reconcile.");
  if (r === "version_conflict") return fail(c, 409, "version_conflict", "This item changed again. Reload it and choose again.");
  await audit(s, "item.reconcile", `${id}#${n}`, { keep: b.data.keep });
  return c.json({ job: await jobView(s.db, s.ws, id) });
});

/* ---------- photo upload: short-lived token, then the bytes ---------- */

app.post("/api/photos/:id/upload-token", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (s.role !== "technician") return denied(c, "a technician");
  const b = await body(c, z.object({ demo_expired: z.boolean().optional() }).default({}));
  if (!b.ok) return b.res;
  if (!(await s.db.first("SELECT 1 AS x FROM photos WHERE workspace_id = ? AND id = ?", s.ws, id))) return fail(c, 404, "not_found", "No such photo in this workspace.");
  // demo_expired issues a token that is already out of date, so the sample can show the refresh. Sample workspaces only.
  const exp = Date.now() + (b.data.demo_expired && s.kind === "demo" ? -1000 : UPLOAD_TOKEN_MS);
  return c.json({ token: await signSession(c.env.SESSION_SECRET!, { ws: s.ws, member: `upload:${id}`, role: "reader", kind: s.kind, exp }), expires_at: new Date(exp).toISOString() }, 201);
});

app.put("/api/photos/:id/blob", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (s.role !== "technician") return denied(c, "a technician");
  const t = await readSession(c.env.SESSION_SECRET!, c.req.query("token"));
  if (!t || t.ws !== s.ws || t.member !== `upload:${id}`) return fail(c, 401, "upload_token_expired", "The upload link has expired or is not valid. Ask for a new one and send again.");
  const p = await s.db.first<{ status: string }>("SELECT status FROM photos WHERE workspace_id = ? AND id = ?", s.ws, id);
  if (!p) return fail(c, 404, "not_found", "No such photo in this workspace.");
  if (p.status === "uploaded") return c.json({ photo_id: id, stored: false });   // a resend after a lost reply
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const bad = jpegProblem(bytes);
  if (bad === "too_large") return fail(c, 413, "too_large", "A photo may be at most 300 KB after compression.");
  if (bad === "not_jpeg") return fail(c, 422, "not_jpeg", "Photos must be JPEG images re-encoded by the app.");
  if (bad === "metadata_present") return fail(c, 422, "metadata_present", "This image still carries camera metadata, which can include a location. It was not stored.");
  await storePhoto(s.db, s.ws, id, bytes, "image/jpeg");
  await audit(s, "photo.upload", id, { bytes: bytes.length });
  await background(c, kickWaitingJobs(s.db, c.env, s.ws));
  return c.json({ photo_id: id, stored: true }, 201);
});

/* ---------- report: draft job, edits as new revisions, approval, customer link ---------- */

app.post("/api/work-orders/:id/report", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (!isCrew(s)) return denied(c, "a technician or supervisor");
  // data_version is the checklist version the requester was looking at when they chose the photos.
  const b = await body(c, z.object({ idempotency_key: Key, photo_ids: z.array(z.string().max(16)).max(40), data_version: z.number().int().min(1) }));
  if (!b.ok) return b.res;
  const existing = await getJob(s.db, s.ws, b.data.idempotency_key);
  if (existing) {
    await background(c, runJob(s.db, c.env, s.ws, existing.id));   // a queued job whose first request died is picked up here
    return c.json({ job: await getJob(s.db, s.ws, existing.id), reused: true });
  }
  const v = await jobView(s.db, s.ws, id);
  if (!v || !v.items.length) return fail(c, 404, "not_found", "No such job with a checklist in this workspace.");
  const open = unfinished(v.items);
  if (open.length) return fail(c, 422, "checklist_open", `${open.length} checklist ${open.length === 1 ? "item is" : "items are"} not finished. Finish each one or raise a follow-up first.`, { items: open });
  // The selection was made on some view of the job. If the job has moved on since (an action arrived that the screen
  // had not loaded yet), that selection may be missing photos, so the request is refused and the screen reloads.
  if (b.data.data_version !== v.data_version) return fail(c, 409, "stale_view", "The job changed after this screen last loaded it. It has been reloaded: check the photos and draft again.", { current_data_version: v.data_version });
  const unknown = b.data.photo_ids.filter((p) => !v.photos.some((x) => x.id === p));
  if (unknown.length) return fail(c, 422, "unknown_photo", `${unknown.join(", ")} is not a photo on this job.`);
  const t = now(), m = mode(c);
  // A pilot draft is a paid call. If it cannot be made, say why now and create no job: nothing recorded stands in for it.
  if (m === "live") { const live = await liveState(c); if (!live.available) return fail(c, 503, "live_unavailable", live.message!, { reason: live.reason }); }
  await s.db.run("INSERT OR IGNORE INTO jobs (workspace_id, id, kind, status, input, mode, created_at, updated_at) VALUES (?, ?, 'report', 'queued', ?, ?, ?, ?)",
    s.ws, b.data.idempotency_key, JSON.stringify({ job_id: id, photo_ids: b.data.photo_ids, by: s.member }), m, t, t);
  await audit(s, "job.create", b.data.idempotency_key, { job_id: id, photo_ids: b.data.photo_ids, mode: m });
  await background(c, runJob(s.db, c.env, s.ws, b.data.idempotency_key));
  return c.json({ job: await getJob(s.db, s.ws, b.data.idempotency_key), reused: false }, 202);
});

app.get("/api/jobs/:id", async (c) => {
  const s = c.var.s;
  await runJob(s.db, c.env, s.ws, c.req.param("id"));   // a job waiting for uploads re-checks on every poll
  const job = await getJob(s.db, s.ws, c.req.param("id"));
  return job ? c.json({ job }) : fail(c, 404, "not_found", "No such job in this workspace.");
});

app.post("/api/jobs/:id/cancel", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (!isCrew(s)) return denied(c, "a technician or supervisor");
  const job = await getJob(s.db, s.ws, id);
  if (!job) return fail(c, 404, "not_found", "No such job in this workspace.");
  const changed = await s.db.run("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE workspace_id = ? AND id = ? AND status IN ('queued','running')", now(), s.ws, id);
  if (changed !== 1) return fail(c, 409, "already_finished", `This job is already ${job.status}.`);
  await audit(s, "job.cancel", id);
  return c.json({ job: await getJob(s.db, s.ws, id) });
});

// An edit never changes a revision: it creates the next one, supersedes any approval and voids any acceptance.
app.post("/api/work-orders/:id/revisions", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (!isCrew(s)) return denied(c, "a technician or supervisor");
  const b = await body(c, z.object({ base_rev: z.number().int().min(1), sections: SectionsBody }));
  if (!b.ok) return b.res;
  const revs = await listRevisions(s.db, s.ws, id), latest = revs[0];
  if (!latest) return fail(c, 404, "not_found", "This job has no report draft yet.");
  if (latest.rev !== b.data.base_rev) return fail(c, 409, "version_conflict", "Someone else revised this report first. Reload it and try again.", { current_rev: latest.rev });
  const known = knownFrom({ notes: latest.content.notes, photos: latest.content.photos, checklist: latest.content.checklist.items });
  const checked = checkDraft(sectionsToDraft(b.data.sections), known);
  // A person's edit is not silently rearranged: they are told why and fix it themselves.
  if (checked.rejected.length) return fail(c, 422, "unknown_reference", checked.rejected[0]!.reason, { entries: checked.rejected });
  const movedNow = checked.sections.uncertain.filter((e) => e.flag && !b.data.sections.uncertain.some((u) => u.text === e.text));
  if (movedNow.length) return fail(c, 422, "cannot_certify", `"${movedNow[0]!.text}" belongs under Uncertain. ${movedNow[0]!.flag}`, { entries: movedNow });
  const rev = await addRevision(s.db, s.ws, id, { ...latest.content, sections: checked.sections }, s.role as "technician" | "supervisor", s.member, latest.source_version, latest.rev);
  if (rev == null) return fail(c, 409, "version_conflict", "Someone else revised this report first. Reload it and try again.");
  await audit(s, "revision.create", `${id}#${rev}`, { from: latest.rev, superseded_approval: latest.status === "approved", voided_acknowledgement: !!latest.acknowledgement });
  return c.json({ rev, revisions: await listRevisions(s.db, s.ws, id) }, 201);
});

app.post("/api/work-orders/:id/revisions/:rev/approve", async (c) => {
  const s = c.var.s, id = c.req.param("id"), rev = Number(c.req.param("rev"));
  if (s.role !== "supervisor") return denied(c, "a supervisor");
  const v = await jobView(s.db, s.ws, id), revs = v ? await listRevisions(s.db, s.ws, id) : [];
  const r = revs.find((x) => x.rev === rev);
  if (!v || !r) return fail(c, 404, "not_found", "No such report revision in this workspace.");
  if (revs[0]!.rev !== rev) return fail(c, 409, "version_conflict", `Revision ${revs[0]!.rev} replaced this one. Review that instead.`, { current_rev: revs[0]!.rev });
  const conflicts = v.items.filter((i) => i.conflict).map((i) => i.n);
  if (conflicts.length) return fail(c, 422, "unreconciled_conflict", `Checklist item ${conflicts.join(", ")} was changed on two devices. Choose which version stands before approving.`, { items: conflicts });
  if (r.returned) return fail(c, 409, "returned", `Revision ${rev} was sent back. It needs an edit or a new draft before it can be approved.`);
  if (r.source_version !== v.data_version) return fail(c, 422, "stale", "The checklist changed after this draft was written. Draft the report again before approving.");
  const changed = await s.db.run("UPDATE revisions SET status = 'approved', approved_by = ?, approved_at = ? WHERE workspace_id = ? AND job_id = ? AND rev = ? AND status = 'draft'", s.member, now(), s.ws, id, rev);
  if (changed !== 1) return fail(c, 409, "already_decided", `Revision ${rev} is already ${r.status}.`);
  await audit(s, "revision.approve", `${id}#${rev}`);
  return c.json({ revisions: await listRevisions(s.db, s.ws, id) });
});

// Send back: the supervisor declines this revision with a reason. The next edit or draft is a new revision.
app.post("/api/work-orders/:id/revisions/:rev/return", async (c) => {
  const s = c.var.s, id = c.req.param("id"), rev = Number(c.req.param("rev"));
  if (s.role !== "supervisor") return denied(c, "a supervisor");
  const b = await body(c, z.object({ note: z.string().trim().min(3).max(300) }));
  if (!b.ok) return b.res;
  const revs = await listRevisions(s.db, s.ws, id);
  if (!revs.some((x) => x.rev === rev)) return fail(c, 404, "not_found", "No such report revision in this workspace.");
  if (revs[0]!.rev !== rev) return fail(c, 409, "version_conflict", `Revision ${revs[0]!.rev} replaced this one. Review that instead.`, { current_rev: revs[0]!.rev });
  const changed = await s.db.run("UPDATE revisions SET returned_by = ?, returned_at = ?, return_note = ? WHERE workspace_id = ? AND job_id = ? AND rev = ? AND status = 'draft' AND returned_at IS NULL", s.member, now(), b.data.note, s.ws, id, rev);
  if (changed !== 1) return fail(c, 409, "already_decided", `Revision ${rev} is already approved or sent back.`);
  await audit(s, "revision.return", `${id}#${rev}`, { note: b.data.note });
  return c.json({ revisions: await listRevisions(s.db, s.ws, id) });
});

app.post("/api/work-orders/:id/share", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (s.role !== "supervisor") return denied(c, "a supervisor");
  const b = await body(c, z.object({ expires_in_hours: z.number().int().min(1).max(720).default(72) }).default({ expires_in_hours: 72 }));
  if (!b.ok) return b.res;
  if (!(await listRevisions(s.db, s.ws, id)).some((r) => r.status === "approved")) return fail(c, 422, "not_approved", "Approve a revision before sending the customer a link.");
  const token = randomToken(), linkId = newId("lnk"), t = now(), exp = new Date(Date.now() + b.data.expires_in_hours * 3600_000).toISOString();
  await s.db.run("INSERT INTO share_links (token_hash, workspace_id, id, job_id, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?)", await sha256Hex(token), s.ws, linkId, id, s.member, t, exp);
  await audit(s, "share.create", linkId, { job_id: id, expires_at: exp });
  // The token is returned once and never stored.
  return c.json({ id: linkId, token, path: `/r/${token}`, expires_at: exp }, 201);
});

app.delete("/api/share/:id", async (c) => {
  const s = c.var.s;
  if (s.role !== "supervisor") return denied(c, "a supervisor");
  const changed = await s.db.run("UPDATE share_links SET revoked_at = ? WHERE workspace_id = ? AND id = ? AND revoked_at IS NULL", now(), s.ws, c.req.param("id"));
  if (changed !== 1) return fail(c, 404, "not_found", "No active link with that ID in this workspace.");
  await audit(s, "share.revoke", c.req.param("id"));
  return c.json({ revoked: true });
});

app.all("/api/*", (c) => fail(c, 404, "not_found", "No such endpoint."));

// App shell: known routes get it with 200, everything else gets the same shell with a real 404 status.
app.get("*", async (c) => {
  const shell = await c.env.ASSETS.fetch(new URL("/", c.req.url));
  const known = APP_ROUTES.test(new URL(c.req.url).pathname);
  // Start from the asset's own headers so the Content-Security-Policy in public/_headers also covers deep links.
  const headers = new Headers(shell.headers);
  for (const [k, v] of Object.entries({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", ...HEADERS })) headers.set(k, v);
  // Only the marketing routes ("/" is served straight from assets, and /pricing) may be indexed.
  if (new URL(c.req.url).pathname !== "/pricing") headers.set("X-Robots-Tag", "noindex");
  return new Response(shell.body, { status: known ? 200 : 404, headers });
});

export default app;

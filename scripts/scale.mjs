// Local scale note. Seeds a few thousand synthetic rows into an in-memory SQLite database built from the real
// migrations, times the most common queries, and prints the cost arithmetic. Touches no network and no deployed system.
// Usage: node scripts/scale.mjs   (the output is pasted into evidence/scale.md)
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

const db = new DatabaseSync(":memory:");
for (const f of readdirSync(new URL("../migrations", import.meta.url)).sort()) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));

const WS = 60, ORDERS = 36, CHECKLISTS = 20, ITEMS = 8, t = "2026-11-29T10:00:00.000Z";
db.exec("BEGIN");
const ins = (sql) => db.prepare(sql);
const w = ins("INSERT INTO workspaces (id, name, kind, created_at) VALUES (?, 'w', 'pilot', ?)"), m = ins("INSERT INTO members VALUES (?, ?, ?, 'technician')");
const o = ins("INSERT INTO work_orders (workspace_id, id, technician_id, task, site, start_min, end_min, status) VALUES (?,?,?,?,?,?,?, 'On site')");
const it = ins("INSERT INTO work_items (workspace_id, job_id, n, type, label, state) VALUES (?,?,?, 'tick', 'item', 'todo')");
const mu = ins("INSERT INTO mutations (workspace_id, id, device_id, job_id, item_n, kind, payload, base_version, received_at, result) VALUES (?,?,?,?,?, 'tick', '{}', 1, ?, 'applied')");
const ph = ins("INSERT INTO photos (workspace_id, id, job_id, item_n, label, mutation_id, status, created_at) VALUES (?,?,?,?, 'p', ?, 'pending', ?)");
const rv = ins("INSERT INTO revisions (workspace_id, job_id, rev, content, source, created_by, created_at, source_version) VALUES (?,?,?,?, 'model', 't0', ?, 1)");
const jb = ins("INSERT INTO jobs (workspace_id, id, kind, status, input, mode, created_at, updated_at) VALUES (?,?, 'report', 'reviewable', ?, 'recorded', ?, ?)");
const au = ins("INSERT INTO audit_events (workspace_id, at, actor, action, subject) VALUES (?,?, 't0', 'mutation.applied', ?)");
const content = JSON.stringify({ sections: { claimed: Array(6).fill({ text: "x".repeat(120), refs: ["N-01"] }) } });
for (let a = 0; a < WS; a++) {
  const ws = `ws${a}`; w.run(ws, t);
  for (let k = 0; k < 6; k++) m.run(ws, `t${k}`, `Tech ${k}`);
  for (let j = 0; j < ORDERS; j++) {
    const id = `FP-${1000 + j}`; o.run(ws, id, `t${j % 6}`, "task", "site", 420 + j * 10, 480 + j * 10);
    if (j >= CHECKLISTS) continue;
    for (let n = 1; n <= ITEMS; n++) { it.run(ws, id, n); mu.run(ws, `m-${j}-${n}`, "dev", id, n, t); au.run(ws, t, `m-${j}-${n}`); }
    for (let p = 0; p < 3; p++) ph.run(ws, `P-${j}-${p}`, id, 5 + p, `mp-${j}-${p}`, t);
    for (let r = 1; r <= 2; r++) rv.run(ws, id, r, content, t);
    jb.run(ws, `job-${j}`, JSON.stringify({ job_id: id, photo_ids: [] }), t, t);
  }
}
db.exec("COMMIT");
const count = (tb) => db.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).get().n;
console.log("rows:", Object.fromEntries(["workspaces", "work_orders", "work_items", "mutations", "photos", "revisions", "jobs", "audit_events"].map((x) => [x, count(x)])));

function time(name, sql, params, runs = 3000) {
  const st = db.prepare(sql), plan = db.prepare("EXPLAIN QUERY PLAN " + sql).all(...params(0)).map((r) => r.detail).join(" | ");
  const ms = [];
  for (let i = 0; i < runs; i++) { const p = params(i); const a = performance.now(); st.all(...p); ms.push(performance.now() - a); }
  ms.sort((x, y) => x - y);
  console.log(`${name}\n  median ${(ms[runs >> 1] * 1000).toFixed(1)} us, p99 ${(ms[Math.floor(runs * 0.99)] * 1000).toFixed(1)} us over ${runs} runs\n  plan: ${plan}`);
}
const ws = (i) => `ws${i % WS}`, job = (i) => `FP-${1000 + (i % CHECKLISTS)}`;
time("1. checklist of one job (every screen load and every sync)", "SELECT n, type, label, state, value, version, conflict FROM work_items WHERE workspace_id = ? AND job_id = ? ORDER BY n", (i) => [ws(i), job(i)]);
time("2. mutation gate lookup by ID (every device action)", "SELECT result, detail FROM mutations WHERE workspace_id = ? AND id = ?", (i) => [ws(i), `m-${i % CHECKLISTS}-${(i % ITEMS) + 1}`]);
time("3. the day's schedule for a workspace (dispatcher screen)", "SELECT o.id, o.technician_id, m.display_name, o.task, o.site, o.start_min, o.end_min, o.status FROM work_orders o JOIN members m ON m.workspace_id = o.workspace_id AND m.id = o.technician_id WHERE o.workspace_id = ? ORDER BY o.start_min, o.id LIMIT 200", (i) => [ws(i)]);
time("4. latest report job for a work order (part of every job view)", "SELECT id, status FROM jobs WHERE workspace_id = ? AND json_extract(input, '$.job_id') = ? ORDER BY created_at DESC LIMIT 1", (i) => [ws(i), job(i)]);
time("5. next photo or note ID (COUNT per workspace, on each new photo)", "SELECT COUNT(*) AS n FROM photos WHERE workspace_id = ?", (i) => [ws(i)]);

// Cost arithmetic. Prices are the integer nano-USD per token in worker/meter.ts; everything else here is an assumption.
const price = { in: 100, out: 500 };                    // claude-haiku-5-5, from PRICES in worker/meter.ts
const A = { textTokens: 1500, imageTokens: 1600, images: 4, outTypical: 800, outMax: 4000, photoBytes: 300_000, photosPerJob: 3, priceUsd: 79 };
const perReport = ((A.textTokens + A.imageTokens * A.images) * price.in + A.outTypical * price.out) / 1e9;
const worst = ((A.textTokens + A.imageTokens * A.images) * price.in + A.outMax * price.out) / 1e9;
console.log(`model cost per report: typical $${perReport.toFixed(5)}, worst case reserved $${worst.toFixed(5)}`);
for (const [name, jobs, redraft] of [["light", 5 * 3 * 21, 1.2], ["heavy", 5 * 8 * 26, 1.5]]) {
  const reports = Math.round(jobs * redraft), model = reports * perReport, mb = jobs * A.photosPerJob * A.photoBytes / 1e6;
  console.log(`${name}: ${jobs} jobs/month, ${reports} drafts, model $${model.toFixed(2)}, contribution before hosting $${(A.priceUsd - model).toFixed(2)}, photos ${mb.toFixed(0)} MB/month, months until one 500 MB D1 database is full ${(500 / mb).toFixed(1)}`);
}

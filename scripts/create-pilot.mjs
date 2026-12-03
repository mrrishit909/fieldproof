// Creates an EMPTY pilot workspace with one supervisor and one technician, and prints each invite code ONCE.
// Only the SHA-256 hash of a code is stored. Two people, because the product keeps the two apart on purpose:
// the technician captures the job, the supervisor creates the work order and approves the report.
// Usage: node scripts/create-pilot.mjs "Company name" "Supervisor name" "Technician name" [--remote]
// Local D1 by default. --remote writes to the deployed database and needs wrangler to be signed in.
// FIELDPROOF_PERSIST points a local run at a specific wrangler state directory.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const args = process.argv.slice(2), remote = args.includes("--remote");
const [name, supervisor, technician] = args.filter((a) => !a.startsWith("--"));
if (!name || !supervisor || !technician) { console.error('usage: node scripts/create-pilot.mjs "Company name" "Supervisor name" "Technician name" [--remote]'); process.exit(1); }
const q = (s) => `'${String(s).slice(0, 200).replace(/'/g, "''")}'`;   // SQL string literal
const ws = `pilot_${randomBytes(6).toString("hex")}`;
const person = (role, display) => { const code = randomBytes(18).toString("base64url"); return { id: `${role === "supervisor" ? "sup" : "tech"}_${randomBytes(4).toString("hex")}`, role, display, code, hash: createHash("sha256").update(code).digest("hex") }; };
const people = [person("supervisor", supervisor), person("technician", technician)];
const sql = `INSERT INTO workspaces (id, name, kind, created_at, expires_at) VALUES (${q(ws)}, ${q(name)}, 'pilot', ${q(new Date().toISOString())}, NULL);
${people.map((p) => `INSERT INTO members (workspace_id, id, display_name, role, invite_hash) VALUES (${q(ws)}, ${q(p.id)}, ${q(p.display)}, ${q(p.role)}, ${q(p.hash)});`).join("\n")}`;
try {
  const where = remote ? ["--remote"] : ["--local", ...(process.env.FIELDPROOF_PERSIST ? ["--persist-to", process.env.FIELDPROOF_PERSIST] : [])];
  execFileSync("npx", ["wrangler", "d1", "execute", "fieldproof", ...where, "--yes", "--command", sql], { stdio: ["ignore", "pipe", "pipe"] });
} catch (e) { console.error("wrangler d1 execute failed:\n" + (e.stderr?.toString() || e.message)); process.exit(1); }
console.log(`Pilot workspace created in the ${remote ? "REMOTE" : "local"} database. It is empty: no sample data.
  Workspace ID:     ${ws}
  Supervisor:       ${supervisor}
  Supervisor code:  ${people[0].code}
  Technician:       ${technician}
  Technician code:  ${people[1].code}
The codes are shown only now. Send each person the workspace ID and their own code; they sign in at /login.`);

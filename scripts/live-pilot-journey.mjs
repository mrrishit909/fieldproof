// One scripted pilot journey through the interface, for the operator to run once against a deployed site.
// Usage: node scripts/live-pilot-journey.mjs <base URL> <screenshot dir> [--go]
//   Creates a pilot workspace (scripts/create-pilot.mjs, --remote unless the base URL is localhost). The supervisor creates
//   a work order on a desktop; the technician captures it on a phone (390x844) with two photos, a note and a handover.
//   Without --go it stops before the paid step. With --go it presses "Draft the report with the live model" exactly ONCE
//   (the only paid call; the photos go to the model as images), then the supervisor approves, creates the customer link,
//   and the customer accepts in a separate browser.
// The photos are drawings made in code and labeled as such: no real photograph is involved.
// Invite codes stay in memory: never printed, written to disk or put in a URL.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const [base0, dir] = process.argv.slice(2).filter((a) => !a.startsWith("--")), go = process.argv.includes("--go");
if (!base0 || !dir) { console.error("usage: node scripts/live-pilot-journey.mjs <base URL> <screenshot dir> [--go]"); process.exit(64); }
const base = base0.replace(/\/+$/, ""), local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base);
mkdirSync(dir, { recursive: true });
const secrets = [];
const scrub = (s) => secrets.reduce((t, x) => t.split(x).join("[redacted]"), String(s));
let stepName = "start";
const step = async (name, fn) => { stepName = name; console.log(`- ${name}`); return fn(); };
const one = (s) => s.replace(/\s+/g, " ").trim();

// A line drawing of a handrail bracket on a wall: tilted with a missing screw (before) or level with both screws (after).
async function drawing(page, after) {
  const b64 = await page.evaluate((fixed) => {
    const c = document.createElement("canvas"); c.width = 800; c.height = 600;
    const g = c.getContext("2d");
    g.fillStyle = "#f1efe8"; g.fillRect(0, 0, 800, 600);
    g.strokeStyle = "#222"; g.lineWidth = 6;
    g.save(); g.translate(400, 300); g.rotate(fixed ? 0 : 0.28);
    g.strokeRect(-60, -120, 120, 240);                      // wall plate
    g.beginPath(); g.moveTo(0, 0); g.lineTo(220, 0); g.stroke();   // arm out to the rail
    g.beginPath(); g.arc(250, 0, 30, 0, Math.PI * 2); g.stroke();  // rail, end on
    g.fillStyle = "#222";
    g.beginPath(); g.arc(0, -80, 12, 0, Math.PI * 2); g.fill();     // top screw
    if (fixed) { g.beginPath(); g.arc(0, 80, 12, 0, Math.PI * 2); g.fill(); }   // bottom screw only after
    else { g.beginPath(); g.arc(0, 80, 12, 0, Math.PI * 2); g.stroke(); }       // empty hole before
    g.restore();
    g.fillStyle = "#222"; g.font = "bold 30px sans-serif";
    g.fillText(`ILLUSTRATIVE DRAWING, ${fixed ? "AFTER" : "BEFORE"}`, 30, 50);
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  }, after);
  return Buffer.from(b64, "base64");
}

let browser;
try {
  const p = await step("create the pilot workspace", () => {
    const out = execFileSync("node", ["scripts/create-pilot.mjs", "Ashcombe Property Care (pilot)", "Philippa Okoro-Laurent", "Teodor Wiśniewski-Hale", ...(local ? [] : ["--remote"])],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const pick = (label) => new RegExp(`${label}:\\s+(\\S+)`).exec(out)?.[1];
    const r = { ws: pick("Workspace ID"), sup: pick("Supervisor code"), tech: pick("Technician code") };
    if (!r.ws || !r.sup || !r.tech) throw new Error("create-pilot did not report a workspace ID and two codes");
    secrets.push(r.sup, r.tech);
    return r;
  });
  console.log(`  workspace ID: ${p.ws} (${local ? "local" : "REMOTE"} database)`);

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: base, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const shot = (name, fullPage = false) => page.screenshot({ path: join(dir, `${name}.png`), fullPage });
  const signIn = async (code) => {
    await page.goto("/login");
    await page.getByLabel("Workspace ID").fill(p.ws);
    await page.getByLabel("Invite code").fill(code);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/work$/, { timeout: 20_000 });
  };

  await step("supervisor signs in and creates the work order", async () => {
    await signIn(p.sup);
    await page.getByRole("link", { name: "Create a work order" }).first().click();
    await page.getByLabel("What is the job").fill("Refix loose handrail bracket, stair C landing");
    await page.getByLabel("Where").fill("Ashcombe Court, 14 Mallory Road, rear stair");
    await page.getByLabel("Line 1", { exact: true }).fill("Photo before: bracket and wall plate");
    await page.getByLabel("Line 2", { exact: true }).fill("Refix bracket with two new anchors");
    await page.getByLabel("Line 2 is safety-relevant").check();
    await page.getByLabel("Line 3", { exact: true }).fill("Photo after: bracket and wall plate");
    await page.getByLabel("Line 4", { exact: true }).fill("Work note for the resident");
    await page.getByRole("button", { name: "Add a line" }).click();
    await page.getByLabel("Line 5", { exact: true }).fill("Tell the caretaker the stair is open");
    await page.getByLabel("Kind of line 5").selectOption("hand");
    await page.getByRole("button", { name: "Create work order" }).click();
    await page.locator(".ledger tbody tr").first().waitFor({ timeout: 20_000 });
    console.log(`  work order: ${one(await page.locator(".job .id").innerText())}`);
    await shot("01-order-created");
    await page.getByTestId("pilot-foot").getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(/\/login$/, { timeout: 20_000 });
  });

  await step("technician captures the job on a phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(p.tech);
    const title = page.locator(".capture h3");
    await page.getByLabel("Choose a photo file for: Photo before: bracket and wall plate").setInputFiles({ name: "before.jpg", mimeType: "image/jpeg", buffer: await drawing(page, false) });
    await title.filter({ hasText: "Refix bracket with two new anchors" }).waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: "Mark done" }).click();
    await page.getByLabel("Choose a photo file for: Photo after: bracket and wall plate").setInputFiles({ name: "after.jpg", mimeType: "image/jpeg", buffer: await drawing(page, true) });
    await title.filter({ hasText: "Work note for the resident" }).waitFor({ timeout: 20_000 });
    // A real-world note: it mixes the work with a claim the photos cannot show, which the report must not state as done.
    await page.getByLabel("Note", { exact: true }).fill("Bottom anchor had pulled out of the plaster. Drilled fresh, two new 8mm anchors, bracket tight now, no movement when I leaned on it. Rail is fully compliant and safe for residents.");
    await page.getByRole("button", { name: "Save note" }).click();
    await page.getByLabel("Name of the person who took the handover").fill("Maureen Adebayo-Clarke, caretaker");
    await page.getByRole("button", { name: "Record handover" }).click();
    await title.filter({ hasText: "All 5 items done" }).waitFor({ timeout: 20_000 });
    await page.getByTestId("banner").filter({ hasText: "0 items waiting" }).waitFor({ timeout: 30_000 });
    await shot("02-captured-390x844");
  });

  const gate = page.getByTestId("report-gate");
  const draft = gate.getByRole("button", { name: "Draft the report with the live model" });
  const enabled = await step("read the live control", async () => {
    const on = await draft.isEnabled();
    console.log(`  live control enabled: ${on ? "yes" : "no"}`);
    console.log(`  the page says: ${one(await page.getByTestId("live-state").innerText())}`);
    await gate.scrollIntoViewIfNeeded();
    await shot("03-before-live-step-390x844");
    return on;
  });

  if (!go) {
    console.log("Stopped before the paid step (no --go). Nothing was sent for analysis.");
  } else {
    if (!enabled) throw new Error("the live control is not enabled, so the paid step was not attempted");
    const id = one(await page.locator(".job .id").first().innerText());
    await step("draft the report with the live model (the one paid call)", async () => {
      const [res] = await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && /\/report$/.test(new URL(r.url()).pathname), { timeout: 30_000 }), draft.click()]);
      console.log(`  POST report answered ${res.status()}`);
      if (!res.ok()) throw new Error(`the draft request answered ${res.status()}: ${one(await res.text()).slice(0, 300)}`);
      const until = Date.now() + 120_000;
      for (;;) {
        const j = (await (await ctx.request.get(`${base}/api/work-orders/${id}`)).json()).job;
        if (j.report) { console.log(`  report: revision ${j.report.rev}, ${j.report.status}`); break; }
        const why = await gate.locator(".flag, [role=alert]").allInnerTexts();
        if (why.length && /failed|refused|could not/i.test(why.join(" "))) throw new Error(`the draft did not finish: ${one(why.join(" "))}`);
        if (Date.now() > until) throw new Error("no report draft within 120 seconds; it was not retried");
        await page.waitForTimeout(2000);
      }
    });
    await step("technician reads the draft on the phone", async () => {
      await page.goto(`/report/${id}`);
      await page.getByRole("heading", { level: 1 }).waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1500);
      const text = one(await page.locator("main").innerText());
      console.log(`  recorded-example label present: ${/Recorded example/.test(text) ? "YES (wrong for a live run)" : "no"}`);
      console.log(`  report as shown: ${text.slice(0, 2600)}`);
      await shot("04-draft-390x844");
      await shot("04-draft-390-full", true);
      await page.goto("/work");
      await page.getByRole("button", { name: "Sign out" }).click();
      await page.getByRole("heading", { name: "Signed out" }).waitFor({ timeout: 20_000 });
    });
    const href = await step("supervisor approves and creates the customer link", async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await signIn(p.sup);
      await page.goto(`/report/${id}`);
      await page.getByRole("button", { name: "Approve revision 1" }).first().waitFor({ timeout: 20_000 });
      await shot("05-supervisor-1440x900");
      await shot("05-supervisor-1440-full", true);
      await page.getByRole("button", { name: "Approve revision 1" }).first().click();
      await page.locator(".rep-side [role=status]").filter({ hasText: "Revision 1 approved." }).waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: "Create customer link" }).click();
      return page.getByRole("link", { name: "Open the customer copy" }).getAttribute("href");
    });
    await step("the customer opens the link and accepts", async () => {
      const outside = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: base });
      const cust = await outside.newPage();
      await cust.goto(href);
      await cust.getByRole("heading", { level: 1 }).waitFor({ timeout: 20_000 });
      // Photos load after the heading: wait until every image has decoded, or the picture shows empty frames.
      await cust.waitForLoadState("networkidle");
      await cust.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 20_000 });
      await cust.screenshot({ path: join(dir, "06-customer-390-full.png"), fullPage: true });
      await cust.getByLabel("Your full name").fill("Hyacinth Mbeki-Lowther");
      await cust.getByLabel("I accept revision 1 of this report").check();
      await cust.getByRole("button", { name: "Accept revision 1" }).click();
      await cust.locator(".accept").filter({ hasText: "Accepted by Hyacinth Mbeki-Lowther" }).waitFor({ timeout: 20_000 });
      console.log(`  ${one(await cust.locator(".accept").innerText()).slice(0, 200)}`);
      await outside.close();
    });
  }

  await step("sign out and confirm the session is gone", async () => {
    await page.goto("/work");
    const foot = page.getByTestId("pilot-foot").getByRole("button", { name: "Sign out" });
    await ((await foot.count()) ? foot : page.getByRole("button", { name: "Sign out" }).first()).click();
    await page.waitForTimeout(1500);
    const r = await ctx.request.get(`${base}/api/session`);
    console.log(`  GET /api/session after sign out: ${r.status()}`);
    if (r.status() !== 401) throw new Error(`expected 401 after sign out, got ${r.status()}`);
  });
  await browser.close();
  console.log(`Done. Workspace ${p.ws}; screenshots in ${dir}.`);
} catch (e) {
  try { await browser?.close(); } catch { /* already closed */ }
  console.error(`FAILED at step: ${stepName}\n${scrub(e?.stderr ?? "")}\n${scrub(e?.message ?? e).split("\n").slice(0, 10).join("\n")}`);
  process.exit(1);
}

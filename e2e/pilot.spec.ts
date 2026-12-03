// The pilot path in a real browser against the real Worker. No API key is set here, so the live control must be
// disabled and say exactly why; the live call itself is covered with a mocked SDK in worker/pilot.test.ts.
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { banner, capTitle, exifJpeg, gate, synced } from "./helpers";
import { LIVE_OFF } from "../worker/messages";

// The operator script writes to the same local D1 the server uses and prints each code once.
function createPilot(name: string) {
  const out = execFileSync("node", ["scripts/create-pilot.mjs", name, "Ottoline Brackenbury (test)", "Kwabena Lindqvist (test)"], { encoding: "utf8" });
  const pick = (label: string) => new RegExp(`${label}:\\s+(\\S+)`).exec(out)![1]!;
  return { ws: pick("Workspace ID"), sup: pick("Supervisor code"), tech: pick("Technician code") };
}
async function signIn(page: Page, ws: string, code: string) {
  await page.goto("/login");
  await page.getByLabel("Workspace ID").fill(ws);
  await page.getByLabel("Invite code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("pilot: sign in, create a work order, capture it on a phone, see exactly why the live draft is off, sign out", async ({ page }) => {
  const p = createPilot("Castlefield Maintenance (test)");

  // Wrong code: one generic refusal. Right code: an empty workspace, not the sample.
  await signIn(page, p.ws, "definitely-not-the-code");
  await expect(page.getByRole("alert").filter({ hasText: "That workspace and invite code do not match." })).toBeVisible();
  await page.getByLabel("Invite code").fill(p.sup);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/work$/);
  await expect(page.getByRole("heading", { name: "No job yet" })).toBeVisible();
  await expect(page.getByTestId("pilot-foot")).toContainText("Pilot workspace: Castlefield Maintenance (test). Signed in as Ottoline Brackenbury (test), supervisor.");
  await expect(page.getByRole("group", { name: "Sample controls" })).toHaveCount(0);
  await expect(page.locator(".ledger tbody")).toContainText("No work orders yet.");
  await expect(page.getByText("FP-2262")).toHaveCount(0);

  // The customer's own input: one work order with its checklist.
  await page.getByRole("link", { name: "Create a work order" }).first().click();
  await page.getByRole("button", { name: "Create work order" }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter what the job is and where it is.");
  await page.getByLabel("What is the job").fill("Refix loose handrail bracket, stair B");
  await page.getByLabel("Where").fill("Castlefield Works, rear stair");
  await page.getByLabel("Line 1", { exact: true }).fill("Photo before: loose bracket");
  await page.getByLabel("Line 2", { exact: true }).fill("Refix bracket with new fixings");
  await page.getByLabel("Line 2 is safety-relevant").check();
  await page.getByLabel("Line 3", { exact: true }).fill("Photo after: bracket fixed");
  await page.getByLabel("Line 4", { exact: true }).fill("Work note for the customer");
  await page.getByRole("button", { name: "Add a line" }).click();
  await page.getByLabel("Line 5", { exact: true }).fill("Tell the site office the stair is open");
  await page.getByLabel("Kind of line 5").selectOption("hand");
  await page.getByRole("button", { name: "Create work order" }).click();
  await expect(page).toHaveURL(/\/work$/);
  await expect(page.locator(".ledger tbody tr")).toHaveCount(1);
  await expect(page.locator(".ledger tbody")).toContainText("Refix loose handrail bracket, stair B");
  await expect(page.locator(".job .id")).toHaveText("FP-1001");
  await expect(page.locator(".capture")).toContainText("This phone belongs to the technician");

  // Supervisor signs out from the footer.
  await page.getByTestId("pilot-foot").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/session")).status()).toBe(401);

  // The technician, on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, p.ws, p.tech);
  await expect(capTitle(page)).toHaveText("Photo before: loose bracket");
  await expect(page.locator(".job")).toContainText("FP-1001");
  await expect(page.getByRole("button", { name: "Use sample drawing (illustrative)" })).toHaveCount(0);   // a real job offers no sample drawing
  const picture = await exifJpeg(page, 640, 480);
  await page.getByLabel("Choose a photo file for: Photo before: loose bracket").setInputFiles({ name: "before.jpg", mimeType: "image/jpeg", buffer: picture });
  await expect(capTitle(page)).toHaveText("Refix bracket with new fixings");
  await page.getByRole("button", { name: "Mark done" }).click();
  await page.getByLabel("Choose a photo file for: Photo after: bracket fixed").setInputFiles({ name: "after.jpg", mimeType: "image/jpeg", buffer: picture });
  await expect(capTitle(page)).toHaveText("Work note for the customer");
  await page.getByLabel("Note", { exact: true }).fill("Old fixings pulled, two new anchors in, bracket solid now.");
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByLabel("Name of the person who took the handover").fill("Dolores at the site office");
  await page.getByRole("button", { name: "Record handover" }).click();
  await expect(capTitle(page)).toHaveText("All 5 items done");
  await synced(page);
  await expect(banner(page)).toContainText("Synchronized");

  // The live control tells the cost-relevant truth: it is off, for this reason, and nothing recorded is offered instead.
  await expect(gate(page)).toContainText("Completion report: ready");
  await expect(page.getByTestId("live-state")).toHaveText(LIVE_OFF.no_key!);
  await expect(gate(page).getByRole("button", { name: "Draft the report with the live model" })).toBeDisabled();
  await expect(page.getByText("Recorded example")).toHaveCount(0);
  const session = await (await page.request.get("/api/session")).json();
  expect(session).toMatchObject({ analysis_mode: "live", workspace: { kind: "pilot" }, live: { available: false, reason: "no_key" } });
  const job = (await (await page.request.get("/api/work-orders/FP-1001")).json()).job;
  expect(job.photos.map((x: { status: string }) => x.status)).toEqual(["uploaded", "uploaded"]);
  // Asking the server directly gets the same answer, and no job is created.
  const direct = await page.request.post("/api/work-orders/FP-1001/report", { data: { idempotency_key: "e2e-pilot-direct-1", photo_ids: ["P-01", "P-02"], data_version: job.data_version } });
  expect([direct.status(), (await direct.json()).error.reason]).toEqual([503, "no_key"]);
  await page.goto("/report");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No report draft yet");

  // Sign out on the phone clears the device and ends the session.
  await page.goto("/work");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Signed out" })).toBeVisible();
  expect((await page.request.get("/api/session")).status()).toBe(401);
  await page.getByRole("link", { name: "Sign in again" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("pilot: tenant boundary in the browser, the sign-in rate limit, and the sample is untouched", async ({ page, browser }) => {
  const a = createPilot("Alder Row Facilities (test)"), b = createPilot("Birchfield Estates (test)");
  await signIn(page, a.ws, a.sup);
  await expect(page.getByRole("heading", { name: "No job yet" })).toBeVisible();
  const made = await page.request.post("/api/work-orders", { data: { task: "Reseal access panel, riser 3", site: "Alder Row, block 2", technician_id: (await (await page.request.get("/api/session")).json()).members.find((m: { role: string }) => m.role === "technician").id,
    items: [{ label: "Photo before", type: "photo", safety: false }, { label: "Apply sealant bead", type: "tick", safety: true }] } });
  expect(made.status()).toBe(201);

  // Another pilot workspace, in another browser: it sees none of it, by screen or by address.
  const other = await browser.newContext();
  const pb = await other.newPage();
  await signIn(pb, b.ws, b.sup);
  await expect(pb.getByRole("heading", { name: "No job yet" })).toBeVisible();
  await expect(pb.locator(".ledger tbody")).toContainText("No work orders yet.");
  expect((await other.request.get("/api/work-orders/FP-1001")).status()).toBe(404);
  await pb.goto("/report/FP-1001");
  await expect(pb.getByRole("heading", { name: "This did not load" })).toBeVisible();
  // A's code does not open B, and a sample visitor sees the sample, not a pilot.
  await signIn(pb, b.ws, a.sup);
  await expect(pb.getByRole("alert").filter({ hasText: "do not match" })).toBeVisible();
  await other.close();
  const visitor = await browser.newContext();
  const pv = await visitor.newPage();
  await pv.goto("/work");
  await pv.getByRole("button", { name: "Start the sample" }).click();
  await expect(capTitle(pv)).toHaveText("Remove old lever set and latch");
  expect((await visitor.request.get("/api/work-orders")).status()).toBe(200);
  expect((await (await visitor.request.get("/api/work-orders")).json()).orders).toHaveLength(36);
  expect((await visitor.request.post("/api/work-orders", { data: { task: "Should not exist", site: "Nowhere", technician_id: "t0", items: [{ label: "x1", type: "tick", safety: false }] } })).status()).toBe(403);
  await visitor.close();

  // Five wrong codes for one workspace, then even the right one has to wait.
  const locked = createPilot("Locked Out Ltd (test)");
  for (let i = 0; i < 5; i++) expect((await page.request.post("/api/login", { data: { workspace_id: locked.ws, invite_code: `wrong-code-number-${i}` } })).status()).toBe(401);
  const fresh = await browser.newContext();
  const pl = await fresh.newPage();
  await signIn(pl, locked.ws, locked.sup);
  await expect(pl.getByRole("alert").filter({ hasText: "Too many sign-in attempts. Wait 15 minutes and try again." })).toBeVisible();
  await fresh.close();
});

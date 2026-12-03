import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { GPS_MARK, JOB, actAsSupervisor, finishChecklist, banner, cap, capTitle, exifJpeg, fresh, gate, handover, note, office, samplePhotos, shellCached, startTech, synced, ticks, toCustomerLink } from "./helpers";

const PHONE = { width: 390, height: 844 };
const jobApi = async (page: Page) => (await (await page.request.get(`/api/work-orders/${JOB}`)).json()).job;

test("demo journey: offline capture of two photos and a note, reconnect, one unresolved item, reviewed report, customer copy", async ({ page, context, browser }) => {
  await page.setViewportSize(PHONE);
  await startTech(page);
  await shellCached(page);

  // No network at all (Playwright offline mode): everything is kept on the phone.
  await context.setOffline(true);
  await expect(page.locator(".signal")).toContainText("Signal: none");
  await ticks(page);
  await expect(banner(page)).toContainText("Saved on this device");
  await expect(banner(page)).toContainText("2 items waiting to synchronize. No signal.");
  await samplePhotos(page);
  await note(page);
  await expect(banner(page)).toContainText("5 items waiting");
  await expect(page.locator(".queue li")).toHaveCount(5);
  await expect(page.locator(".queue .chip.s-device")).toHaveCount(5);
  await expect(page.locator(".check li").nth(4)).toContainText("Saved on this device");

  // The queue is durable: reload with no network. The app shell comes from the service worker, the work from IndexedDB.
  await page.reload();
  await expect(banner(page)).toContainText("5 items waiting");
  await expect(capTitle(page)).toHaveText("Key handover: 2 keys");
  await expect(page.locator(".queue .th img")).toHaveCount(2);

  // Reconnect: the `online` event starts the sync, nobody presses anything.
  await context.setOffline(false);
  await synced(page);
  await expect(banner(page)).toContainText("Synchronized");
  await expect(office(page)).toHaveText("Office has 7 actions, each recorded once. Repeat sends ignored: 0.");
  await expect(page.locator(".queue .chip.s-synced")).toHaveCount(5);
  // The second photo's first upload link was out of date and was replaced without help.
  await expect(page.locator(".queue li").filter({ hasText: "Photo after: latch edge" })).toContainText("The upload link had expired. Sent again with a fresh link.");

  // One unresolved checklist item blocks the report.
  await expect(gate(page)).toContainText("Completion report: blocked");
  await expect(gate(page).locator(".chip.s-open")).toHaveCount(1);
  await expect(gate(page).getByRole("button", { name: "Key handover: 2 keys" })).toBeVisible();
  await expect(cap(page)).toContainText("nobody named to receive the keys");
  await handover(page);
  await synced(page);
  await expect(page.locator(".job")).toContainText("Site contact: Marguerite Oyelaran-Hughes");

  // Draft: the recorded example goes through the same checks as a live draft, and says what it is.
  await expect(gate(page)).toContainText("Completion report: ready");
  await gate(page).getByRole("button", { name: "Draft completion report" }).click();
  await expect(gate(page)).toContainText("Revision 1: draft, waiting for supervisor review.");
  await expect(gate(page)).toContainText("Recorded example, not a live analysis");
  await gate(page).getByRole("link", { name: "Open the report" }).click();
  await expect(page).toHaveURL(/\/report\/FP-2262$/);
  await expect(page.getByTestId("recorded")).toContainText("Recorded example, not a live analysis");
  await expect(page.locator("#sec-claimed + ul textarea, section[aria-labelledby=sec-claimed] textarea")).toHaveCount(3);
  // The technician's own words are quoted, but they include fitting the safety-relevant latch with no photo cited, so the quote is held as uncertain.
  await expect(page.locator("section[aria-labelledby=sec-uncertain] li").filter({ hasText: "Its wording matches safety-relevant checklist item C-04" }).locator("textarea")).toHaveValue(/As written by the technician: "Old lever set and latch removed\./);
  await expect(page.locator(".rejected")).toContainText("The strike plate is aligned on the frame.");
  await expect(page.locator(".rejected")).toContainText("Cites P-09, which is not a note, selected photo or checklist item on this job.");
  const uncertain = page.locator("section[aria-labelledby=sec-uncertain]");
  await expect(uncertain.locator("li").filter({ hasText: "A photo or note cannot certify hidden repair quality or safety." }).locator("textarea")).toHaveValue("The new lock case is fire rated and safely fixed inside the door.");
  await expect(page.locator("section[aria-labelledby=sec-observed]")).not.toContainText("fire rated");
  // A claim about the safety-relevant checklist item that rests on a note alone is held as uncertain, whatever its wording.
  await expect(uncertain.locator("li").filter({ hasText: "This concerns a safety-relevant checklist item and rests on a note alone." }).locator("textarea")).toHaveValue("The door now latches by itself when released.");
  await expect(page.locator("section[aria-labelledby=sec-missing] .from")).toContainText("C-04");

  // The technician cannot approve. The supervisor reviews on a desktop.
  await expect(page.getByRole("button", { name: /Approve revision/ })).toHaveCount(0);
  await actAsSupervisor(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  // A supervisor correction is a new revision; revision 1 stays as it was.
  await page.getByRole("button", { name: "Remove entry 1 of Missing photos" }).click();
  await page.getByRole("button", { name: "Save edits as revision 2" }).click();
  await expect(page.locator(".rep-side [role=status]")).toHaveText("Saved as revision 2. Revision 1 is kept unchanged.");
  await page.getByRole("button", { name: "Approve revision 2" }).click();
  await expect(page.locator(".rep-side [role=status]")).toHaveText("Revision 2 approved.");
  await expect(page.locator(".rep-head .rev")).toContainText("Revision 2: Approved by Odalys Brennan-Whitcombe");
  await page.getByText("Read revision 1 as it was").click();
  await expect(page.locator(".revs details")).toContainText("No photo shows the strike plate on the frame");

  // Customer copy.
  await page.getByRole("button", { name: "Create customer link" }).click();
  const href = (await page.getByRole("link", { name: "Open the customer copy" }).getAttribute("href"))!;
  expect(href).toMatch(/^\/r\/[A-Za-z0-9_-]{43}$/);
  await page.getByRole("link", { name: "Open the customer copy" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Door hardware replacement, door D-14");
  await expect(page.locator(".cust-head")).toContainText("Revision 2");
  await expect(page.getByRole("heading", { name: "What was done" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What we could not confirm" })).toBeVisible();
  await expect(page.locator(".cust")).toContainText("Recorded example, not a live analysis");
  await expect(page.locator(".cust")).toContainText("Key handover: 2 keys. Received by Marguerite Oyelaran-Hughes.");
  await expect(page.locator(".pair img")).toHaveCount(3);
  for (const img of await page.locator(".pair img").all()) await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);

  // The export is checked by reopening it somewhere with no session at all, then accepted there.
  const outside = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const cust = await outside.newPage();
  await cust.goto(href);
  await expect(cust.getByRole("heading", { level: 1 })).toHaveText("Door hardware replacement, door D-14");
  await expect(cust.locator(".cust .find")).toContainText("Old lever set and latch removed.");
  await expect(cust.locator(".cust .find")).not.toContainText("strike plate is aligned");   // the entry code rejected never reaches the customer
  await cust.getByRole("button", { name: "Accept revision 2" }).click();
  await expect(cust.locator(".accept [role=alert]")).toHaveText("Enter your full name.");
  await cust.getByLabel("Your full name").fill("Marguerite Oyelaran-Hughes");
  await cust.getByLabel("I accept revision 2 of this report").check();
  await cust.getByRole("button", { name: "Accept revision 2" }).click();
  await expect(cust.locator(".accept")).toContainText("Accepted by Marguerite Oyelaran-Hughes");
  await expect(cust.locator(".accept")).toContainText("for revision 2 only");
  // Printable: the chrome goes, and the running heading sits in a table header group so it repeats on every page.
  await cust.emulateMedia({ media: "print" });
  await expect(cust.locator(".top")).toBeHidden();
  await expect(cust.locator(".runhead")).toHaveText("Completion report FP-2262 · Revision 2 · Door hardware replacement, door D-14");
  expect(await cust.locator(".doc thead").evaluate((e) => getComputedStyle(e).display)).toBe("table-header-group");
  await outside.close();

  // Back in the office the acceptance shows against revision 2.
  await page.goBack();
  await expect(page.locator(".rep-side")).toContainText("Accepted by Marguerite Oyelaran-Hughes");
});

test("acceptance: the customer link exposes only the approved job", async ({ page, browser }) => {
  const href = await toCustomerLink(page);
  const outside = await browser.newContext();
  const cust = await outside.newPage();
  await cust.goto(href);
  await expect(cust.getByRole("heading", { level: 1 })).toHaveText("Door hardware replacement, door D-14");
  await expect(cust.locator(".top nav")).toHaveCount(0);
  // The token is not a session: nothing else in the workspace opens with it.
  for (const p of ["/api/session", "/api/work-orders", `/api/work-orders/${JOB}`, "/api/work-orders/FP-2268", "/api/photos/P-02/blob", "/api/audit"]) expect((await outside.request.get(p)).status(), p).toBe(401);
  expect((await outside.request.get(`/api/public/report/${href.slice(3)}/photos/P-02`)).status()).toBe(200);
  await cust.goto("/work");
  await expect(cust.getByRole("button", { name: "Start the sample" })).toBeVisible();
  await cust.goto(href.slice(0, -2) + "zz");
  await expect(cust.getByRole("heading", { level: 1 })).toHaveText("This link is not valid");

  // An edit after sign-off: the link shows nothing until the new revision is approved.
  await page.getByRole("button", { name: "Remove entry 1 of Missing photos" }).click();
  await expect(page.locator(".rep-side")).toContainText("Saving will replace the approval");
  await page.getByRole("button", { name: "Save edits as revision 2" }).click();
  await expect(page.locator(".rep-head .rev")).toContainText("Revision 2: Draft, not approved");
  await cust.goto(href);
  await expect(cust.getByRole("heading", { level: 1 })).toHaveText("This report is being revised");
  await page.getByRole("button", { name: "Approve revision 2" }).click();
  await expect(page.locator(".rep-side [role=status]")).toHaveText("Revision 2 approved.");
  await cust.getByRole("button", { name: "Check again" }).click();
  await expect(cust.locator(".cust-head")).toContainText("Revision 2");

  // Revocation.
  await page.getByRole("button", { name: "Withdraw link" }).click();
  await expect(page.locator(".links")).toContainText("Withdrawn.");
  await cust.reload();
  await expect(cust.getByRole("heading", { level: 1 })).toHaveText("This link no longer opens");
  expect((await outside.request.get(`/api/public/report/${href.slice(3)}/photos/P-02`)).status()).toBe(410);
  await outside.close();
});

test("conflict: two devices editing the same checklist item must reconcile before final approval", async ({ page, browser }) => {
  await startTech(page);
  await page.getByRole("button", { name: "Add a second device" }).click();
  const join = (await page.locator(".joinlink").getAttribute("href"))!;
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const b = await ctxB.newPage();
  await b.goto(join);
  await expect(capTitle(b)).toHaveText("Remove old lever set and latch");
  await expect(b).toHaveURL(/\/work$/);

  // Phone A loses signal and writes the note. Phone B writes a different note and gets through first.
  await page.getByRole("switch", { name: "Simulate no signal" }).click();
  await page.getByRole("button", { name: /Do this now\s*: Work note for the customer/ }).click();
  await page.getByLabel("Note", { exact: true }).fill("Latch sticks slightly. Told the Block C office.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(banner(page)).toContainText("1 item waiting");
  await ticks(b); await samplePhotos(b);
  await note(b, "Latch tested five times, closes cleanly.");
  await handover(b); await synced(b);

  await page.getByRole("switch", { name: "Simulate no signal" }).click();
  await synced(page);
  await expect(page.locator(".queue li").first()).toContainText("Conflict, needs a decision");
  const conflict = page.getByRole("group", { name: "Conflict on item 7" });
  await expect(conflict).toContainText("Latch tested five times, closes cleanly.");
  await expect(conflict).toContainText("Latch sticks slightly. Told the Block C office.");

  // The office can draft, but the supervisor cannot approve while the conflict stands.
  await gate(page).getByRole("button", { name: "Draft completion report" }).click();
  await gate(page).getByRole("link", { name: "Open the report" }).click();
  await actAsSupervisor(page);
  await expect(page.getByRole("button", { name: "Approve revision 1" })).toBeDisabled();
  await expect(page.locator("#ap-why-side")).toContainText("Checklist item 7 was changed on two devices");
  const refused = await page.request.post(`/api/work-orders/${JOB}/revisions/1/approve`);
  expect([refused.status(), (await refused.json()).error.code]).toEqual([422, "unreconciled_conflict"]);

  // Reconcile, redraft from the reconciled checklist, approve.
  await page.getByRole("link", { name: "Workspace" }).click();
  await page.getByRole("group", { name: "Conflict on item 7" }).getByRole("button", { name: "Keep this one instead" }).click();
  await expect(page.getByRole("group", { name: "Conflict on item 7" })).toHaveCount(0);
  await expect(page.locator(".check li").nth(6)).toContainText("Latch sticks slightly. Told the Block C office.");
  await expect(gate(page)).toContainText("The checklist changed after it was written, so it must be drafted again.");
  await gate(page).getByRole("button", { name: "Draft the report again" }).click();
  await expect(gate(page)).toContainText("Revision 2: draft");
  await gate(page).getByRole("link", { name: "Open the report" }).click();
  await page.getByRole("button", { name: "Approve revision 2" }).click();
  await expect(page.locator(".rep-side [role=status]")).toHaveText("Revision 2 approved.");
  await expect(page.locator(".sources .notes").first()).toContainText("Latch sticks slightly");
  await ctxB.close();
});

test("simulate no signal blocks the network layer; sign-out is guarded when work is pending and clears the device", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startTech(page);
  const sent: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) sent.push(new URL(r.url()).pathname); });
  await page.getByRole("switch", { name: "Simulate no signal" }).click();
  await expect(page.getByRole("switch", { name: "Simulate no signal" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".signal")).toContainText("Signal: none (simulated)");
  await page.getByRole("button", { name: "Mark done" }).click();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(banner(page)).toContainText("1 item waiting to synchronize. No signal.");
  expect(sent).toEqual([]);
  // The switch survives a reload, and so does the work.
  await page.reload();
  await expect(banner(page)).toContainText("1 item waiting");
  expect((await jobApi(page)).office.actions).toBe(2);

  await page.getByRole("button", { name: "Sign out" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 item only on this device");
  await expect(dialog.getByRole("button", { name: "Stay signed in" })).toBeFocused();
  await dialog.getByRole("button", { name: "Stay signed in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeFocused();
  await expect(banner(page)).toContainText("1 item waiting");
  await page.getByRole("button", { name: "Sign out" }).click();
  await dialog.getByRole("button", { name: "Sign out and lose 1 item" }).click();
  await expect(page.getByRole("heading", { name: "Signed out" })).toBeFocused();
  await expect(page.locator(".panel")).toContainText("1 item that had not synchronized was discarded.");
  expect(await page.evaluate(async () => ({
    keys: Object.keys(localStorage).filter((k) => k.startsWith("fp.")),
    queue: await new Promise((res) => { const r = indexedDB.open("fieldproof"); r.onsuccess = () => { res([...r.result.objectStoreNames]); r.result.close(); indexedDB.deleteDatabase("fieldproof"); }; }),
  }))).toEqual({ keys: [], queue: [] });
  expect((await page.request.get("/api/session")).status()).toBe(401);

  await page.getByRole("button", { name: "Sign in again (restarts the sample)" }).click();
  await expect(capTitle(page)).toHaveText("Remove old lever set and latch");
  await expect(banner(page)).toContainText("0 items waiting");
  await expect(page.locator(".queue li")).toHaveCount(0);
});

test("phone first viewport at 390x844: banner, current job and the capture control are all visible; controls are 48 px; no overflow down to 360", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startTech(page);
  for (const el of [banner(page), page.locator(".job .id"), page.locator(".job h2"), capTitle(page), page.getByRole("button", { name: "Mark done" })]) {
    const box = (await el.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
  }
  expect((await page.getByRole("button", { name: "Mark done" }).boundingBox())!.height).toBeGreaterThanOrEqual(56);
  await ticks(page);   // the photo card: three capture controls
  const small = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a, select, textarea, input:not([type=checkbox]):not([type=file]), label.btn, label.ck, summary")]
    .filter((e) => e.offsetParent !== null && !e.classList.contains("skip")).map((e) => ({ t: (e.textContent || e.id).trim().slice(0, 40), h: Math.round(e.getBoundingClientRect().height), inline: getComputedStyle(e).display === "inline" }))
    .filter((e) => e.h < 48 && !e.inline));
  expect(await small(page)).toEqual([]);
  const overflow = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  for (const w of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width: w, height: 844 });
    for (const path of ["/", "/work"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect.poll(() => overflow(page), { message: `${path} at ${w}` }).toBeLessThanOrEqual(0);   // the settled layout, not a frame mid-load
    }
  }
  await page.setViewportSize(PHONE);
  await page.goto("/");
  expect(await small(page)).toEqual([]);
});

test("landing at 768x1024: the record plate, the headline and the technician-screen action are all in the first viewport", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  for (const el of [page.getByRole("heading", { level: 1 }), page.getByRole("link", { name: "Try the technician screen" }), page.locator(".rec-head"), page.locator(".cmp"), page.locator(".cmp-ctl")]) {
    await expect(el).toBeVisible();
    const b = (await el.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual(1024);
  }
  await expect(page.getByRole("link", { name: "Try the technician screen" })).toHaveCount(1);   // one action per breakpoint, not two
  await page.getByRole("link", { name: "Try the technician screen" }).click();
  await expect(page).toHaveURL(/\/work$/);
});

test("accessibility: axe finds nothing on the main screens, including 7:1 contrast", async ({ page, browser }) => {
  const scan = async (p: Page, name: string) => {
    const aa = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const aaa = await new AxeBuilder({ page: p }).withRules(["color-contrast-enhanced", "target-size"]).analyze();
    expect([...aa.violations, ...aaa.violations].map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  };
  await page.emulateMedia({ reducedMotion: "reduce" });   // colours are measured at rest, not halfway through the banner's 200 ms change
  await page.goto("/");
  await scan(page, "landing");
  await page.setViewportSize(PHONE);
  await page.goto("/work");
  await scan(page, "start gate");
  await startTech(page);
  await page.getByRole("switch", { name: "Simulate no signal" }).click();
  await ticks(page);
  await scan(page, "phone, saved on device");
  await page.getByRole("button", { name: "Sign out" }).click();
  await scan(page, "sign-out dialog");
  await page.getByRole("button", { name: "Stay signed in" }).click();
  await page.getByRole("switch", { name: "Simulate no signal" }).click();
  await synced(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(page.getByRole("group", { name: /Schedule by technician/ })).toBeVisible();
  await page.getByRole("button", { name: /^FP-2273,/ }).click();
  await scan(page, "dispatch");
  await fresh(page);
  const href = await toCustomerLink(page);
  await scan(page, "report, crew view");
  const outside = await browser.newContext();
  const cust = await outside.newPage();
  await cust.goto(href);
  await expect(cust.getByRole("heading", { level: 1 })).toBeVisible();
  await scan(cust, "customer copy");
  await cust.setViewportSize(PHONE);
  await scan(cust, "customer copy, phone");
  await outside.close();
});

test("dispatcher schedule: a block selects its ledger row, rows are selectable, filters work and reset", async ({ page }) => {
  await startTech(page);
  await page.getByRole("button", { name: /^FP-2273,/ }).click();
  await expect(page.getByRole("button", { name: /^FP-2273,/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("tr.sel")).toContainText("FP-2273");
  await expect(page.locator(".picked")).toHaveText("FP-2273: Follow-up raised, 09:15 to 10:15");
  await page.getByRole("button", { name: "Select FP-2262" }).click();
  await expect(page.getByRole("button", { name: /^FP-2262,/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("tr.sel.live")).toContainText("Office has 2 actions");
  await page.getByLabel("Find a job, site or person").fill("nursery");
  await expect(page.locator(".shown")).toContainText("Showing 3 of 36 jobs");
  await page.getByLabel("Status").selectOption("Scheduled");
  await page.getByLabel("Find a job, site or person").fill("zzz");
  await expect(page.locator(".ledger tbody")).toContainText("No job matches.");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator(".ledger tbody tr")).toHaveCount(36);
  // A dispatcher reads the schedule and cannot capture or sign anything.
  await page.getByLabel("Acting as").selectOption({ label: "Ffion Abernathy-Okoro (dispatcher)" });
  await expect(cap(page)).toContainText("This phone belongs to the technician");
  expect((await page.request.post("/api/sync", { data: { device_id: "device-xxxx", mutations: [{ id: "disp-mut-1", job_id: JOB, item_n: 3, base_version: 1, kind: "tick" }] } })).status()).toBe(403);
  await page.goto("/nope");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("There is no page here");
});

test("crew report on a phone: review state and Approve / Send back stay on screen; sections jump with counts; a sent-back draft returns to the technician", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startTech(page);
  await finishChecklist(page);
  await gate(page).getByRole("button", { name: "Draft completion report" }).click();
  await gate(page).getByRole("link", { name: "Open the report" }).click();
  const bar = page.getByTestId("actbar");
  const inView = async () => { const b = (await bar.boundingBox())!; expect(b.y).toBeGreaterThan(PHONE.height / 2); expect(b.y + b.height).toBeLessThanOrEqual(PHONE.height + 1); };
  await expect(bar).toContainText("Rev 1: Draft, not approved");
  await inView();
  await actAsSupervisor(page);
  // Without scrolling: the state and both decisions.
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await inView();
  await expect(bar.getByRole("button", { name: "Approve revision 1" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Send back" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Report sections" }).getByRole("button")).toHaveText(["Claimed work 3", "Observed evidence 3", "Uncertain 4", "Missing photos 1"]);
  await page.getByRole("button", { name: "Uncertain 4" }).click();
  await expect(page.getByRole("heading", { name: /^Uncertain/ })).toBeFocused();
  await expect(page.getByRole("heading", { name: /^Uncertain/ })).toBeInViewport();
  await inView();   // still there after the jump

  await bar.getByRole("button", { name: "Send back" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Send back to the technician" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Say what needs changing.");
  await dialog.getByLabel("What needs changing before you can approve it").fill("Say who received the keys in the report text.");
  await dialog.getByRole("button", { name: "Send back to the technician" }).click();
  await expect(bar).toContainText("Rev 1: Sent back");
  await expect(bar.getByRole("button", { name: "Approve revision 1" })).toHaveCount(0);
  await expect(page.getByTestId("sentback")).toContainText("Say who received the keys in the report text.");

  // The technician sees why on the phone, corrects the text, and the supervisor approves the new revision from the bar.
  await page.getByLabel("Acting as").selectOption({ label: "Imre Vasquez-Lindqvist (technician)" });
  // Switching actor reloads the page; wait for a control only the technician's view has before navigating on.
  await expect(bar.getByRole("button", { name: "Act as supervisor to approve" })).toBeVisible();
  await page.getByRole("link", { name: "Workspace" }).click();
  await expect(gate(page)).toContainText("Sent back by the supervisor: Say who received the keys in the report text.");
  await gate(page).getByRole("link", { name: "Open the report" }).click();
  await page.getByLabel("Claimed work, entry 1").fill("Door D-14 confirmed with the Block C office. Two keys handed to Marguerite Oyelaran-Hughes.");
  await expect(bar).toContainText("Unsaved edits.");
  await bar.getByRole("button", { name: "Save edits as revision 2" }).click();
  await expect(bar).toContainText("Rev 2: Draft, not approved");
  await actAsSupervisor(page);
  await bar.getByRole("button", { name: "Approve revision 2" }).click();
  await expect(bar).toContainText("Rev 2: Approved");
});

test("pricing: a labeled hypothesis, and a pilot form that stores privately with consent", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page).toHaveTitle("Pricing (planned, not on sale) · FieldProof");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("$79 a month per crew");
  await expect(page.locator(".pr-head")).toContainText("Planned price, not on sale");
  await expect(page.locator(".pr-plan")).toContainText("$12 a month for each technician beyond five");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".pr-form [role=alert]")).toHaveText("Enter an email address we can reply to.");
  await expect(page.getByLabel("Work email")).toBeFocused();
  await page.getByLabel("Work email").fill("owner@example.org");
  await page.getByLabel("Company").fill("Example Maintenance Ltd");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".pr-form [role=alert]")).toHaveText("Tick the box so we may keep these details and reply.");
  await page.getByLabel("You may store these details and email me about a FieldProof pilot.").check();
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Thank you. We have your details." })).toBeFocused();
  expect((await page.request.get("/api/pilot-interest")).status()).toBe(404);   // nothing reads the table back
  // Share metadata on the landing, and only the marketing routes may be indexed.
  await page.goto("/");
  await expect(page).toHaveTitle("FieldProof: finish the job before you leave the site");
  expect(await page.locator('meta[property="og:title"]').getAttribute("content")).toContain("FieldProof");
  expect(await page.locator('meta[name="description"]').getAttribute("content")).toBeTruthy();
  const robots = async (p: string) => (await page.request.get(p)).headers()["x-robots-tag"];
  expect([await robots("/"), await robots("/pricing"), await robots("/work"), await robots("/report/FP-2262"), await robots("/api/session")]).toEqual([undefined, undefined, "noindex", "noindex", "noindex"]);
  expect(await (await page.request.get("/robots.txt")).text()).toContain("Allow: /pricing$");
});

for (const where of ["app", "standalone"] as const) {
  test(`walkthrough (${where}): keyboard only, no sign-in, no API call; one copy per ID, code decides the draft, an edit voids the acceptance`, async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    await page.goto(where === "app" ? "/walkthrough/" : "file://" + fileURLToPath(new URL("../walkthrough/standalone.html", import.meta.url)));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Can this job be closed, with proof the customer accepts?");
    const key = async (name: string | RegExp) => { await page.getByRole("button", { name }).focus(); await page.keyboard.press("Enter"); };
    await page.getByRole("switch", { name: "Phone has signal" }).focus();
    await page.keyboard.press("Space");
    for (const n of [/^Record: Tick/, /^Record: Photo P-02/, /^Record: Note N-02/]) await key(n);
    await expect(page.locator("#banner")).toHaveText("Saved on this device. 3 items waiting. No signal.");
    await expect(page.locator("#office li")).toHaveCount(0);
    await expect(page.locator("#draft li").nth(1)).toContainText("Rejected");          // the office has no P-02 yet
    await expect(page.getByRole("button", { name: "Supervisor: approve revision 1" })).toBeDisabled();
    await page.getByRole("switch", { name: "Phone has signal" }).focus();
    await page.keyboard.press("Space");
    await expect(page.locator("#banner")).toHaveText("Synchronized. 0 items waiting.");
    await key("Send everything again (the reply was lost)");
    await expect(page.locator("#repeats")).toHaveText("Office has 3 actions. Repeat sends ignored: 3.");
    await expect(page.locator("#draft li")).toContainText(["Stands", "Stands", "Rejected", "Moved to uncertain", "Rejected"]);
    await expect(page.locator("#why")).toHaveText("2 of 5 checklist actions have not reached the office yet. The report waits for them.");
    await key(/^Record: Photo P-03/); await key(/^Record: Key handover/);
    await expect(page.locator("#draft li").nth(2)).toContainText("Stands");
    await expect(page.locator("#draft li").nth(4)).toContainText("Cites P-09, which the office does not have.");
    await key("Supervisor: approve revision 1");
    await expect(page.getByRole("button", { name: "Customer: accept this revision" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#record")).toContainText("Accepted by the customer, for revision 1 only.");
    await page.keyboard.press("Enter");   // focus moved to the edit button
    await expect(page.locator("#record")).toContainText("Revision 2 is a new draft. Revision 1 is kept unchanged");
    await expect(page.locator("#record")).toContainText("acceptance of it no longer applies");
    // No sign-in and no API call; the standalone file asks the network for nothing at all.
    expect(requests.filter((u) => u.includes("/api/"))).toEqual([]);
    if (where === "standalone") expect(requests.filter((u) => !u.startsWith("file:"))).toEqual([]);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });
}

// These three intercept requests to stand in for a bad network. WebKit does not show a service worker controlled
// page's requests to the interceptor, so the service worker is off here; the journey above runs with it on.
test.describe("with requests intercepted", () => {
  test.use({ serviceWorkers: "block" });

test("acceptance: a reconnect creates exactly one copy of each action", async ({ page, browserName }) => {
  // CPU_THROTTLE=6 slows the page six-fold (Chromium only) to shake out assertions that depend on timing.
  if (process.env.CPU_THROTTLE && browserName === "chromium") await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.CPU_THROTTLE) });
  await startTech(page);
  // The request reaches the office, then the reply is lost on the way back.
  // The banner reads "1 item waiting" from the moment of the tap, so it says nothing about the server. The test waits
  // for the server's own reply to the intercepted request, then drops it.
  let lost = 0, officeReplied = () => {};
  const replied = new Promise<void>((r) => { officeReplied = r; });
  await page.route("**/api/sync", async (route) => {
    if (lost++ === 0) { const res = await route.fetch(); expect(res.status()).toBe(200); officeReplied(); await route.abort("connectionreset"); } else await route.continue();
  });
  await page.getByRole("button", { name: "Mark done" }).click();
  await replied;
  expect((await jobApi(page)).items[2]).toMatchObject({ state: "done", version: 2 });   // the office already has it
  await expect(banner(page)).toContainText("1 item waiting");                           // and the phone does not know
  // The phone sends it again; a double tap on Sync now is also harmless.
  await page.getByRole("button", { name: "Sync now" }).dblclick();
  await synced(page);
  await expect(office(page)).toHaveText("Office has 3 actions, each recorded once. Repeat sends ignored: 1.");

  // Same thing with the built-in weak-signal switch, on a note this time.
  await page.unroute("**/api/sync");
  await page.getByRole("button", { name: /Do this now\s*: Work note for the customer/ }).click();
  await page.getByRole("switch", { name: "Simulate lost replies (weak signal)" }).click();
  await page.getByLabel("Note", { exact: true }).fill("Only one of these may exist.");
  await page.getByRole("button", { name: "Save note" }).click();
  // Wait on the server, not the banner: the office has the note, while the phone still counts it as waiting.
  await expect.poll(async () => (await jobApi(page)).notes.length).toBe(2);
  await expect(banner(page)).toContainText("1 item waiting");
  await page.getByRole("switch", { name: "Simulate lost replies (weak signal)" }).click();
  await synced(page);
  await expect(office(page)).toHaveText("Office has 4 actions, each recorded once. Repeat sends ignored: 2.");
  const job = await jobApi(page);
  expect(job.notes.map((n: { id: string }) => n.id)).toEqual(["N-01", "N-02"]);
  expect(job.items.map((i: { version: number }) => i.version)).toEqual([1, 1, 2, 1, 1, 1, 2, 1]);
  await expect(page.locator(".queue li")).toHaveCount(2);
});

test("slow network: the report cannot be drafted from a view the office has moved past, and every photo taken is in it", async ({ page }) => {
  await startTech(page);
  // Every reload of the job view arrives 3 s after the office answered it, as on a poor connection. Sync itself is
  // fast, so the phone's queue empties ("0 items waiting") well before the screen has the office's current view.
  await page.route(`**/api/work-orders/${JOB}`, async (route) => {
    const response = await route.fetch().catch(() => null);
    await new Promise((r) => setTimeout(r, 3000));
    await (response ? route.fulfill({ response }) : route.abort()).catch(() => undefined);
  });
  await ticks(page); await samplePhotos(page); await note(page); await handover(page);
  await synced(page);
  // At this moment the view on screen is older than the office's. Drafting is held until it has caught up.
  expect((await jobApi(page)).photos.map((p: { status: string }) => p.status)).toEqual(["uploaded", "uploaded", "uploaded"]);   // the office has all three photos
  await gate(page).getByRole("button", { name: "Draft completion report" }).click();   // waits until the button is enabled
  await expect(gate(page)).toContainText("Revision 1: draft, waiting for supervisor review.", { timeout: 20_000 });   // each reload is 3 s late here
  const [rev] = (await (await page.request.get(`/api/work-orders/${JOB}/revisions`)).json()).revisions;
  expect(rev.content.photos.map((p: { id: string }) => p.id)).toEqual(["P-01", "P-02", "P-03"]);
  expect(rev.content.rejected.map((e: { refs: string[] }) => e.refs)).toEqual([["P-09"]]);   // only the invented one
  // The server refuses a draft request made from an older view, whatever the screen does.
  const old = await page.request.post(`/api/work-orders/${JOB}/report`, { data: { idempotency_key: "stale-view-key-1", photo_ids: ["P-01"], data_version: 1 } });
  expect([old.status(), (await old.json()).error.code]).toEqual([409, "stale_view"]);
});

test("acceptance: report generation waits for referenced uploads", async ({ page }) => {
  await startTech(page);
  await page.route("**/api/photos/*/blob*", (route) => (route.request().method() === "PUT" ? route.abort("connectionfailed") : route.continue()));
  await ticks(page); await samplePhotos(page); await note(page); await handover(page);
  // Every action has reached the office. The two photo files have not.
  await expect(banner(page)).toContainText("2 items waiting");
  expect((await jobApi(page)).photos.map((p: { status: string }) => p.status)).toEqual(["uploaded", "pending", "pending"]);
  await expect(gate(page)).toContainText("2 photos still uploading: the report waits for them.");
  await gate(page).getByRole("button", { name: "Draft completion report" }).click();
  await expect(gate(page)).toContainText("Waiting for 2 photo uploads: P-02, P-03.");
  await page.waitForTimeout(2500);   // polls keep asking; the job must keep waiting
  await expect(gate(page)).toContainText("Waiting for 2 photo uploads: P-02, P-03.");
  expect((await (await page.request.get(`/api/work-orders/${JOB}/revisions`)).json()).revisions).toEqual([]);

  await page.unroute("**/api/photos/*/blob*");
  await page.getByRole("button", { name: "Sync now" }).click();
  await synced(page);
  await expect(gate(page)).toContainText("Revision 1: draft, waiting for supervisor review.");
  const revs = (await (await page.request.get(`/api/work-orders/${JOB}/revisions`)).json()).revisions;
  expect(revs).toHaveLength(1);
  expect(revs[0].content.photos.map((p: { id: string }) => p.id)).toEqual(["P-01", "P-02", "P-03"]);
});

test("photos: denied camera falls back to the file picker; files are re-encoded without metadata under 300 KB; a failed upload can be retried", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startTech(page);
  await ticks(page);
  // No camera permission is granted in this browser.
  await page.getByRole("button", { name: "Take photo" }).click();
  await expect(cap(page).getByRole("alert").first()).toContainText(/Camera permission was denied|No camera is available here/);
  const file = page.getByLabel("Choose a photo file for: Photo after: corridor side");
  await expect(file).toBeFocused();
  // Not an image: said in words, nothing queued.
  await file.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a picture") });
  await expect(cap(page).locator(".err")).toContainText("not an image");
  await expect(page.locator(".queue li")).toHaveCount(2);

  // A multi-megabyte JPEG with an Exif block. The first upload attempt fails on the server side.
  const original = await exifJpeg(page);
  expect(original.length).toBeGreaterThan(1_000_000);
  expect(original.includes(GPS_MARK)).toBe(true);
  let failed = 0;
  await page.route("**/api/photos/*/blob*", (route) => (route.request().method() === "PUT" && failed++ === 0 ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "server_error", message: "Something went wrong on the server. Nothing was changed." } }) }) : route.continue()));
  await file.setInputFiles({ name: "IMG_0042.jpg", mimeType: "image/jpeg", buffer: original });
  await expect(capTitle(page)).toHaveText("Photo after: latch edge");
  const row = page.locator(".queue li").first();
  await expect(row).toContainText("Sync failed");
  await expect(banner(page)).toContainText("1 failed, retry below.");
  await row.getByRole("button", { name: "Retry Photo after: corridor side" }).click();
  await synced(page);
  await expect(row).toContainText("Synchronized");

  const stored = await page.request.get("/api/photos/P-02/blob");
  const bytes = await stored.body();
  expect(stored.headers()["content-type"]).toBe("image/jpeg");
  expect(bytes.length).toBeLessThanOrEqual(300_000);
  expect(bytes.length).toBeGreaterThan(5_000);
  expect(bytes.includes("Exif")).toBe(false);
  expect(bytes.includes(GPS_MARK)).toBe(false);
  // The original, sent as it is, is refused by the server before it is even parsed.
  const token = (await (await page.request.post("/api/photos/P-02/upload-token", { data: {} })).json()).token;
  expect((await page.request.put(`/api/photos/P-02/blob?token=${token}`, { data: original, headers: { "Content-Type": "image/jpeg" } })).status()).toBe(413);
  expect((await jobApi(page)).photos[1].bytes).toBe(bytes.length);
});
});

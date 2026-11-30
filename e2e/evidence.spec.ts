// Writes real screenshots of the built app into evidence/. Chromium only.
import { expect, test } from "@playwright/test";
import { banner, capTitle, fresh, startTech, synced, ticks, toCustomerLink } from "./helpers";

test.skip(({ browserName }) => browserName !== "chromium", "screenshots are taken once");

for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]] as const) {
  test(`screenshots at ${w}x${h}`, async ({ page, browser }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".cmp svg")).toHaveCount(2);
    await page.screenshot({ path: `evidence/landing-${w}x${h}.png` });
    await page.goto("/pricing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.screenshot({ path: `evidence/pricing-${w}x${h}.png`, fullPage: true });
    await startTech(page);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `evidence/workspace-${w}x${h}.png` });
    if (w >= 1024) { await page.locator(".ledger").scrollIntoViewIfNeeded(); await page.evaluate(() => scrollTo(0, 420)); await page.screenshot({ path: `evidence/workspace-ledger-${w}x${h}.png` }); await page.evaluate(() => scrollTo(0, 0)); }
    // Captured with no signal: two ticks and a photo held on the device.
    await page.getByRole("switch", { name: "Simulate no signal" }).click();
    await ticks(page);
    await page.getByRole("button", { name: "Use sample drawing (illustrative)" }).click();
    await expect(capTitle(page)).toHaveText("Photo after: latch edge");
    await expect(banner(page)).toContainText("3 items waiting");
    await page.waitForTimeout(300);   // banner colour change
    await page.screenshot({ path: `evidence/workspace-saved-on-device-${w}x${h}.png` });
    if (w !== 1440 && w !== 390) return;
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.screenshot({ path: `evidence/sign-out-guard-${w}x${h}.png` });
    await page.getByRole("button", { name: "Stay signed in" }).click();
    await page.getByRole("switch", { name: "Simulate no signal" }).click();
    await synced(page);

    await fresh(page);
    const href = await toCustomerLink(page);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `evidence/report-crew-${w}x${h}.png` });
    const outside = await browser.newContext({ viewport: { width: w, height: h } });
    const cust = await outside.newPage();
    await cust.goto(href);
    await expect(cust.locator(".pair img").first()).toBeVisible();
    for (const img of await cust.locator(".pair img").all()) await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
    await cust.screenshot({ path: `evidence/customer-copy-full-${w}x${h}.png`, fullPage: true });
    if (w === 1440) {
      // The printable report as the browser pages it, on the two papers customers actually print on.
      for (const format of ["Letter", "A4"] as const) {
        const pdf = await cust.pdf({ path: `evidence/customer-copy-${format.toLowerCase()}.pdf`, format });
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
        expect(pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g)!.length, `${format} pages`).toBeGreaterThan(1);
      }
    }
    await outside.close();
    await page.goto("/no-such-page");
    await page.screenshot({ path: `evidence/404-${w}x${h}.png` });
  });
}

// Operational states, each reached through the real code path with one request held, emptied or failed.
test("screenshots of a loading state, an empty state and an error state with retry", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startTech(page);
  // Empty: the report page before any draft exists.
  await page.goto("/report/FP-2262");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No report draft yet");
  await page.screenshot({ path: "evidence/state-empty-report-390x844.png" });
  // Loading: the revisions request is held open.
  let release = () => {};
  await page.route("**/api/work-orders/*/revisions", async (route) => { await new Promise<void>((r) => { release = r; }); await route.continue().catch(() => undefined); });
  await page.reload();
  await expect(page.getByText("Loading the report")).toBeVisible();
  await page.screenshot({ path: "evidence/state-loading-report-390x844.png" });
  release();
  await page.unroute("**/api/work-orders/*/revisions");
  // Error with retry: the server fails once, the retry succeeds.
  let failed = 0;
  await page.route("**/api/work-orders/*/revisions", (route) => (failed++ === 0 ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "server_error", message: "Something went wrong on the server. Nothing was changed." } }) }) : route.continue()));
  await page.reload();
  await expect(page.getByRole("heading", { name: "This did not load" })).toBeVisible();
  await page.screenshot({ path: "evidence/state-error-retry-390x844.png" });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No report draft yet");
});

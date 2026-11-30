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
    await page.screenshot({ path: `evidence/landing-full-${w}x${h}.png`, fullPage: true });
    await startTech(page);
    await page.screenshot({ path: `evidence/workspace-${w}x${h}.png` });
    // Captured with no signal: two ticks and a photo held on the device.
    await page.getByRole("switch", { name: "Simulate no signal" }).click();
    await ticks(page);
    await page.getByRole("button", { name: "Use sample drawing (illustrative)" }).click();
    await expect(capTitle(page)).toHaveText("Photo after: latch edge");
    await expect(banner(page)).toContainText("3 items waiting");
    await page.waitForTimeout(300);   // banner colour change
    await page.screenshot({ path: `evidence/workspace-saved-on-device-${w}x${h}.png` });
    await page.screenshot({ path: `evidence/workspace-saved-on-device-full-${w}x${h}.png`, fullPage: true });
    if (w !== 1440 && w !== 390) return;
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.screenshot({ path: `evidence/sign-out-guard-${w}x${h}.png` });
    await page.getByRole("button", { name: "Stay signed in" }).click();
    await page.getByRole("switch", { name: "Simulate no signal" }).click();
    await synced(page);

    await fresh(page);
    const href = await toCustomerLink(page);
    await page.screenshot({ path: `evidence/report-crew-${w}x${h}.png` });
    await page.screenshot({ path: `evidence/report-crew-full-${w}x${h}.png`, fullPage: true });
    const outside = await browser.newContext({ viewport: { width: w, height: h } });
    const cust = await outside.newPage();
    await cust.goto(href);
    await expect(cust.locator(".pair img").first()).toBeVisible();
    for (const img of await cust.locator(".pair img").all()) await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
    await cust.screenshot({ path: `evidence/customer-copy-${w}x${h}.png` });
    await cust.screenshot({ path: `evidence/customer-copy-full-${w}x${h}.png`, fullPage: true });
    if (w === 1440) {
      // The printable report, as the browser pages it. Narrow paper so the running heading has pages to repeat on.
      const pdf = await cust.pdf({ path: "evidence/customer-copy.pdf", format: "A5" });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g)!.length).toBeGreaterThan(1);
    }
    await outside.close();
    await page.goto("/no-such-page");
    await page.screenshot({ path: `evidence/404-${w}x${h}.png` });
  });
}

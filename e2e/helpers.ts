import { expect, type Page } from "@playwright/test";

export const JOB = "FP-2262";
export const banner = (page: Page) => page.getByTestId("banner");
export const gate = (page: Page) => page.getByTestId("report-gate");
export const cap = (page: Page) => page.locator(".capture");
export const capTitle = (page: Page) => page.locator(".capture h3");
export const office = (page: Page) => page.getByTestId("office");

// A clean browser: no session, nothing stored on the device.
export async function fresh(page: Page) {
  await page.context().clearCookies();
  await page.goto("/no-such-page");   // a page that holds no connection to the device store, so the delete is not blocked
  await page.evaluate(() => new Promise((r) => { localStorage.clear(); const q = indexedDB.deleteDatabase("fieldproof"); q.onsuccess = q.onerror = q.onblocked = () => r(null); }));
}

export async function startTech(page: Page) {
  await page.goto("/work");
  await page.getByRole("button", { name: "Start the sample" }).click();
  await expect(capTitle(page)).toHaveText("Remove old lever set and latch");
  await expect(banner(page)).toContainText("Synchronized");
}
// The service worker has to control the page before it can serve the shell with no network.
export const shellCached = (page: Page) => page.waitForFunction(async () => !!navigator.serviceWorker.controller && !!(await caches.match("/")) && (await (await caches.open("fieldproof-shell-v1")).keys()).length >= 8);

export async function ticks(page: Page) {
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(capTitle(page)).toHaveText("Fit new latch, lever set and strike plate");
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(capTitle(page)).toHaveText("Photo after: corridor side");
}
export async function samplePhotos(page: Page) {
  await page.getByRole("button", { name: "Use sample drawing (illustrative)" }).click();
  await expect(capTitle(page)).toHaveText("Photo after: latch edge");
  await page.getByRole("button", { name: "Use sample drawing (illustrative)" }).click();
  await expect(capTitle(page)).toHaveText("Work note for the customer");
}
export async function note(page: Page, text = "Old lever set and latch removed. New latch, lever set and strike plate fitted. Door latches by itself when released.") {
  await page.getByLabel("Note", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(capTitle(page)).toHaveText("Key handover: 2 keys");
}
export async function handover(page: Page) {
  await page.getByLabel("Name of the person who received the keys").fill("Marguerite Oyelaran-Hughes");
  await page.getByRole("button", { name: "Record handover" }).click();
  await expect(capTitle(page)).toHaveText("All 8 items done");
}
export const synced = (page: Page) => expect(banner(page)).toContainText("0 items waiting", { timeout: 20_000 }); // a real network is slower than localhost

// The supervisor switch is in the side column on a desktop and in the bottom action bar on a phone.
export async function actAsSupervisor(page: Page) {
  await page.getByRole("button", { name: /Act as (Odalys Brennan-Whitcombe \(supervisor\)|supervisor to approve)/ }).click();
  // The page reloads as the supervisor; wait for a control only they have before touching anything.
  await expect(page.getByRole("button", { name: /^Approve revision \d+$/ })).toBeVisible();
}
export const finishChecklist = async (page: Page) => { await ticks(page); await samplePhotos(page); await note(page); await handover(page); await synced(page); };

// Technician finishes, drafts the report, the supervisor approves it and creates a customer link. Returns the link path.
export async function toCustomerLink(page: Page): Promise<string> {
  await startTech(page);
  await ticks(page); await samplePhotos(page); await note(page); await handover(page); await synced(page);
  await gate(page).getByRole("button", { name: "Draft completion report" }).click();
  await gate(page).getByRole("link", { name: "Open the report" }).click();
  await actAsSupervisor(page);
  await page.getByRole("button", { name: "Approve revision 1" }).click();
  await expect(page.locator(".rep-side [role=status]")).toHaveText("Revision 1 approved.");
  await page.getByRole("button", { name: "Create customer link" }).click();
  return (await page.getByRole("link", { name: "Open the customer copy" }).getAttribute("href"))!;
}

// A real, decodable JPEG with an Exif block (and a fake GPS string) spliced in after the start marker.
export const GPS_MARK = "GPS-51.5074N-0.1278W";
export async function exifJpeg(page: Page, w = 2400, h = 1800): Promise<Buffer> {
  const b64 = await page.evaluate(async ([cw, ch]) => {
    const c = document.createElement("canvas"); c.width = cw!; c.height = ch!;
    const g = c.getContext("2d")!, img = g.createImageData(cw!, ch!);
    for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : (Math.random() * 256) | 0;   // noise: compresses badly on purpose
    g.putImageData(img, 0, 0);
    const blob = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/jpeg", 0.95));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, [w, h]);
  const jpeg = Buffer.from(b64, "base64");
  const tiff = Buffer.concat([Buffer.from("Exif\0\0II*\0\x08\0\0\0\0\0\0\0\0\0", "latin1"), Buffer.from(GPS_MARK, "latin1")]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (tiff.length + 2) >> 8, (tiff.length + 2) & 0xff]), tiff]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

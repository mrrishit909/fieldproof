// Chromium can stand in a synthetic camera (see the "chromium-camera" project in playwright.config.ts).
// This proves the capture path in the app. It says nothing about a real phone camera, which remains untested.
import { expect, test } from "@playwright/test";
import { capTitle, startTech, synced, ticks } from "./helpers";

const PHONE = { width: 390, height: 844 };
test("camera: take a photo from the live preview; it is stored as a clean JPEG and the stream is released", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await startTech(page);
  await ticks(page);
  await page.getByRole("button", { name: "Take photo" }).click();
  await expect(page.getByLabel("Camera preview")).toBeVisible();
  await page.getByRole("button", { name: "Capture this photo" }).click();
  await expect(capTitle(page)).toHaveText("Photo after: latch edge");
  await synced(page);
  await expect(page.locator(".queue .th img")).toHaveCount(1);
  const stored = await page.request.get("/api/photos/P-02/blob");
  const bytes = await stored.body();
  expect(stored.headers()["content-type"]).toBe("image/jpeg");
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.length).toBeLessThanOrEqual(300_000);
  expect(bytes.includes("Exif")).toBe(false);
  // Open and close without capturing: nothing is queued and the camera is let go.
  await page.getByRole("button", { name: "Take photo" }).click();
  await expect(page.getByLabel("Camera preview")).toBeVisible();
  const track = await page.getByLabel("Camera preview").evaluateHandle((v: HTMLVideoElement) => (v.srcObject as MediaStream).getTracks()[0]);
  await page.getByRole("button", { name: "Close camera" }).click();
  await expect(page.getByLabel("Camera preview")).toHaveCount(0);
  expect(await track.evaluate((t) => (t as MediaStreamTrack).readyState)).toBe("ended");
  await expect(page.locator(".queue li")).toHaveCount(3);
});

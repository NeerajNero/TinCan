/**
 * The snap screen when the browser refuses the camera: the reason, the phone's
 * camera and the gallery, on the same /e2e/snap harness as snap.spec.ts.
 */
import { expect, test } from "@playwright/test";
import sharp from "sharp";

import { colorAt, FAKE_CAMERA, post, strongest, taken } from "./snapHelpers";

test.use({ launchOptions: { args: FAKE_CAMERA.refused } });

test.describe("camera refused", () => {
  test("says why and offers the phone's camera and the gallery, with the same looks", async ({ page }) => {
    await page.goto("/e2e/snap");
    await expect(page.getByText(/isn't allowed to use the camera/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Open camera" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Choose from gallery" })).toBeVisible();
    await expect(page.getByText(/to snap it on time/)).toBeVisible();

    // Stored sideways with EXIF orientation 6 (turn 90° clockwise): red must come out on top, blue below.
    const upright = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#2030d0" } })
      .composite([{ input: { create: { width: 300, height: 400, channels: 3, background: "#d02020" } }, left: 0, top: 0 }])
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    await page.locator("[data-snap-input=gallery]").setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: upright });
    await expect(taken(page)).toBeVisible();
    await page.getByRole("button", { name: "Vivid" }).click();
    const { bytes, onTime } = await post(page);
    expect(onTime).toBe(true);
    const { width, height } = await sharp(bytes).metadata();
    expect([width, height]).toEqual([400, 600]);
    expect(strongest(await colorAt(bytes, 0.5, 0.2))).toBe(0);
    expect(strongest(await colorAt(bytes, 0.5, 0.8))).toBe(2);
  });

  test("a gallery photo takes stickers too, whole and at its own shape", async ({ page }) => {
    await page.goto("/e2e/snap");
    await expect(page.getByRole("button", { name: "Choose from gallery" })).toBeVisible();
    const plain = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#2030d0" } }).jpeg().toBuffer();
    await page.locator("[data-snap-input=gallery]").setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: plain });
    await page.getByRole("button", { name: "Stickers, text and pen" }).click();
    await page.getByRole("button", { name: "Add Twinkle star" }).click();
    const item = (await page.locator("[data-item]").boundingBox())!;
    const stage = (await page.locator("[data-stage]").boundingBox())!;
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const { bytes, onTime } = await post(page);
    expect(onTime).toBe(true);
    const { width, height } = await sharp(bytes).metadata();
    expect([width, height]).toEqual([600, 400]);
    const x = (item.x + item.width / 2 - stage.x) / stage.width;
    const y = (item.y + item.height / 2 - stage.y) / stage.height;
    expect(strongest(await colorAt(bytes, x, y)), "the yellow star").toBe(0);
    expect(strongest(await colorAt(bytes, 0.9, 0.9)), "the photo beside it").toBe(2);
  });

  test("a file that isn't a readable picture gets a message, not a crash", async ({ page }) => {
    await page.goto("/e2e/snap");
    await expect(page.getByRole("button", { name: "Choose from gallery" })).toBeVisible();
    await page.locator("[data-snap-input=gallery]").setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
    await expect(page.getByText(/Couldn't open that photo/)).toBeVisible();
  });
});

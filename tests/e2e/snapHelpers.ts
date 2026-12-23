/** Shared by snap.spec.ts and snap-refused.spec.ts (browser flags are per file, so the two answers can't share one). */
import { expect, type Page } from "@playwright/test";
import sharp from "sharp";

const DEVICE = "--use-fake-device-for-media-stream";
/**
 * Chromium's fake camera, with the permission question answered by a flag:
 * the headless shell Playwright runs has no prompt of its own, and without an
 * answer it rejects every getUserMedia as NotSupportedError, whatever
 * `permissions` grants (Edge and headed Chromium do go by `permissions`).
 */
export const FAKE_CAMERA = {
  allowed: [DEVICE, "--use-fake-ui-for-media-stream"],
  refused: [DEVICE, "--use-fake-ui-for-media-stream=deny"],
};

export const taken = (page: Page) => page.getByRole("img", { name: "Your snap" });

/** Post, then the file that would have been uploaded. */
export async function post(page: Page) {
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.locator("[data-posted]")).toBeVisible();
  const sent = await page.evaluate(async () => {
    const s = window.__snap![0]!;
    return { bytes: Array.from(new Uint8Array(await s.file.arrayBuffer())), name: s.file.name, caption: s.caption, onTime: s.onTime };
  });
  return { ...sent, bytes: Buffer.from(sent.bytes) };
}

/** Average colour around a point given as fractions of the picture. */
export async function colorAt(image: Buffer, fx: number, fy: number): Promise<number[]> {
  const { width, height } = await sharp(image).metadata();
  const r = Math.round(width! * 0.04);
  const box = { left: Math.round(width! * fx) - r, top: Math.round(height! * fy) - r, width: 2 * r, height: 2 * r };
  const { channels } = await sharp(await sharp(image).extract(box).toBuffer()).stats();
  return channels.slice(0, 3).map((c) => c.mean);
}
export const strongest = (rgb: number[]) => rgb.indexOf(Math.max(...rgb));

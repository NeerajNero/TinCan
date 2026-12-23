/**
 * The snap camera in a real browser via the test-only /e2e/snap harness (the
 * real takeover, its upload replaced by `window.__snap`). Chromium's fake
 * camera covers the flow; a painted stand-in stream with a known picture
 * covers what must be exact: the crop, the mirroring and that the saved photo
 * looks like the preview.
 */
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";

import { collectErrors } from "./violations";

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream"] } });

const live = (page: Page) => page.locator("[data-snap-live=true]");
/** Several fake cameras at once are slow to open on a small machine. */
const started = (page: Page) => expect(live(page)).toBeVisible({ timeout: 15_000 });
const shutter = (page: Page) => page.getByRole("button", { name: "Take the snap" });
const taken = (page: Page) => page.getByRole("img", { name: "Your snap" });

/** Post, then the file that would have been uploaded. */
async function post(page: Page) {
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.locator("[data-posted]")).toBeVisible();
  const sent = await page.evaluate(async () => {
    const s = window.__snap![0]!;
    return { bytes: Array.from(new Uint8Array(await s.file.arrayBuffer())), name: s.file.name, caption: s.caption, onTime: s.onTime };
  });
  return { ...sent, bytes: Buffer.from(sent.bytes) };
}

/** Count tracks handed out and still running, whatever camera is behind them. */
const trackCamera = (page: Page) =>
  page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (tracks.some((t) => t.readyState === "live")) throw new Error("a second camera was opened while one was running");
      const s = await real(c);
      tracks.push(...s.getTracks());
      return s;
    };
    Object.assign(window, { __liveTracks: () => tracks.filter((t) => t.readyState === "live").length });
  });
const liveTracks = (page: Page) => page.evaluate(() => (window as unknown as { __liveTracks: () => number }).__liveTracks());

/** Replace the camera with a 1440×1080 picture: red / green on top, blue / yellow below, inside the 3:4 centre; white outside it. */
const paintCamera = (page: Page) =>
  page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas");
      c.width = 1440;
      c.height = 1080;
      const ctx = c.getContext("2d")!;
      const draw = () => {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 1440, 1080);
        [["#c03030", 315, 0], ["#30a040", 720, 0], ["#3050c0", 315, 540], ["#c0b030", 720, 540]].forEach(([color, x, y]) => {
          ctx.fillStyle = color as string;
          ctx.fillRect(x as number, y as number, 405, 540);
        });
      };
      draw();
      setInterval(draw, 50);
      return c.captureStream(20);
    };
  });

/** Average colour around a point given as fractions of the picture. */
async function colorAt(image: Buffer, fx: number, fy: number): Promise<number[]> {
  const { width, height } = await sharp(image).metadata();
  const r = Math.round(width! * 0.04);
  const box = { left: Math.round(width! * fx) - r, top: Math.round(height! * fy) - r, width: 2 * r, height: 2 * r };
  const { channels } = await sharp(await sharp(image).extract(box).toBuffer()).stats();
  return channels.slice(0, 3).map((c) => c.mean);
}
const strongest = (rgb: number[]) => rgb.indexOf(Math.max(...rgb));

test.describe("camera allowed", () => {
  test.use({ permissions: ["camera"] });

  test("starts by itself; look, shutter, retake, another look, caption and post", async ({ page }) => {
    const errors = collectErrors(page);
    await trackCamera(page);
    await page.goto("/e2e/snap");
    await started(page);
    await expect(page.getByText(/to snap it on time/)).toBeVisible();
    await expect(shutter(page)).toBeInViewport({ ratio: 1 });

    const video = page.getByLabel("Live camera");
    await page.getByRole("button", { name: "Sepia" }).click();
    await expect(video).toHaveCSS("filter", /sepia/);
    await shutter(page).click();
    await expect(taken(page)).toBeVisible();
    await expect(taken(page)).toHaveCSS("filter", /sepia/);
    await expect(page.getByText(/to snap it on time/)).toBeVisible();
    expect(await liveTracks(page), "the camera is released once a photo is taken").toBe(0);

    await page.getByRole("button", { name: "Retake" }).click();
    await started(page);
    expect(await liveTracks(page)).toBe(1);
    await shutter(page).click();
    await page.getByRole("button", { name: "Black and white" }).click();
    await page.getByLabel("Caption").fill("hello");
    const sent = await post(page);
    expect(sent).toMatchObject({ caption: "hello", onTime: true });
    const { width, height } = await sharp(sent.bytes).metadata();
    expect(width! / height!).toBeCloseTo(3 / 4, 2);
    const [r, g, b] = await colorAt(sent.bytes, 0.5, 0.5);
    expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!), "saved in black and white").toBeLessThan(3);
    expect(errors).toEqual([]);
  });

  test("swiping the picture changes the look, wrapping round", async ({ page }) => {
    await page.goto("/e2e/snap");
    await started(page);
    const box = (await live(page).boundingBox())!;
    const swipe = async (from: number, to: number) => {
      await page.mouse.move(box.x + box.width * from, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 4 });
      await page.mouse.up();
    };
    await swipe(0.8, 0.3);
    await expect(page.getByRole("button", { name: "Warm" })).toHaveAttribute("aria-pressed", "true");
    await swipe(0.3, 0.8);
    await swipe(0.3, 0.8);
    await expect(page.getByRole("button", { name: "Dreamy" })).toHaveAttribute("aria-pressed", "true");
  });

  test("switching sides and hiding the app never leave a second camera running", async ({ page }) => {
    await trackCamera(page);
    await page.goto("/e2e/snap");
    await started(page);
    await page.getByRole("button", { name: "Switch to the front camera" }).click();
    await expect(page.getByRole("button", { name: "Switch to the back camera" })).toBeVisible();
    await expect.poll(() => liveTracks(page)).toBe(1);
    await started(page);
    const setVisibility = (state: string) =>
      page.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await setVisibility("hidden");
    await expect.poll(() => liveTracks(page)).toBe(0);
    await setVisibility("visible");
    await started(page);
    expect(await liveTracks(page)).toBe(1);
  });

  test("the self-timer counts down, can be cancelled, and the press decides on time", async ({ page }) => {
    await page.clock.install();
    await page.goto("/e2e/snap");
    await started(page);
    await page.getByRole("button", { name: "Self-timer off" }).click();
    await shutter(page).click();
    await expect(page.getByRole("status")).toHaveText("3");
    await page.getByRole("button", { name: "Cancel the photo" }).click();
    await expect(page.getByRole("status")).toHaveCount(0);
    await page.clock.runFor(5000);
    await expect(taken(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Self-timer 3 seconds" }).click(); // → 10 s
    await page.clock.runFor(108_000); // about 1:53 in
    await shutter(page).click();
    for (let i = 0; i < 10; i++) await page.clock.runFor(1000); // past 2:00
    await expect(taken(page)).toBeVisible();
    await expect(page.getByText("Taken in time. Post it when you're ready")).toBeVisible();
    await page.clock.runFor(60_000);
    expect((await post(page)).onTime).toBe(true);
  });
});

test.describe("a known picture", () => {
  test.use({ permissions: ["camera"] });
  test.beforeEach(({ page }) => paintCamera(page));

  test("the saved photo is upright, cropped to the preview, and matches it with a look on", async ({ page }) => {
    await page.goto("/e2e/snap");
    await started(page);
    await page.getByRole("button", { name: "Faded film" }).click();
    const preview = await live(page).screenshot();
    await shutter(page).click();
    await expect(taken(page)).toBeVisible();
    const { bytes } = await post(page);
    const { width, height } = await sharp(bytes).metadata();
    expect([width, height]).toEqual([810, 1080]);
    // Points clear of the buttons on the picture and of the rounded corners.
    for (const [x, y] of [[0.25, 0.3], [0.75, 0.3], [0.25, 0.75], [0.75, 0.75], [0.08, 0.5 - 0.1], [0.92, 0.6]] as const) {
      const [a, b] = await Promise.all([colorAt(preview, x, y), colorAt(bytes, x, y)]);
      a.forEach((v, i) => expect(Math.abs(v - b[i]!), `channel ${i} at ${x},${y}: preview ${a} saved ${b}`).toBeLessThan(6));
    }
  });

  test("the back camera is saved as is, a selfie as mirrored on screen, lit by the white screen", async ({ page }) => {
    await page.goto("/e2e/snap");
    await started(page);
    await page.getByRole("button", { name: "Switch to the front camera" }).click();
    await expect(page.getByRole("button", { name: "Screen light" })).toBeVisible();
    await page.getByRole("button", { name: "Screen light" }).click();
    await shutter(page).click();
    await expect(page.locator("[data-screen-light]")).toContainText(/\d:\d\d/);
    await expect(taken(page)).toBeVisible();
    await expect(page.locator("[data-screen-light]")).toHaveCount(0);
    const { bytes } = await post(page);
    // The source has red top left and green top right; mirrored, green is on the left.
    expect(strongest(await colorAt(bytes, 0.25, 0.25))).toBe(1);
    expect(strongest(await colorAt(bytes, 0.75, 0.25))).toBe(0);
    expect(strongest(await colorAt(bytes, 0.75, 0.75)), "still upright").toBe(2);
  });
});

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

  test("a file that isn't a readable picture gets a message, not a crash", async ({ page }) => {
    await page.goto("/e2e/snap");
    await expect(page.getByRole("button", { name: "Choose from gallery" })).toBeVisible();
    await page.locator("[data-snap-input=gallery]").setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
    await expect(page.getByText(/Couldn't open that photo/)).toBeVisible();
  });
});

test.describe("Camera check", () => {
  test.use({ permissions: ["camera"] });
  test("shows the resolution and permission, and a test photo stays on the page", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/e2e/snap?check=1");
    await expect(page.getByText(/^\d+×\d+$/)).toBeVisible();
    await expect(page.getByText("granted")).toBeVisible();
    await page.getByRole("button", { name: "Test photo" }).click();
    await expect(page.getByRole("img", { name: "Your test photo" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

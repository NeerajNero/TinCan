/**
 * Booth and Both sides in the daily snap, on the /e2e/snap harness (the real
 * takeover, its upload replaced). The painted camera shows a colour the test sets, or, per side,
 * back: blue with a red left half; front: green with a yellow right half.
 */
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";

import { colorAt, FAKE_CAMERA, post, strongest, taken } from "./snapHelpers";
import { collectErrors } from "./violations";

test.use({ launchOptions: { args: FAKE_CAMERA.allowed }, permissions: ["camera"], viewport: { width: 360, height: 640 } });
// A booth set counts down twelve real seconds.
test.describe.configure({ timeout: 60_000 });

type Stub = { __paint: string | null; __front: "ok" | "fails"; __opened: string[]; __live: () => number };
const RED = "#c03030";
const GREEN = "#30a040";
const BLUE = "#3050c0";
const YELLOW = "#c0b030";

test.beforeEach(({ page }) =>
  page.addInitScript(
    ([red, green, blue, yellow]) => {
      const w = window as unknown as Stub;
      const tracks: MediaStreamTrack[] = [];
      Object.assign(w, { __paint: null, __front: "ok", __opened: [], __live: () => tracks.filter((t) => t.readyState === "live").length });
      navigator.mediaDevices.getUserMedia = async (c) => {
        if (w.__live()) throw new Error("a second camera was opened while one was running");
        const side = ((c!.video as MediaTrackConstraints).facingMode as { ideal: string }).ideal;
        w.__opened.push(side);
        if (side === "user" && w.__front === "fails") throw new DOMException("in use", "NotReadableError");
        const canvas = document.createElement("canvas");
        canvas.width = 1440;
        canvas.height = 1080;
        const ctx = canvas.getContext("2d")!;
        const draw = () => {
          ctx.fillStyle = w.__paint ?? (side === "user" ? green! : red!);
          ctx.fillRect(0, 0, 720, 1080);
          ctx.fillStyle = w.__paint ?? (side === "user" ? yellow! : blue!);
          ctx.fillRect(720, 0, 720, 1080);
        };
        draw();
        setInterval(draw, 30);
        const stream = canvas.captureStream(30);
        tracks.push(...stream.getTracks());
        return stream;
      };
    },
    [RED, GREEN, BLUE, YELLOW],
  ),
);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const progress = (page: Page) => page.locator("[data-progress]");
const shutter = (page: Page) => button(page, "Take the snap");
const started = (page: Page) => expect(page.locator("[data-snap-live=true]")).toBeVisible({ timeout: 15_000 });
const live = (page: Page) => page.evaluate(() => (window as unknown as Stub).__live());
const paint = (page: Page, color: string) => page.evaluate((c) => void ((window as unknown as Stub).__paint = c), color);
async function open(page: Page, mode: "Booth" | "Both sides") {
  await page.goto("/e2e/snap");
  await started(page);
  await button(page, mode).click();
}
async function boothSet(page: Page) {
  await paint(page, RED);
  await shutter(page).click();
  for (const [i, color] of [GREEN, BLUE, YELLOW].entries()) {
    await expect(progress(page)).toHaveText(`Photo ${i + 2} of 4`, { timeout: 15_000 });
    await paint(page, color);
  }
  await expect(taken(page)).toBeVisible({ timeout: 15_000 });
}
const setVisibility = (page: Page, state: string) =>
  page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
async function expectColor(image: Buffer, x: number, y: number, hex: string) {
  const got = await colorAt(image, x, y);
  got.forEach((v, i) => expect(Math.abs(v - rgb(hex)[i]!), `at ${x},${y}: ${got} for ${hex}`).toBeLessThan(12));
}
/** One exact spot, for the thin frame and border. */
async function pixel(image: Buffer, x: number, y: number) {
  const { data } = await sharp(image).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return [...data];
}

test("Photo stays the default beside the other modes, and the gallery is only there", async ({ page }) => {
  await page.goto("/e2e/snap");
  await started(page);
  await expect(button(page, "Photo")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Choose from gallery")).toBeVisible();
  await expect(shutter(page)).toBeInViewport({ ratio: 1 });
  await button(page, "Booth").click();
  await expect(page.locator("[aria-label='Choose from gallery']")).toBeHidden();
  await button(page, "Photo").click();
  await shutter(page).click();
  const { bytes } = await post(page);
  const { width, height } = await sharp(bytes).metadata();
  expect([width, height]).toEqual([810, 1080]);
});

test("booth: four photos in order, controls locked, then a frame colour, a look and a sticker", async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, "Booth");
  await paint(page, RED);
  await shutter(page).click();
  await expect(progress(page)).toHaveText("Photo 1 of 4");
  await expect(page.locator("[aria-live=polite]").filter({ hasText: "Photo 1 of 4, 3" })).toHaveCount(1);
  for (const name of ["Both sides", "Self-timer off", "Switch to the front camera"]) await expect(button(page, name)).toBeDisabled();
  await expect(button(page, "Cancel")).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/to snap it on time/), "the deadline stays in view").toBeInViewport();
  for (const [i, color] of [GREEN, BLUE, YELLOW].entries()) {
    await expect(progress(page)).toHaveText(`Photo ${i + 2} of 4`, { timeout: 15_000 });
    await paint(page, color);
  }
  await expect(taken(page)).toBeVisible({ timeout: 15_000 });
  expect(await live(page), "the camera is released").toBe(0);

  await button(page, "Pink").click();
  await button(page, "Black and white").click();
  await button(page, "Stickers, text and pen").click();
  await button(page, "Add Twinkle star").click();
  const [item, stage] = [(await page.locator("[data-item]").boundingBox())!, (await page.locator("[data-stage]").boundingBox())!];
  await button(page, "Done").click();
  const sent = await post(page);
  expect(sent.onTime).toBe(true);
  const { width, height } = await sharp(sent.bytes).metadata();
  expect([width, height]).toEqual([1080, 1440]);
  for (const [x, y] of [[0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]] as const) {
    const c = await colorAt(sent.bytes, x, y);
    expect(Math.max(...c) - Math.min(...c), "each photo in black and white").toBeLessThan(4);
  }
  for (const [x, y] of [[12, 700], [540, 300], [300, 720], [1068, 700], [540, 12], [540, 1428]] as const) {
    const c = await pixel(sent.bytes, x, y);
    c.forEach((v, i) => expect(Math.abs(v - rgb("#ff6f96")[i]!), `the frame keeps its pink at ${x},${y}: ${c}`).toBeLessThan(12));
  }
  const star = await colorAt(sent.bytes, (item.x + item.width / 2 - stage.x) / stage.width, (item.y + item.height / 2 - stage.y) / stage.height);
  expect(star[0]! - star[2]!, "the sticker keeps its colours").toBeGreaterThan(60);
  expect(errors).toEqual([]);
});

test("booth: each photo in its own cell, and the saved picture is the preview", async ({ page }) => {
  await open(page, "Booth");
  await boothSet(page);
  await button(page, "Vivid").click();
  const preview = await taken(page).screenshot();
  const { bytes } = await post(page);
  for (const [x, y, strong] of [[0.25, 0.25, 0], [0.75, 0.25, 1], [0.25, 0.75, 2]] as const) expect(strongest(await colorAt(bytes, x, y))).toBe(strong);
  const yellow = await colorAt(bytes, 0.75, 0.75);
  expect(Math.min(yellow[0]!, yellow[1]!) - yellow[2]!).toBeGreaterThan(80);
  for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
    const [a, b] = await Promise.all([colorAt(preview, x, y), colorAt(bytes, x, y)]);
    a.forEach((v, i) => expect(Math.abs(v - b[i]!), `preview ${a} saved ${b}`).toBeLessThan(6));
  }
});

test("booth: Cancel stops at once and keeps nothing; hiding the app says so", async ({ page }) => {
  await open(page, "Booth");
  await shutter(page).click();
  await expect(progress(page)).toHaveText("Photo 2 of 4");
  await button(page, "Cancel").click();
  await expect(shutter(page)).toBeEnabled();
  await expect(progress(page)).toHaveCount(0);
  await expect(taken(page)).toHaveCount(0);
  expect(await live(page), "the camera is still on for another go").toBe(1);

  await shutter(page).click();
  await expect(progress(page)).toHaveText("Photo 2 of 4");
  await setVisibility(page, "hidden");
  await expect.poll(() => live(page)).toBe(0);
  await setVisibility(page, "visible");
  await expect(page.getByText(/interrupted, so nothing was kept/)).toBeVisible();
  await started(page);
  await expect(progress(page)).toHaveCount(0);
  await shutter(page).click();
  await expect(page.getByText(/interrupted, so nothing was kept/)).toHaveCount(0);
});

test("both sides: back, then a mirrored selfie in the corner, one camera at a time", async ({ page }) => {
  await open(page, "Both sides");
  await shutter(page).click();
  await expect(progress(page)).toHaveText("Now your selfie");
  await expect(button(page, "Skip the selfie")).toBeInViewport({ ratio: 1 });
  await expect(taken(page)).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as Stub).__opened)).toEqual(["environment", "user"]);

  const move = button(page, "Move the selfie to the next corner");
  const first = (await move.boundingBox())!;
  expect(Math.min(first.width, first.height)).toBeGreaterThanOrEqual(44);
  await move.click();
  await expect.poll(async () => (await move.boundingBox())!.x).toBeGreaterThan(first.x + 50);
  const preview = await taken(page).screenshot();
  const { bytes } = await post(page);
  const { width, height } = await sharp(bytes).metadata();
  expect([width, height]).toEqual([810, 1080]);
  await expectColor(bytes, 0.25, 0.6, RED);
  await expectColor(bytes, 0.75, 0.6, BLUE);
  // Top right; the front camera's yellow right half is on the left, as in a mirror.
  await expectColor(bytes, 0.72, 0.2, YELLOW);
  await expectColor(bytes, 0.88, 0.2, GREEN);
  await expectColor(bytes, 0.1, 0.1, RED);
  const border = await pixel(bytes, Math.round(810 * 0.965 - 8), 200);
  expect(Math.min(...border), `white border: ${border}`).toBeGreaterThan(225);
  for (const [x, y] of [[0.72, 0.2], [0.88, 0.2], [0.25, 0.6]] as const) {
    const [a, b] = await Promise.all([colorAt(preview, x, y), colorAt(bytes, x, y)]);
    a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(6));
  }
});

test("both sides: a front camera that won't start leaves the back photo, says why, and Retake works", async ({ page }) => {
  await open(page, "Both sides");
  await page.evaluate(() => void ((window as unknown as Stub).__front = "fails"));
  await shutter(page).click();
  await expect(taken(page)).toBeVisible();
  await expect(page.getByText(/front camera didn't start, so this is just the back photo/)).toBeVisible();
  await expect(button(page, "Move the selfie to the next corner")).toHaveCount(0);
  await page.evaluate(() => void ((window as unknown as Stub).__front = "ok"));
  await button(page, "Retake").click();
  await started(page);
  await expect(page.getByText(/just the back photo/)).toHaveCount(0);
  await expect(button(page, "Both sides")).toHaveAttribute("aria-pressed", "true");
  await shutter(page).click();
  await expect(button(page, "Move the selfie to the next corner")).toBeVisible({ timeout: 15_000 });
  await post(page);
});

test("both sides: skipping the selfie, or leaving the app before it, keeps the back photo", async ({ page }) => {
  await open(page, "Both sides");
  await shutter(page).click();
  await button(page, "Skip the selfie").click();
  await expect(taken(page)).toBeVisible();
  await button(page, "Retake").click();
  await started(page);
  await shutter(page).click();
  await expect(progress(page)).toHaveText("Now your selfie");
  await setVisibility(page, "hidden");
  await expect.poll(() => live(page)).toBe(0);
  await setVisibility(page, "visible");
  await expect(page.getByText(/selfie was interrupted/)).toBeVisible();
  await expectColor((await post(page)).bytes, 0.25, 0.2, RED);
});

test("the first press decides on time, however long the set takes; Retake asks once there are edits", async ({ page }) => {
  await page.clock.install();
  await open(page, "Booth");
  await page.clock.fastForward(110_000);
  await shutter(page).click();
  for (let i = 0; i < 16; i++) await page.clock.runFor(1000);
  await expect(taken(page)).toBeVisible();
  await expect(page.getByText("Taken in time. Post it when you're ready")).toBeVisible();
  await button(page, "Stickers, text and pen").click();
  await button(page, "Add Twinkle star").click();
  await button(page, "Done").click();
  await button(page, "Retake").click();
  await expect(page.getByText("Drop what you added?")).toBeVisible();
  await button(page, "Keep it").click();
  expect((await post(page)).onTime).toBe(true);
});

test("a set can be left at any point: back, or Not now, with the camera off and nothing posted", async ({ page }) => {
  await open(page, "Booth");
  await button(page, "Switch to the front camera").click();
  await button(page, "Screen light").click();
  await shutter(page).click();
  await expect(page.locator("[data-screen-light]"), "the deadline shows on the white screen too").toContainText(/\d:\d\d/);
  await expect(progress(page)).toHaveText("Photo 2 of 4");
  await page.keyboard.press("Escape"); // a close request, as Android's back is
  await expect(shutter(page)).toBeEnabled();
  await expect(progress(page)).toHaveCount(0);
  await expect(taken(page)).toHaveCount(0);

  await shutter(page).click();
  await expect(progress(page)).toHaveText("Photo 1 of 4");
  await button(page, "Not now").click();
  await expect(page.locator("[data-dismissed]")).toBeVisible();
  expect(await live(page)).toBe(0);
  await page.waitForTimeout(4000); // past the next photo
  await expect(page.locator("[data-dismissed]")).toBeVisible();
  expect(await page.evaluate(() => window.__snap?.length ?? 0)).toBe(0);
});

test("both sides: Not now asks once the back photo is in, and keeping it still finishes the set", async ({ page }) => {
  await open(page, "Both sides");
  await shutter(page).click();
  await expect(progress(page)).toHaveText("Now your selfie");
  await button(page, "Not now").click();
  await expect(page.getByText("Leave without posting your photo?")).toBeVisible();
  await button(page, "Keep it").click();
  await expect(button(page, "Move the selfie to the next corner")).toBeVisible({ timeout: 15_000 });
  await button(page, "Not now").click();
  await button(page, "Leave").click();
  await expect(page.locator("[data-dismissed]")).toBeVisible();
  expect(await live(page)).toBe(0);
  expect(await page.evaluate(() => window.__snap?.length ?? 0)).toBe(0);
});

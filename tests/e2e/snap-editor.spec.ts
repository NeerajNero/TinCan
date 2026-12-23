/**
 * The photo editor (stickers, text, pen) in the daily snap, on the /e2e/snap
 * harness (the real takeover, its upload replaced). The camera is the painted
 * picture from snapHelpers, so the posted photo's pixels can be checked. Every
 * test runs without Arial, as Android and Linux do: next/font's fallback face
 * is local("Arial"), and a missing face makes document.fonts.load reject.
 */
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";

import { colorAt, FAKE_CAMERA, paintCamera, post, strongest, taken } from "./snapHelpers";
import { collectErrors } from "./violations";

test.use({ launchOptions: { args: FAKE_CAMERA.allowed }, permissions: ["camera"], viewport: { width: 360, height: 640 } });
let arialRemoved = 0;
test.beforeEach(async ({ page }) => {
  await paintCamera(page);
  arialRemoved = 0;
  await page.route(/\.css/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/local\(["']?Arial["']?\)/g, () => (arialRemoved++, 'local("No Such Font")'));
    await route.fulfill({ response, body });
  });
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const stage = (page: Page) => page.locator("[data-stage]");
const star = (page: Page) => page.getByRole("button", { name: "Twinkle star on the photo" });

async function takeSnap(page: Page) {
  await page.getByRole("button", { name: "Take the snap" }).click({ timeout: 15_000 });
  await expect(taken(page)).toBeVisible();
}
async function openEditor(page: Page) {
  await button(page, "Stickers, text and pen").click();
  await expect(button(page, "Add Twinkle star")).toBeEnabled();
}
async function start(page: Page) {
  await page.goto("/e2e/snap");
  await takeSnap(page);
  await openEditor(page);
}
/** The photo under the editor, with this many edits on it. */
const withEdits = (page: Page, n: number) => expect(page.locator(`[data-edits='${n}']`)).toBeVisible();

/** Where a control's middle is, as fractions of the photo. */
async function middle(page: Page, name: "item" | "handle") {
  const [s, b] = await Promise.all([stage(page).boundingBox(), page.locator(`[data-${name}]`).last().boundingBox()]);
  return { x: (b!.x + b!.width / 2 - s!.x) / s!.width, y: (b!.y + b!.height / 2 - s!.y) / s!.height };
}
/** Drag across the photo; points are fractions of it. */
async function drag(page: Page, ...points: [number, number][]) {
  const box = (await stage(page).boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(points[0]!));
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...at(p), { steps: 8 });
  await page.mouse.up();
}
const near = (a: number[], b: number[], by = 14) => a.every((v, i) => Math.abs(v - b[i]!) < by);

test("a sticker is added, moved, resized with the handle, deleted; undo and clear come back", async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  await button(page, "Add Twinkle star").click();
  await expect(star(page)).toHaveAttribute("aria-pressed", "true");

  const from = await middle(page, "item");
  await drag(page, [from.x, from.y], [0.5, 0.5]);
  await expect.poll(async () => (await middle(page, "item")).x).toBeCloseTo(0.5, 1);
  const moved = await middle(page, "item");
  expect(moved.y).toBeCloseTo(0.5, 1);

  const size = async () => (await star(page).evaluate((el) => (el as HTMLElement).offsetWidth));
  const before = await size();
  const grip = await middle(page, "handle");
  await drag(page, [grip.x, grip.y], [grip.x + 0.15, grip.y + 0.12]);
  await expect.poll(size).toBeGreaterThan(before * 1.5);
  await button(page, "Undo").click();
  await expect.poll(size).toBe(before);

  await button(page, "Delete the sticker").click();
  await expect(star(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(star(page)).toHaveCount(1);
  await button(page, "Clear all").click();
  await expect(star(page)).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText(/Undo brings it all back/);
  await button(page, "Undo").click();
  await expect(star(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("two fingers resize and turn a sticker", async ({ page }) => {
  await start(page);
  await button(page, "Add Twinkle star").click();
  const box = (await star(page).boundingBox())!;
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: [number, number][]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x: c.x + x, y: c.y + y, id })) });
  const width = await star(page).evaluate((el) => (el as HTMLElement).offsetWidth);
  await touch("touchStart", [-20, 0]);
  await touch("touchStart", [-20, 0], [20, 0]);
  for (const k of [0.3, 0.6, 1]) await touch("touchMove", [-20, -40 * k], [20, 40 * k]);
  await touch("touchEnd");
  const after = await star(page).evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, transform: (el as HTMLElement).style.transform }));
  expect(after.width).toBeGreaterThan(width * 1.8);
  expect(Number(/rotate\(([\d.-]+)rad/.exec(after.transform)![1])).toBeCloseTo(Math.atan2(80, 40), 1);
  await button(page, "Undo").click();
  await expect.poll(() => star(page).evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(width);
});

test("text is typed, coloured, changed by tapping it, and undone as one step", async ({ page }) => {
  await start(page);
  await button(page, "Text").click();
  const field = page.getByLabel("Words on the photo");
  await field.pressSequentially("hello");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Text: hello" })).toBeVisible();
  await button(page, "Yellow").click();
  await button(page, "Coloured background").click();
  await expect(button(page, "Coloured background")).toHaveAttribute("aria-pressed", "true");

  await button(page, "Pen").click();
  await button(page, "Stickers").click();
  const label = page.getByRole("button", { name: "Text: hello" });
  await label.tap();
  await expect(button(page, "Yellow")).toHaveAttribute("aria-pressed", "true");
  await expect(field).not.toBeFocused();
  await label.tap();
  await expect(field).toBeFocused();
  await field.pressSequentially(" you");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Text: hello you" })).toBeVisible();
  await button(page, "Undo").click();
  await expect(label).toBeVisible();
  for (let i = 0; i < 3; i++) await button(page, "Undo").click();
  await expect(page.locator("[data-item]")).toHaveCount(0);
  await expect(button(page, "Undo")).toBeDisabled();
});

/** A yellow star in the red quarter, a thick white line across the blue / yellow half, a blue label in the green quarter. */
async function decorate(page: Page) {
  await button(page, "Add Twinkle star").click();
  let p = await middle(page, "item");
  await drag(page, [p.x, p.y], [0.25, 0.25]);
  await button(page, "Pen").click();
  await button(page, "White").click();
  await button(page, "Thick").click();
  await drag(page, [0.1, 0.75], [0.5, 0.75], [0.9, 0.75]);
  await button(page, "Text").click();
  await page.getByLabel("Words on the photo").fill("MMMM");
  await page.getByLabel("Words on the photo").press("Enter");
  await button(page, "Blue").click();
  await button(page, "Coloured background").click();
  p = await middle(page, "item");
  await drag(page, [p.x, p.y], [0.72, 0.25]);
  const drawn = await stage(page).screenshot();
  await button(page, "Done").click();
  await withEdits(page, 3);
  return drawn;
}

test("the posted photo has the edits where they were put, as the editor showed them", async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  expect(arialRemoved, "the test really runs without Arial").toBeGreaterThan(0);
  const drawn = await decorate(page);
  await page.getByLabel("Caption").fill("us");
  const { bytes, caption, onTime, name } = await post(page);
  expect({ caption, onTime, name }).toEqual({ caption: "us", onTime: true, name: "snap.jpg" });
  const { width, height, format } = await sharp(bytes).metadata();
  expect([width, height, format]).toEqual([810, 1080, "jpeg"]);
  const starAt = await colorAt(bytes, 0.25, 0.2);
  expect(starAt[0]! > 200 && starAt[1]! > 150 && starAt[2]! < 170, `a yellow star on the red quarter: ${starAt}`).toBe(true);
  // The sample box is taller than the line, so white only shifts the average.
  for (const x of [0.3, 0.7]) expect(Math.min(...(await colorAt(bytes, x, 0.75)))).toBeGreaterThan(110);
  expect(strongest(await colorAt(bytes, 0.72, 0.25)), "a blue label on the green quarter").toBe(2);
  for (const [x, y] of [[0.25, 0.2], [0.3, 0.75], [0.7, 0.75], [0.1, 0.9]] as const) {
    const [a, b] = [await colorAt(drawn, x, y), await colorAt(bytes, x, y)];
    expect(near(a, b), `editor ${a} and photo ${b} agree at ${x},${y}`).toBe(true);
  }
  expect(errors).toEqual([]);
});

test("another look changes the photo, not the edits; going back in finds them all", async ({ page }) => {
  await start(page);
  const drawn = await decorate(page);
  await button(page, "Black and white").click();
  await openEditor(page);
  await expect(page.locator("[data-item]")).toHaveCount(2);
  await button(page, "Cancel").click();
  await withEdits(page, 3);
  const { bytes } = await post(page);
  const spread = (c: number[]) => Math.max(...c) - Math.min(...c);
  expect(spread(await colorAt(bytes, 0.1, 0.9))).toBeLessThan(6);
  expect(near(await colorAt(bytes, 0.25, 0.25), await colorAt(drawn, 0.25, 0.25)), "the star is not recoloured").toBe(true);
});

test("a photo that can't be saved is not posted, and keeps its edits for another try", async ({ page }) => {
  await start(page);
  await button(page, "Add Twinkle star").click();
  await button(page, "Done").click();
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      HTMLCanvasElement.prototype.toBlob = real;
      cb(null);
    };
  });
  await button(page, "Post").click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't save the picture" })).toBeVisible();
  expect(await page.evaluate(() => window.__snap?.length ?? 0)).toBe(0);
  await withEdits(page, 1);
  expect((await post(page)).bytes.length).toBeGreaterThan(1000);
});

test("Retake asks before dropping edits, and starts clean", async ({ page }) => {
  await start(page);
  await button(page, "Add Twinkle star").click();
  await button(page, "Done").click();
  await button(page, "Retake").click();
  await expect(page.getByText("Drop what you added?")).toBeVisible();
  await button(page, "Keep it").click();
  await withEdits(page, 1);
  await button(page, "Retake").click();
  await button(page, "Retake").click();
  await takeSnap(page);
  await withEdits(page, 0);
  await button(page, "Retake").click(); // nothing on it: no question
  await expect(page.getByRole("button", { name: "Take the snap" })).toBeVisible();
});

test("a slow edit never makes a snap late, and the clock says so", async ({ page }) => {
  await page.clock.install();
  await start(page);
  const editor = page.getByRole("dialog", { name: "Decorate the photo" });
  await expect(editor.getByText(/^\d:\d\d/)).toBeVisible();
  await expect(editor.getByText("Taken in time")).toBeVisible();
  await button(page, "Add Twinkle star").click();
  await page.clock.runFor(180_000);
  await expect(editor.getByText(/^\d:\d\d/)).toHaveCount(0);
  await expect(editor.getByText("Taken in time")).toBeVisible();
  await button(page, "Done").click();
  await expect(page.getByText("Taken in time. Post it when you're ready")).toBeVisible();
  expect((await post(page)).onTime).toBe(true);
});

test("back asks before anything is lost, and never leaves the page", async ({ page }) => {
  // Android's back button and gesture reach the page as a close request; so does Escape on a computer.
  expect(await page.evaluate(() => "CloseWatcher" in window)).toBe(true);
  await start(page);
  const back = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()).then(() => page.keyboard.press("Escape"));
  await button(page, "Add Twinkle star").click();
  await back();
  await expect(page.getByText("Drop these changes?")).toBeVisible();
  await back();
  await expect(page.getByText("Drop these changes?")).toHaveCount(0);
  await button(page, "Done").click();
  await back();
  await expect(page.getByText("Drop what you added?")).toBeVisible();
  await back();
  await withEdits(page, 1);
  await expect(page.getByText("Drop what you added?")).toHaveCount(0);
});

test("leaving with changes asks first; keys can do it all; drags never scroll the page", async ({ page }) => {
  await start(page);
  await button(page, "Add Twinkle star").press("Enter");
  await star(page).focus();
  const was = await middle(page, "item");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await middle(page, "item")).x).toBeCloseTo(was.x + 0.04, 2);
  const width = await star(page).evaluate((el) => (el as HTMLElement).offsetWidth);
  await page.locator("[data-handle]").press("ArrowUp");
  expect(await star(page).evaluate((el) => (el as HTMLElement).offsetWidth)).toBeGreaterThan(width);

  // The takeover underneath may already be scrolled a little, from the taps above.
  const scrolls = () => page.evaluate(() => [window.scrollY, ...Array.from(document.querySelectorAll("[role=dialog] *"), (e) => e.scrollTop)].filter((y) => y !== 0));
  const still = await scrolls();
  await drag(page, [0.5, 0.9], [0.5, 0.1]);
  await drag(page, [0.9, 0.9], [0.1, 0.9]);
  expect(await scrolls()).toEqual(still);

  await button(page, "Cancel").click();
  await button(page, "Keep editing").click();
  await button(page, "Cancel").click();
  await button(page, "Drop").click();
  await withEdits(page, 0);
  await expect(button(page, "Original"), "a drag in the editor is not a look swipe").toHaveAttribute("aria-pressed", "true");
});

test("stops at twenty and says so", async ({ page }) => {
  await start(page);
  for (let i = 0; i < 21; i++) await button(page, "Add Twinkle star").click();
  await expect(star(page)).toHaveCount(20);
  await expect(page.getByRole("status")).toHaveText(/as many as one photo can hold/);
});

test("everything fits a small phone, with the keyboard open too", async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 320, height: 640 });
  const fits = async (width: number, ...names: string[]) => {
    for (const name of ["Cancel", "Undo", "Done", ...names]) await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await stage(page).boundingBox())!.width).toBeGreaterThan(width);
    const box = (await stage(page).boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(3 / 4, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  };
  for (const tool of ["Pen", "Stickers", "Text"]) {
    await button(page, tool).click();
    await fits(230, tool);
  }
  // The keyboard takes the lower part of the screen while the words field has the focus.
  const field = page.getByLabel("Words on the photo");
  await field.focus();
  await page.setViewportSize({ width: 320, height: 360 });
  await field.pressSequentially("hi");
  await expect(field).toBeInViewport({ ratio: 1 });
  await fits(120, "Pink");
  await button(page, "Pink").click();
  await expect(field, "picking a colour keeps the keyboard").toBeFocused();
  await expect(button(page, "Pink")).toHaveAttribute("aria-pressed", "true");
});

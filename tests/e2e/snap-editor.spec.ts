/**
 * The photo editor (stickers, text, pen), reached the way it is in the app
 * today: More → Camera check → a test photo. The camera is the painted picture
 * from snapHelpers, so the finished photo's pixels can be checked. The daily
 * snap must not offer the editor yet.
 */
import { expect, test, type Page } from "@playwright/test";

import { colorAt, FAKE_CAMERA, paintCamera, strongest, taken } from "./snapHelpers";
import { collectErrors } from "./violations";

test.use({ launchOptions: { args: FAKE_CAMERA.allowed }, permissions: ["camera"], viewport: { width: 360, height: 640 } });
test.beforeEach(({ page }) => paintCamera(page));

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const stage = (page: Page) => page.locator("[data-stage]");
const star = (page: Page) => page.getByRole("button", { name: "Twinkle star on the photo" });

async function testPhoto(page: Page) {
  await page.goto("/e2e/snap?check=1");
  await expect(button(page, "Test photo")).toBeEnabled({ timeout: 15_000 });
  await button(page, "Test photo").click();
  await expect(page.getByRole("img", { name: "Your test photo" })).toBeVisible();
}
async function openEditor(page: Page) {
  await button(page, "Stickers, text and pen").click();
  await expect(button(page, "Add Twinkle star")).toBeEnabled();
}
async function start(page: Page) {
  await testPhoto(page);
  await openEditor(page);
}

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
/** The finished photo's pixels, as a PNG. */
async function finished(page: Page): Promise<Buffer> {
  await button(page, "See the finished photo").click();
  const img = page.getByRole("img", { name: "Your finished photo" });
  await expect(img).toBeVisible();
  const url = await img.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const c = document.createElement("canvas");
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    c.getContext("2d")!.drawImage(el, 0, 0);
    return c.toDataURL();
  });
  return Buffer.from(url.split(",")[1]!, "base64");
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

test("the finished photo has the edits where they were put, whatever the look", async ({ page }) => {
  const errors = collectErrors(page);
  await start(page);
  // A yellow star in the red quarter, a thick white line across the blue / yellow half, a blue label in the green quarter.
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
  await expect(page.locator("[data-edits='3']")).toBeVisible();

  const plain = await finished(page);
  const starAt = await colorAt(plain, 0.25, 0.2);
  expect(starAt[0]! > 200 && starAt[1]! > 150 && starAt[2]! < 170, `a yellow star on the red quarter: ${starAt}`).toBe(true);
  const starMiddle = await colorAt(plain, 0.25, 0.25);
  const line = [await colorAt(plain, 0.3, 0.75), await colorAt(plain, 0.7, 0.75)];
  // The sample box is taller than the line, so white only shifts the average.
  for (const c of line) expect(Math.min(...c)).toBeGreaterThan(110);
  expect(strongest(await colorAt(plain, 0.72, 0.25)), "a blue label on the green quarter").toBe(2);
  expect(near(await colorAt(plain, 0.1, 0.9), await colorAt(drawn, 0.1, 0.9)), "untouched photo").toBe(true);
  for (const [x, y] of [[0.25, 0.2], [0.3, 0.75], [0.7, 0.75]] as const) {
    const [a, b] = [await colorAt(drawn, x, y), await colorAt(plain, x, y)];
    expect(near(a, b), `editor ${a} and photo ${b} agree at ${x},${y}`).toBe(true);
  }

  // Another look: the photo turns grey, the edits stay and keep their colours.
  await button(page, "Keep editing").click();
  await button(page, "Black and white").click();
  await expect(page.locator("[data-edits='3']")).toBeVisible();
  const grey = await finished(page);
  const spread = (c: number[]) => Math.max(...c) - Math.min(...c);
  expect(spread(await colorAt(grey, 0.1, 0.9))).toBeLessThan(6);
  expect(near(await colorAt(grey, 0.25, 0.25), starMiddle, 6), "the star is not recoloured").toBe(true);

  // Editing again starts from what is there.
  await button(page, "Keep editing").click();
  await openEditor(page);
  await expect(page.locator("[data-item]")).toHaveCount(2);
  await button(page, "Cancel").click();
  await expect(page.locator("[data-edits='3']")).toBeVisible();
  expect(errors).toEqual([]);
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

  await drag(page, [0.5, 0.9], [0.5, 0.1]);
  expect(await page.evaluate(() => [window.scrollY, document.querySelector("main")!.scrollTop])).toEqual([0, 0]);

  await button(page, "Cancel").click();
  await button(page, "Keep editing").click();
  await button(page, "Cancel").click();
  await button(page, "Drop").click();
  await expect(page.locator("[data-edits='0']")).toBeVisible();
});

test("opens on a device without Arial, as Android phones are", async ({ page }) => {
  // next/font's fallback face is local("Arial"); a face that is missing makes document.fonts.load reject.
  let replaced = 0;
  await page.route(/\.css/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/local\(["']?Arial["']?\)/g, () => (replaced++, 'local("No Such Font")'));
    await route.fulfill({ response, body });
  });
  await start(page);
  expect(replaced).toBeGreaterThan(0);
  await button(page, "Add Twinkle star").click();
  await expect(star(page)).toBeVisible();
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

test("the daily snap has no editor", async ({ page }) => {
  await page.goto("/e2e/snap");
  await page.getByRole("button", { name: "Take the snap" }).click({ timeout: 15_000 });
  await expect(taken(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /sticker|text|pen/i })).toHaveCount(0);
  await expect(page.locator("[data-stage], [data-edits]")).toHaveCount(0);
});

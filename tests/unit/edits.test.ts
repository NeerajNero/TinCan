import { describe, expect, it } from "vitest";

import { STICKER_BY_ID } from "@/content/stickers";
import {
  add,
  adjust,
  change,
  EDIT_COLORS,
  extend,
  freeSpot,
  handleSpot,
  hasRoom,
  inkOn,
  ITEMS_MAX,
  layoutText,
  moveBy,
  nextId,
  pinch,
  raise,
  remove,
  replace,
  settle,
  startHistory,
  strokeCurves,
  STROKES_MAX,
  undo,
  type Edits,
  type StickerItem,
  type Stroke,
  type TextItem,
} from "@/lib/media/edits";
import { paintEdits, type Art } from "@/lib/media/paintEdits";

const H = 4 / 3;
const sticker = (id: number, over: Partial<StickerItem> = {}): StickerItem => ({ id, kind: "sticker", sticker: "star", x: 0.5, y: 0.6, size: 0.3, turn: 0, ...over });
const words = (id: number, text: string, over: Partial<TextItem> = {}): TextItem => ({ id, kind: "text", text, color: "#ffffff", label: false, x: 0.5, y: 0.6, size: 0.1, turn: 0, ...over });
const stroke = (id: number, points: Stroke["points"] = [{ x: 0, y: 0 }]): Stroke => ({ id, kind: "stroke", color: "#ff6f96", width: 0.02, points });
const at = (x: number, y: number) => ({ x, y });

describe("the list of edits", () => {
  it("adds on top with a fresh id, replaces in place, raises, removes", () => {
    let edits: Edits = [];
    for (let i = 0; i < 3; i++) edits = add(edits, sticker(nextId(edits)));
    expect(edits.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(replace(edits, sticker(2, { x: 0.1 })).map((e) => e.id)).toEqual([1, 2, 3]);
    expect(raise(edits, sticker(1)).map((e) => e.id)).toEqual([2, 3, 1]);
    expect(remove(edits, 2).map((e) => e.id)).toEqual([1, 3]);
    expect(nextId(remove(edits, 1))).toBe(4);
  });
  it("stops at the limit, stickers and texts together, strokes apart", () => {
    let edits: Edits = Array.from({ length: ITEMS_MAX }, (_, i) => (i % 2 ? words(i + 1, "hi") : sticker(i + 1)));
    expect(hasRoom(edits, "sticker")).toBe(false);
    expect(add(edits, words(99, "no"))).toBe(edits);
    for (let i = 0; i < STROKES_MAX + 3; i++) edits = add(edits, stroke(100 + i));
    expect(edits).toHaveLength(ITEMS_MAX + STROKES_MAX);
  });
  it("new items land on the photo, not on top of each other", () => {
    let edits: Edits = [];
    for (let i = 0; i < 5; i++) edits = add(edits, sticker(i + 1, freeSpot(edits, H)));
    const spots = edits.map((e) => (e.kind === "stroke" ? "" : `${e.x},${e.y}`));
    expect(new Set(spots).size).toBe(5);
  });
});

describe("moving, resizing, turning", () => {
  it("keeps the middle on the photo", () => {
    expect(moveBy(sticker(1), 0.1, -0.2, H)).toMatchObject({ x: 0.6, y: expect.closeTo(0.4) as number });
    expect(moveBy(sticker(1), 9, 9, H)).toMatchObject({ x: 1, y: H });
    expect(moveBy(sticker(1), -9, -9, H)).toMatchObject({ x: 0, y: 0 });
  });
  it("a pinch scales, turns and carries the item with the fingers", () => {
    const wide = pinch(sticker(1), [at(0.4, 0.6), at(0.6, 0.6)], [at(0.3, 0.6), at(0.7, 0.6)], H);
    expect(wide).toMatchObject({ x: expect.closeTo(0.5) as number, y: expect.closeTo(0.6) as number, size: expect.closeTo(0.6) as number, turn: 0 });
    const quarter = pinch(sticker(1), [at(0.4, 0.6), at(0.6, 0.6)], [at(0.5, 0.5), at(0.5, 0.7)], H);
    expect(quarter.turn).toBeCloseTo(Math.PI / 2);
    // An item beside the fingers swings round them.
    const swung = pinch(sticker(1, { x: 0.7 }), [at(0.4, 0.6), at(0.6, 0.6)], [at(0.5, 0.5), at(0.5, 0.7)], H);
    expect([swung.x, swung.y]).toEqual([expect.closeTo(0.5), expect.closeTo(0.8)]);
    const carried = pinch(sticker(1), [at(0.4, 0.6), at(0.6, 0.6)], [at(0.5, 0.7), at(0.7, 0.7)], H);
    expect([carried.x, carried.y]).toEqual([expect.closeTo(0.6), expect.closeTo(0.7)]);
  });
  it("the handle turns round the item's own middle, within the size limits", () => {
    const s = sticker(1);
    const bigger = pinch(s, [s, at(0.6, 0.7)], [s, at(0.7, 0.8)], H);
    expect(bigger).toMatchObject({ x: expect.closeTo(0.5) as number, y: expect.closeTo(0.6) as number, size: expect.closeTo(0.6) as number });
    expect(pinch(s, [s, at(0.51, 0.6)], [s, at(1, 0.6)], H).size).toBe(1.2);
    expect(pinch(s, [s, at(0.9, 0.6)], [s, at(0.501, 0.6)], H).size).toBe(0.1);
    expect(pinch(s, [s, s], [s, at(1, 1)], H)).toBe(s);
    expect(adjust(words(1, "a"), 100, 0.1)).toMatchObject({ size: 0.3, turn: 0.1 });
  });
  it("nearly straight becomes straight", () => {
    const s = sticker(1);
    expect(pinch(s, [s, at(0.7, 0.6)], [s, at(0.7, 0.606)], H).turn).toBe(0);
    expect(pinch(s, [s, at(0.7, 0.6)], [s, at(0.7, 0.65)], H).turn).not.toBe(0);
  });
  it("the handle is always on the photo and clear of the item's middle", () => {
    const box = { w: 0.3, h: 0.3 };
    expect(handleSpot(sticker(1), box, H)).toEqual({ x: expect.closeTo(0.65) as number, y: expect.closeTo(0.75) as number });
    for (const x of [0, 0.5, 1])
      for (const y of [0, 0.6, H])
        for (const size of [0.1, 0.3, 1.2])
          for (const turn of [0, 0.5, 2, 4]) {
            const item = sticker(1, { x, y, size, turn });
            const p = handleSpot(item, { w: size, h: size }, H);
            expect(p.x).toBeGreaterThanOrEqual(0.07);
            expect(p.x).toBeLessThanOrEqual(0.93);
            expect(p.y).toBeGreaterThanOrEqual(0.07);
            expect(p.y).toBeLessThanOrEqual(H - 0.07);
            expect(Math.hypot(p.x - x, p.y - y)).toBeGreaterThan(0.09);
          }
  });
});

describe("text", () => {
  const measure = (s: string) => s.length * 0.5; // 18 letters a line
  it("wraps at spaces, and inside a word only when it must", () => {
    expect(layoutText("  hello there ", 0.1, measure).lines).toEqual(["hello there"]);
    expect(layoutText("happy birthday to my best friend", 0.1, measure).lines).toEqual(["happy birthday to", "my best friend"]);
    expect(layoutText("a".repeat(40), 0.1, measure).lines.map((l) => l.length)).toEqual([18, 18, 4]);
  });
  it("resizing scales the box and never re-wraps", () => {
    const small = layoutText("happy birthday to my best friend", 0.05, measure);
    const big = layoutText("happy birthday to my best friend", 0.2, measure);
    expect(big.lines).toEqual(small.lines);
    expect(big.w / small.w).toBeCloseTo(4);
    expect(big.h / small.h).toBeCloseTo(4);
  });
  it("every colour has an ink that differs from it", () => {
    for (const { value } of EDIT_COLORS) expect(inkOn(value)).not.toBe(value);
  });
});

describe("pen", () => {
  it("skips points that hardly moved", () => {
    const s = stroke(1, [at(0, 0)]);
    expect(extend(s, [at(0.001, 0), at(0.002, 0)])).toBe(s);
    expect(extend(s, [at(0.001, 0), at(0.01, 0), at(0.011, 0), at(0.02, 0)]).points).toEqual([at(0, 0), at(0.01, 0), at(0.02, 0)]);
  });
  it("runs curves through the midpoints and ends on the last point", () => {
    expect(strokeCurves([at(0, 0), at(1, 0), at(1, 1)])).toEqual([
      { control: at(1, 0), to: at(1, 0.5) },
      { control: at(1, 1), to: at(1, 1) },
    ]);
    expect(strokeCurves([at(0, 0)])).toEqual([]);
  });
});

describe("undo", () => {
  const one = [sticker(1)];
  it("steps back one change at a time, Clear included, and stops at the start", () => {
    let h = change(change(startHistory([]), one), []);
    h = undo(h);
    expect(h.now).toBe(one);
    h = undo(h);
    expect(h.now).toEqual([]);
    expect(undo(h)).toMatchObject({ now: [], past: [] });
  });
  it("a whole drag is one step, the next drag another", () => {
    let h = change(startHistory([]), one);
    for (const x of [0.1, 0.2, 0.3]) h = change(h, [sticker(1, { x })], true);
    h = settle(h);
    for (const x of [0.4, 0.5]) h = change(h, [sticker(1, { x })], true);
    h = undo(h);
    expect(h.now).toMatchObject([{ x: 0.3 }]);
    expect(undo(h).now).toBe(one);
  });
  it("a text left empty goes, and typing nothing is not a step", () => {
    const h = change(change(startHistory(one), [...one, words(2, "h")], true), [...one, words(2, " ")], true);
    expect(settle(h)).toEqual({ past: [], now: one, open: false });
  });
});

describe("painting", () => {
  /** Records the calls, enough to see where things land. */
  const recorder = () => {
    const calls: [string, ...unknown[]][] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => t[k] ?? ((...args: unknown[]) => void calls.push([k, ...args])),
      set: (t, k: string, v) => ((t[k] = v), true),
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
  };
  const art: Art = { stickers: new Map([["star", "star" as unknown as CanvasImageSource]]), font: "Test", measure: (s) => s.length * 0.5 };
  const edits: Edits = [sticker(1, { turn: 1 }), stroke(2, [at(0.1, 0.1), at(0.2, 0.3)]), stroke(3), words(4, "hi", { label: true }), words(5, "")];

  it("scales every length with the width, in order", () => {
    const [small, big] = [recorder(), recorder()];
    paintEdits(small.ctx, 100, edits, art);
    paintEdits(big.ctx, 1000, edits, art);
    const names = small.calls.map(([n]) => n);
    expect(names.filter((n) => ["drawImage", "stroke", "arc", "fillText"].includes(n))).toEqual(["drawImage", "stroke", "arc", "fillText"]);
    expect(big.calls.map(([n]) => n)).toEqual(names);
    small.calls.forEach(([name, ...args], i) => {
      args.forEach((v, j) => {
        const other = big.calls[i]![j + 1];
        const angle = name === "rotate" || (name === "arc" && j > 2);
        if (typeof v === "number") expect(other).toBeCloseTo(angle ? v : v * 10);
        else expect(other).toBe(v);
      });
    });
  });
  it("skips a sticker this build doesn't know", () => {
    const { ctx, calls } = recorder();
    paintEdits(ctx, 100, [sticker(1, { sticker: "gone" })], art);
    expect(calls.some(([n]) => n === "drawImage")).toBe(false);
    expect(STICKER_BY_ID.star).toBeDefined();
  });
});

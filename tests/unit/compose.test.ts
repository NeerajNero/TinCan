import { describe, expect, it } from "vitest";

import { BOOTH, boothCells, nextCorner, selfieBox, type Corner } from "@/lib/media/compose";

describe("booth frame", () => {
  it("is 3:4 with four equal cells, the border as wide as the gaps", () => {
    const { w, h, gap } = BOOTH;
    expect(w / h).toBe(3 / 4);
    const [a, b, c, d] = boothCells() as [ReturnType<typeof boothCells>[0], ReturnType<typeof boothCells>[0], ReturnType<typeof boothCells>[0], ReturnType<typeof boothCells>[0]];
    expect([a.x, a.y]).toEqual([gap, gap]);
    expect(b.x - (a.x + a.w)).toBe(gap);
    expect(c.y - (a.y + a.h)).toBe(gap);
    expect([w - (d.x + d.w), h - (d.y + d.h)]).toEqual([gap, gap]);
    expect([b.y, c.x]).toEqual([a.y, a.x]);
    expect(new Set([a, b, c, d].map((r) => `${r.w}x${r.h}`)).size).toBe(1);
    expect(Math.abs(a.w / a.h - 3 / 4), "a hair off 3:4").toBeLessThan(0.015);
    expect([a.w, a.h].every(Number.isInteger), "no blurred edges").toBe(true);
  });
});

describe("selfie in the corner", () => {
  const corners: Corner[] = ["top-left", "top-right", "bottom-right", "bottom-left"];
  it("goes clockwise and comes back round", () => {
    expect(corners.map(nextCorner)).toEqual([...corners.slice(1), corners[0]]);
  });
  it.each(corners)("%s: a 3:4 photo in an even border, the same margin from both edges", (corner) => {
    const { card, photo } = selfieBox(1000, 1333, corner);
    expect(photo.w / photo.h).toBeCloseTo(3 / 4);
    expect(photo.x - card.x).toBeCloseTo(photo.y - card.y);
    expect(card.w - photo.w).toBeCloseTo(card.h - photo.h);
    const left = corner.endsWith("left") ? card.x : 1000 - card.x - card.w;
    const top = corner.startsWith("top") ? card.y : 1333 - card.y - card.h;
    expect(left).toBeCloseTo(40);
    expect(top).toBeCloseTo(40);
  });
});

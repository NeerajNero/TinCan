import { describe, expect, it } from "vitest";

import { availableLooks, drawOverlay, grainPixels, lookById, LOOKS, stepLook } from "@/lib/media/filters";
import { coverCrop, fitWithin, frameTransform, SNAP_ASPECT } from "@/lib/media/frame";

describe("snap looks", () => {
  it("are the eight looks, Original first and untouched", () => {
    expect(LOOKS.map((l) => l.name)).toEqual(["Original", "Warm", "Cool", "Faded film", "Black and white", "Sepia", "Vivid", "Dreamy"]);
    expect(new Set(LOOKS.map((l) => l.id)).size).toBe(8);
    expect(LOOKS[0]).toEqual({ id: "original", name: "Original", css: "none" });
  });
  it.each(LOOKS.slice(1).map((l) => [l.name, l] as const))("%s uses only size-independent filters, so preview and photo agree", (_name, look) => {
    expect(look.css).toMatch(/^((sepia|saturate|hue-rotate|brightness|contrast|grayscale)\(-?[\d.]+(deg)?\) ?)+$/);
    for (const v of Object.values(look.overlay ?? {})) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
  it("only Original without canvas filters", () => {
    expect(availableLooks(true)).toBe(LOOKS);
    expect(availableLooks(false).map((l) => l.id)).toEqual(["original"]);
  });
  it("swiping steps through and wraps at both ends", () => {
    expect(stepLook(LOOKS, "original", 1)).toBe("warm");
    expect(stepLook(LOOKS, "original", -1)).toBe("dreamy");
    expect(stepLook(LOOKS, "dreamy", 1)).toBe("original");
    expect(stepLook(availableLooks(false), "original", 1)).toBe("original");
    expect(lookById("mono").name).toBe("Black and white");
  });
  it("grain is the same speckle every time, black or white, never opaque", () => {
    const a = grainPixels(20, 10);
    expect(a).toHaveLength(800);
    expect(Array.from(grainPixels(20, 10))).toEqual(Array.from(a));
    const alphas = Array.from(a).filter((_, i) => i % 4 === 3);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(72);
    expect(new Set(alphas).size).toBeGreaterThan(10);
  });
  it("a look without an overlay draws nothing", () => {
    expect(() => drawOverlay(null as unknown as CanvasRenderingContext2D, 10, 10, lookById("vivid"))).not.toThrow();
  });
});

describe("snap crop and mirror", () => {
  it("keeps the centred 3:4 the preview shows", () => {
    expect(coverCrop(1080, 1440, SNAP_ASPECT)).toEqual({ x: 0, y: 0, w: 1080, h: 1440 });
    expect(coverCrop(1440, 1080, SNAP_ASPECT)).toEqual({ x: 315, y: 0, w: 810, h: 1080 });
    expect(coverCrop(720, 1280, SNAP_ASPECT)).toEqual({ x: 0, y: 160, w: 720, h: 960 });
  });
  it("scales down to whole pixels, never up", () => {
    expect(fitWithin(3000, 4000)).toEqual({ w: 1080, h: 1440 });
    expect(fitWithin(480, 640)).toEqual({ w: 480, h: 640 });
    expect(fitWithin(4000, 1000, 100)).toEqual({ w: 100, h: 25 });
  });
  it("mirrors a selfie left to right and leaves the back camera alone", () => {
    const at = (x: number, y: number, [a, b, c, d, e, f]: ReturnType<typeof frameTransform>) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
    expect(at(0, 7, frameTransform(100, true))).toEqual({ x: 100, y: 7 });
    expect(at(100, 7, frameTransform(100, true))).toEqual({ x: 0, y: 7 });
    expect(at(30, 7, frameTransform(100, false))).toEqual({ x: 30, y: 7 });
  });
});

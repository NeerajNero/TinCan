/**
 * The snap camera's looks. One `css` filter string per look drives both the
 * live preview (CSS `filter` on the <video>) and the saved photo (the canvas
 * context's `filter`), and one `drawOverlay` paints grain, vignette and light
 * leak on both, so the photo is what the preview showed. Everything is sized
 * relative to the picture, so no `blur()` or other pixel lengths here.
 */
export type LookId = "original" | "warm" | "cool" | "faded" | "mono" | "sepia" | "vivid" | "dreamy";

interface Overlay {
  /** Darkening towards the corners, 0–1. */
  vignette?: number;
  /** Film grain, 0–1. */
  grain?: number;
  /** A warm light leak from the top right, 0–1. */
  leak?: number;
  /** A pale veil that lifts the shadows, 0–1. */
  haze?: number;
}

export interface Look {
  id: LookId;
  name: string;
  /** A CSS / canvas filter list, or "none". */
  css: string;
  overlay?: Overlay;
}

const ORIGINAL: Look = { id: "original", name: "Original", css: "none" };

export const LOOKS: readonly Look[] = [
  ORIGINAL,
  { id: "warm", name: "Warm", css: "sepia(0.22) saturate(1.3) hue-rotate(-8deg) brightness(1.04)" },
  { id: "cool", name: "Cool", css: "saturate(0.9) hue-rotate(12deg) brightness(1.04) contrast(1.05)" },
  { id: "faded", name: "Faded film", css: "contrast(0.86) saturate(0.72) sepia(0.14) brightness(1.08)", overlay: { grain: 0.5, leak: 0.45, vignette: 0.25 } },
  { id: "mono", name: "Black and white", css: "grayscale(1) contrast(1.18)", overlay: { grain: 0.35, vignette: 0.3 } },
  { id: "sepia", name: "Sepia", css: "sepia(0.85) contrast(1.05) brightness(1.02)", overlay: { vignette: 0.4 } },
  { id: "vivid", name: "Vivid", css: "saturate(1.65) contrast(1.12)" },
  { id: "dreamy", name: "Dreamy", css: "brightness(1.1) contrast(0.88) saturate(1.15)", overlay: { haze: 0.5, leak: 0.25 } },
];

export function lookById(id: LookId): Look {
  return LOOKS.find((l) => l.id === id) ?? ORIGINAL;
}

/** Without canvas filters the saved photo couldn't match, so only Original is offered. */
export function availableLooks(canvasFilters: boolean): readonly Look[] {
  return canvasFilters ? LOOKS : [ORIGINAL];
}

/** The look `step` places along, wrapping at both ends (a swipe left is +1). */
export function stepLook(looks: readonly Look[], id: LookId, step: 1 | -1): LookId {
  const at = Math.max(0, looks.findIndex((l) => l.id === id));
  return (looks[(at + step + looks.length) % looks.length] ?? ORIGINAL).id;
}

let filterSupport: boolean | null = null;

/** Whether the canvas context applies `filter` (an unknown property would keep any string, so check a bad one too). */
export function supportsCanvasFilter(): boolean {
  if (filterSupport !== null) return filterSupport;
  const ctx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!ctx || !("filter" in ctx)) return (filterSupport = false);
  ctx.filter = "sepia(1)";
  ctx.filter = "not-a-filter";
  return (filterSupport = ctx.filter === "sepia(1)");
}

const GRAIN_W = 270;

/** Grey noise as RGBA pixels: the same speckle every time, so preview and photo agree. */
export function grainPixels(w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(w * h * 4);
  let seed = 0x2f6e2b1;
  for (let i = 0; i < px.length; i += 4) {
    // xorshift32
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const v = (seed >>> 0) / 0xffffffff;
    px[i] = px[i + 1] = px[i + 2] = v < 0.5 ? 0 : 255;
    px[i + 3] = Math.abs(v - 0.5) * 2 * 72;
  }
  return px;
}

function grainTile(aspect: number): HTMLCanvasElement {
  const tile = document.createElement("canvas");
  tile.width = GRAIN_W;
  tile.height = Math.max(1, Math.round(GRAIN_W / aspect));
  tile.getContext("2d")?.putImageData(new ImageData(grainPixels(tile.width, tile.height), tile.width, tile.height), 0, 0);
  return tile;
}

/** Paint a look's overlay over a w×h picture (or onto a clear canvas laid over the live one). */
export function drawOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, look: Look): void {
  const o = look.overlay;
  if (!o) return;
  const fill = (paint: string | CanvasGradient) => {
    ctx.fillStyle = paint;
    ctx.fillRect(0, 0, w, h);
  };
  if (o.haze) fill(`rgba(255, 226, 236, ${o.haze * 0.3})`);
  if (o.leak) {
    const g = ctx.createRadialGradient(w, 0, 0, w, 0, Math.hypot(w, h) * 0.75);
    g.addColorStop(0, `rgba(255, 150, 90, ${o.leak})`);
    g.addColorStop(0.45, `rgba(255, 120, 130, ${o.leak * 0.35})`);
    g.addColorStop(1, "rgba(255, 120, 130, 0)");
    fill(g);
  }
  if (o.vignette) {
    const r = Math.hypot(w, h) / 2;
    const g = ctx.createRadialGradient(w / 2, h / 2, r * 0.5, w / 2, h / 2, r);
    g.addColorStop(0, "rgba(0, 0, 0, 0)");
    g.addColorStop(1, `rgba(0, 0, 0, ${o.vignette})`);
    fill(g);
  }
  if (o.grain) {
    ctx.save();
    ctx.globalAlpha = o.grain;
    ctx.drawImage(grainTile(w / h), 0, 0, w, h);
    ctx.restore();
  }
}

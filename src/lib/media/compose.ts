/**
 * Several photos as one picture: the booth's two-by-two and a back photo with
 * a selfie in its corner. The preview shows the very canvas that is saved. The
 * look goes on each photo by itself, never on the frame or the border.
 */
import { drawOverlay, lookById, type Look } from "@/lib/media/filters";
import { canvasOf, coverCrop, SNAP_ASPECT, type Rect } from "@/lib/media/frame";

/** Clockwise, the way a tap moves the selfie. */
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
export type Corner = (typeof CORNERS)[number];

/** What the camera (or the gallery) gave, before any look. */
export type Picture =
  | { kind: "photo"; frame: HTMLCanvasElement }
  | { kind: "booth"; photos: readonly HTMLCanvasElement[]; color: string }
  | { kind: "both"; back: HTMLCanvasElement; selfie: HTMLCanvasElement; corner: Corner };

export const BOOTH = { w: 1080, h: 1440, gap: 24 } as const;

export const nextCorner = (corner: Corner): Corner => CORNERS[(CORNERS.indexOf(corner) + 1) % CORNERS.length] ?? "top-left";

/**
 * The booth's four cells, in reading order. The finished picture is exactly
 * 3:4 and the border equals the gaps, so a cell comes out a hair narrower than
 * 3:4 (under 1% off each side of a photo).
 */
export function boothCells(): Rect[] {
  const { w, h, gap } = BOOTH;
  const cw = (w - 3 * gap) / 2;
  const ch = (h - 3 * gap) / 2;
  return [0, 1, 2, 3].map((i) => ({ x: gap + (i % 2) * (cw + gap), y: gap + Math.floor(i / 2) * (ch + gap), w: cw, h: ch }));
}

/** The selfie on a w×h back photo: the white card, and the 3:4 photo inside its even border. */
export function selfieBox(w: number, h: number, corner: Corner): { card: Rect; photo: Rect; radius: number } {
  const margin = w * 0.04;
  const border = w * 0.01;
  const pw = w * 0.3;
  const ph = pw / SNAP_ASPECT;
  const card = {
    x: corner.endsWith("left") ? margin : w - margin - pw - 2 * border,
    y: corner.startsWith("top") ? margin : h - margin - ph - 2 * border,
    w: pw + 2 * border,
    h: ph + 2 * border,
  };
  return { card, photo: { x: card.x + border, y: card.y + border, w: pw, h: ph }, radius: w * 0.035 };
}

function drawPhoto(ctx: CanvasRenderingContext2D, photo: HTMLCanvasElement, box: Rect, look: Look, radius = 0): void {
  const crop = coverCrop(photo.width, photo.height, box.w / box.h);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, radius);
  ctx.clip();
  ctx.translate(box.x, box.y);
  ctx.imageSmoothingQuality = "high";
  if (look.css !== "none") ctx.filter = look.css;
  ctx.drawImage(photo, crop.x, crop.y, crop.w, crop.h, 0, 0, box.w, box.h);
  if (look.css !== "none") ctx.filter = "none";
  drawOverlay(ctx, box.w, box.h, look);
  ctx.restore();
}

/** One frame and the look still to put on it. A single photo passes through; the others come out finished, their looks already on. */
export function flatten(picture: Picture, look: Look): { frame: HTMLCanvasElement; look: Look } {
  if (picture.kind === "photo") return { frame: picture.frame, look };
  const size = picture.kind === "booth" ? { w: BOOTH.w, h: BOOTH.h } : { w: picture.back.width, h: picture.back.height };
  const { canvas, ctx } = canvasOf(size.w, size.h);
  if (picture.kind === "booth") {
    ctx.fillStyle = picture.color;
    ctx.fillRect(0, 0, size.w, size.h);
    const cells = boothCells();
    picture.photos.forEach((photo, i) => cells[i] && drawPhoto(ctx, photo, cells[i], look));
  } else {
    drawPhoto(ctx, picture.back, { x: 0, y: 0, ...size }, look);
    const { card, photo, radius } = selfieBox(size.w, size.h, picture.corner);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(card.x, card.y, card.w, card.h, radius + (photo.x - card.x));
    ctx.fill();
    drawPhoto(ctx, picture.selfie, photo, look, radius);
  }
  return { frame: canvas, look: lookById("original") };
}

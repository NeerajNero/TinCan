/**
 * Draws a photo's edits. The editor's preview and the saved photo both go
 * through `paintEdits`, at whatever width their canvas has.
 */
import { inkOn, layoutText, strokeCurves, type Edits, type Stroke, type TextItem } from "@/lib/media/edits";

/** The sticker pictures and the text font, loaded before anything is drawn (`loadArt`). */
export interface Art {
  stickers: ReadonlyMap<string, CanvasImageSource>;
  font: string;
  /** A string's width in font sizes. */
  measure: (s: string) => number;
}

export const textFont = (px: number, family: string) => `600 ${px}px ${family}`;

function paintStroke(ctx: CanvasRenderingContext2D, w: number, { points, color, width }: Stroke): void {
  const first = points[0];
  if (!first) return;
  ctx.beginPath();
  if (points.length === 1) {
    ctx.fillStyle = color;
    ctx.arc(first.x * w, first.y * w, (width * w) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width * w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.moveTo(first.x * w, first.y * w);
  for (const { control, to } of strokeCurves(points)) ctx.quadraticCurveTo(control.x * w, control.y * w, to.x * w, to.y * w);
  ctx.stroke();
}

/** Centred on the origin. */
function paintText(ctx: CanvasRenderingContext2D, w: number, item: TextItem, art: Art): void {
  if (!item.text.trim()) return;
  const box = layoutText(item.text, item.size, art.measure);
  const px = item.size * w;
  ctx.font = textFont(px, art.font);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (item.label) {
    ctx.fillStyle = item.color;
    ctx.beginPath();
    ctx.roundRect((-box.w * w) / 2, (-box.h * w) / 2, box.w * w, box.h * w, px * 0.35);
    ctx.fill();
  }
  box.lines.forEach((line, i) => {
    const y = (i - (box.lines.length - 1) / 2) * box.line * w + px * 0.04;
    if (!item.label) {
      // A thin outline, so any colour reads on any photo.
      ctx.strokeStyle = inkOn(item.color);
      ctx.lineWidth = px * 0.12;
      ctx.lineJoin = "round";
      ctx.strokeText(line, 0, y);
    }
    ctx.fillStyle = item.label ? inkOn(item.color) : item.color;
    ctx.fillText(line, 0, y);
  });
}

/** Paint the edits over a w-wide picture, first one lowest. */
export function paintEdits(ctx: CanvasRenderingContext2D, w: number, edits: Edits, art: Art): void {
  for (const e of edits) {
    ctx.save();
    if (e.kind === "stroke") paintStroke(ctx, w, e);
    else {
      ctx.translate(e.x * w, e.y * w);
      ctx.rotate(e.turn);
      if (e.kind === "text") paintText(ctx, w, e, art);
      else {
        const picture = art.stickers.get(e.sticker);
        const side = e.size * w;
        if (picture) ctx.drawImage(picture, -side / 2, -side / 2, side, side);
      }
    }
    ctx.restore();
  }
}

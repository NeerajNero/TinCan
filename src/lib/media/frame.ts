/**
 * From the live picture (or a picked photo) to the File the snap upload takes:
 * the crop and mirror maths, the unfiltered frame kept after the shutter, and
 * the final render with a look.
 */
import { drawOverlay, type Look } from "@/lib/media/filters";

/** The camera's picture is always 3:4 portrait. */
export const SNAP_ASPECT = 3 / 4;
/** Longest edge kept before `compressImage` brings it down to the upload size. */
const MAX_EDGE = 1440;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The centred part of a source that `object-fit: cover` shows in a box of this aspect. */
export function coverCrop(srcW: number, srcH: number, aspect: number): Rect {
  const w = Math.min(srcW, srcH * aspect);
  const h = Math.min(srcH, srcW / aspect);
  return { x: (srcW - w) / 2, y: (srcH - h) / 2, w, h };
}

/** Scale down (never up) so the longest edge fits, in whole pixels. */
export function fitWithin(w: number, h: number, maxEdge = MAX_EDGE): { w: number; h: number } {
  const k = Math.min(1, maxEdge / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Canvas transform for a w-wide picture; mirrored maps x to w − x, as the selfie preview shows it. */
export function frameTransform(w: number, mirrored: boolean): [number, number, number, number, number, number] {
  return mirrored ? [-1, 0, 0, 1, w, 0] : [1, 0, 0, 1, 0, 0];
}

export function canvasOf(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no_canvas");
  return { canvas, ctx };
}

/**
 * The frame on screen, unfiltered: cropped to the 3:4 the preview shows and
 * mirrored like it. The video's own width and height already follow the
 * phone's rotation, so the result is always upright. Null before the first frame.
 */
export function captureFrame(video: HTMLVideoElement, mirrored: boolean): HTMLCanvasElement | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const crop = coverCrop(video.videoWidth, video.videoHeight, SNAP_ASPECT);
  const size = fitWithin(crop.w, crop.h);
  const { canvas, ctx } = canvasOf(size.w, size.h);
  ctx.setTransform(...frameTransform(size.w, mirrored));
  ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, size.w, size.h);
  return canvas;
}

/** A gallery (or phone-camera) photo as a frame, whole; drawing an <img> applies its EXIF rotation. */
export async function photoFrame(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = fitWithin(img.naturalWidth, img.naturalHeight);
    const { canvas, ctx } = canvasOf(size.w, size.h);
    ctx.drawImage(img, 0, 0, size.w, size.h);
    return canvas;
  } catch {
    throw new Error("Couldn't open that photo. Try another one?");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The frame with its look baked in, as the File the upload flow takes. `paint`
 * draws on top afterwards (stickers, text, pen), so the look never touches it.
 */
export async function renderSnap(frame: HTMLCanvasElement, look: Look, paint?: (ctx: CanvasRenderingContext2D, w: number) => void): Promise<File> {
  const { canvas, ctx } = canvasOf(frame.width, frame.height);
  if (look.css !== "none") ctx.filter = look.css;
  ctx.drawImage(frame, 0, 0);
  if (look.css !== "none") ctx.filter = "none";
  drawOverlay(ctx, canvas.width, canvas.height, look);
  paint?.(ctx, canvas.width);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error("Couldn't save the picture. Try again?");
  return new File([blob], "snap.jpg", { type: "image/jpeg" });
}

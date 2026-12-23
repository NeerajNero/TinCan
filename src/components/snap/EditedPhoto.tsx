"use client";

import { useEffect, useRef } from "react";

import { LookOverlay } from "@/components/snap/SnapLooks";
import { cn } from "@/lib/cn";
import type { Edits } from "@/lib/media/edits";
import type { Look } from "@/lib/media/filters";
import { paintEdits, type Art } from "@/lib/media/paintEdits";

interface EditedPhotoProps extends React.HTMLAttributes<HTMLDivElement> {
  frame: HTMLCanvasElement;
  look: Look;
  edits: Edits;
  /** Null while the stickers and font are still loading: the photo shows without its edits. */
  art: Art | null;
  /** Accessible name of the picture. */
  label: string;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * A photo as `renderSnap` will save it, in three layers: the frame with the
 * look's filter, the look's overlay, then the edits, which the look therefore
 * never touches. The caller sizes the box (its aspect must be the frame's).
 */
export function EditedPhoto({ frame, look, edits, art, label, className, children, ...props }: EditedPhotoProps) {
  const photo = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLCanvasElement>(null);
  const { width, height } = frame;
  useEffect(() => {
    photo.current?.getContext("2d")?.drawImage(frame, 0, 0);
  }, [frame]);
  useEffect(() => {
    const ctx = layer.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (art) paintEdits(ctx, width, edits, art);
  }, [edits, art, width, height]);
  return (
    <div className={cn("relative overflow-hidden rounded-[20px] bg-surface-2 select-none", className)} {...props}>
      <canvas ref={photo} width={width} height={height} role="img" aria-label={label} className="absolute inset-0 size-full" style={{ filter: look.css }} />
      <LookOverlay look={look} aspect={width / height} />
      <canvas ref={layer} width={width} height={height} aria-hidden data-edits={edits.length} className="pointer-events-none absolute inset-0 size-full" />
      {children}
    </div>
  );
}

"use client";

import { useEffect, useRef } from "react";

import { Pressable } from "@/components/ui/Pressable";
import { cn } from "@/lib/cn";
import { drawOverlay, stepLook, type Look, type LookId } from "@/lib/media/filters";

/** The overlay's own resolution; it is painted relative to its size, so CSS can stretch it. */
const OVERLAY_W = 540;

/** Grain, vignette and light leak over a live or taken picture (the same drawing the saved photo gets). */
export function LookOverlay({ look, aspect }: { look: Look; aspect: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = Math.round(OVERLAY_W / aspect);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, OVERLAY_W, h);
    drawOverlay(ctx, OVERLAY_W, h, look);
  }, [look, h]);
  return <canvas ref={ref} width={OVERLAY_W} height={h} aria-hidden className="pointer-events-none absolute inset-0 size-full" />;
}

interface LookProps {
  looks: readonly Look[];
  value: LookId;
  onChange: (id: LookId) => void;
}

/** The look names in a sideways row; the chosen one scrolls into the middle. */
export function LookStrip({ looks, value, onChange, disabled }: LookProps & { disabled?: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    const on = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    // scrollTo on the row itself: scrollIntoView could move the locked page.
    if (el && on) el.scrollTo({ left: on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2 });
  }, [value]);
  if (looks.length < 2) return null;
  return (
    <div ref={strip} role="group" aria-label="Looks" className="scroll-x relative flex w-full gap-2">
      {looks.map((l) => (
        <Pressable
          key={l.id}
          aria-pressed={l.id === value}
          disabled={disabled}
          onClick={() => onChange(l.id)}
          className={cn("tap shrink-0 rounded-full px-4 text-sm font-bold whitespace-nowrap", l.id === value ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted")}
        >
          {l.name}
        </Pressable>
      ))}
    </div>
  );
}

const SWIPE_PX = 40;

/** Swipe left / right on the picture → the next / previous look. Vertical drags still scroll (`touch-pan-y`). */
export function useLookSwipe({ looks, value, onChange }: LookProps) {
  const from = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      from.current = { x: e.clientX, y: e.clientY };
    },
    onPointerUp: (e: React.PointerEvent) => {
      const start = from.current;
      from.current = null;
      if (!start) return;
      const dx = e.clientX - start.x;
      if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
      onChange(stepLook(looks, value, dx < 0 ? 1 : -1));
    },
    onPointerCancel: () => {
      from.current = null;
    },
  };
}

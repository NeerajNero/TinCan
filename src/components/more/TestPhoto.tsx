"use client";

import { RefreshCw, Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { EditedPhoto } from "@/components/snap/EditedPhoto";
import { LookStrip, useLookSwipe } from "@/components/snap/SnapLooks";
import { Button } from "@/components/ui/Button";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { loadArt } from "@/lib/media/editArt";
import type { Edits } from "@/lib/media/edits";
import { availableLooks, lookById, supportsCanvasFilter, type LookId } from "@/lib/media/filters";
import { renderSnap } from "@/lib/media/frame";
import { paintEdits, type Art } from "@/lib/media/paintEdits";
import { errorMessage } from "@/lib/swallow";

const SnapEditor = dynamic(() => import("@/components/snap/SnapEditor").then((mod) => mod.SnapEditor), { ssr: false });

interface TestPhotoProps {
  frame: HTMLCanvasElement;
  onRemove: () => void;
}

/**
 * Trying out what a photo can get: the looks, then stickers, text and pen,
 * then the finished picture as it would be saved. All of it stays in this
 * component's memory. The daily snap doesn't have the editor yet.
 */
export function TestPhoto({ frame, onRemove }: TestPhotoProps) {
  const [looks] = useState(() => availableLooks(supportsCanvasFilter()));
  const [look, setLook] = useState<LookId>("original");
  const [edits, setEdits] = useState<Edits>([]);
  const [art, setArt] = useState<Art | null>(null);
  const [editing, setEditing] = useState(false);
  const [finished, setFinished] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const swipe = useLookSwipe({ looks, value: look, onChange: setLook });

  useEffect(() => () => void (finished && URL.revokeObjectURL(finished)), [finished]);

  async function done(next: Edits) {
    setEdits(next);
    setEditing(false);
    // Already loaded by the editor.
    if (next.length) setArt(await loadArt());
  }

  async function finish() {
    setError(null);
    try {
      const drawings = edits.length ? await loadArt() : null;
      const file = await renderSnap(frame, lookById(look), (ctx, w) => drawings && paintEdits(ctx, w, edits, drawings));
      setFinished(URL.createObjectURL(file));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const size = `${frame.width}×${frame.height}`;
  return (
    <section aria-label="Test photo" className="flex flex-col gap-3 rounded-2xl bg-bg p-3">
      <p className="text-xs text-muted">Try things out: this photo is only shown here, never uploaded or saved.</p>
      {finished ? (
        <figure className="flex flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob URL */}
          <img src={finished} alt="Your finished photo" className="max-h-[60dvh] self-center rounded-2xl" />
          <figcaption className="text-center text-xs text-muted">The finished photo, {size}</figcaption>
        </figure>
      ) : (
        <>
          <EditedPhoto
            frame={frame}
            look={lookById(look)}
            edits={edits}
            art={art}
            label="Your test photo"
            className="snap-picture touch-pan-y self-center [--snap-chrome:20rem]"
            style={{ "--snap-aspect": frame.width / frame.height } as React.CSSProperties}
            {...swipe}
          />
          <LookStrip looks={looks} value={look} onChange={setLook} />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {finished ? (
          <Button onClick={() => setFinished(null)} className="px-4 py-2 text-sm">
            Keep editing
          </Button>
        ) : (
          <>
            <Button onClick={() => setEditing(true)} className="px-4 py-2 text-sm">
              <Sparkles size={16} aria-hidden />
              Stickers, text and pen
            </Button>
            <Button variant="soft" onClick={() => void finish()} className="px-4 py-2 text-sm">
              See the finished photo
            </Button>
          </>
        )}
        <Button variant="ghost" onClick={onRemove} className="px-4 py-2 text-sm">
          <RefreshCw size={16} aria-hidden />
          New photo
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      {editing && (
        <ErrorBoundary fallback={<p className="text-sm text-red-500">The editor didn&apos;t load. Close the Camera check and try again?</p>}>
          <SnapEditor frame={frame} look={lookById(look)} initial={edits} onDone={(next) => void done(next)} onCancel={() => setEditing(false)} />
        </ErrorBoundary>
      )}
    </section>
  );
}

"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { Portal, Z } from "@/components/ui/Portal";
import { useCloseRequest } from "@/hooks/useCloseRequest";
import type { SnapEntryDoc } from "@/lib/types";

const SnapCapture = dynamic(() => import("@/components/snap/SnapCapture").then((mod) => mod.SnapCapture), { ssr: false });

/**
 * Temporary: the booth and both-sides shot, to try on a phone before they join
 * the daily snap. The finished picture stays in memory: nothing is uploaded,
 * saved or counted. Remove this file, its line in MoreScreen, `SnapCapture`'s
 * `trial` and the harness's `?more=1` once the modes move.
 */
export function BoothTryCard() {
  const [open, setOpen] = useState(false);
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Try the photo booth</h2>
      <p className="text-sm text-muted">Four photos in a frame, or both cameras in one shot. Only a test: nothing is uploaded, saved or counted.</p>
      <Button variant="soft" onClick={() => setOpen(true)} className="self-start">
        <span aria-hidden>🎞️</span>
        Open the booth
      </Button>
      {open && (
        <ErrorBoundary fallback={<p className="text-sm text-red-500">The booth didn&apos;t load. Try again later?</p>}>
          <BoothTrial onClose={() => setOpen(false)} />
        </ErrorBoundary>
      )}
    </Card>
  );
}

function BoothTrial({ onClose }: { onClose: () => void }) {
  const [done, setDone] = useState<{ url: string; caption: string } | null>(null);
  useCloseRequest(true, () => (done ? setDone(null) : onClose()));
  useEffect(() => {
    if (done) return () => URL.revokeObjectURL(done.url);
  }, [done]);
  return (
    <Portal>
      <div role="dialog" aria-modal="true" aria-label="Try the photo booth" className="fixed inset-0 mx-auto flex w-full max-w-[480px] flex-col overflow-hidden bg-bg pt-[max(env(safe-area-inset-top),16px)] [--snap-chrome:17.5rem]" style={{ zIndex: Z.viewer }}>
        <div className="flex items-center gap-3 px-5 pb-3">
          <span className="text-4xl" aria-hidden>
            🎞️
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="font-heading text-2xl leading-tight font-semibold">Photo booth</h1>
            <p className="text-sm text-muted">Only a test, nothing is saved</p>
          </div>
          <button type="button" onClick={onClose} className="tap rounded-full bg-surface-2 px-3 py-2 text-sm font-bold text-muted">
            Close
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
          {done ? (
            <div className="flex flex-col items-center gap-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- a blob in memory */}
              <img src={done.url} alt="The finished picture" className="max-h-[65dvh] rounded-[20px]" />
              {done.caption && <p>{done.caption}</p>}
              <p className="text-sm text-muted">This is the picture that would be posted. It&apos;s gone once you close it.</p>
              <Button onClick={() => setDone(null)}>Take another</Button>
            </div>
          ) : (
            <SnapCapture
              today=""
              uid=""
              friendName=""
              friendPosted={false}
              deadline={null}
              modes
              trial
              onPosted={() => undefined}
              send={async ({ file, caption }) => {
                setDone({ url: URL.createObjectURL(file), caption });
                return {} as SnapEntryDoc;
              }}
            />
          )}
        </div>
      </div>
    </Portal>
  );
}

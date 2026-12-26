"use client";

import { m } from "framer-motion";
import { useState } from "react";

import { SnapCapture, type SendSnap } from "@/components/snap/SnapCapture";
import { Button } from "@/components/ui/Button";
import { Portal, Z } from "@/components/ui/Portal";
import { useNow } from "@/hooks/useNow";
import { formatCountdown, SNAP_WINDOW_MS, snapPrompt, snapWindowLeftMs } from "@/lib/snap";
import type { SnapEntryDoc } from "@/lib/types";

interface SnapTakeoverProps {
  today: string;
  uid: string;
  friendName: string;
  friendPosted: boolean;
  onPosted: (entry: SnapEntryDoc) => void;
  onDismiss: () => void;
  /** The Booth and Both sides switch; not in the daily snap yet (tests only). */
  modes?: boolean;
  /** Tests only: replaces the upload. */
  send?: SendSnap;
}

/**
 * The full-screen prompt that greets an open (or resume) once today's minute
 * has come and my snap isn't in: a two-minute countdown from the moment it
 * appears (a photo taken inside it is `onTime`, after it `later`), the capture
 * UI, and "Not now", which leaves the Home card's button for the rest of the
 * day (asking first while a photo waits to be posted). The header stays put; only what is under it scrolls.
 */
export function SnapTakeover({ today, uid, friendName, friendPosted, onPosted, onDismiss, modes, send }: SnapTakeoverProps) {
  const [deadline] = useState(() => Date.now() + SNAP_WINDOW_MS);
  const now = useNow(1000).getTime();
  const [takenAt, setTakenAt] = useState<number | null>(null);
  /** "Not now" was tapped with a photo waiting. */
  const [leaving, setLeaving] = useState(false);
  const prompt = snapPrompt(deadline, now, takenAt);
  const left = snapWindowLeftMs(deadline, now);
  const clock = formatCountdown(left);
  return (
    <Portal>
      <m.div role="dialog" aria-modal="true" aria-label="Snap time" className="fixed inset-0 mx-auto flex w-full max-w-[480px] flex-col overflow-hidden bg-bg pt-[max(env(safe-area-inset-top),16px)] [--snap-chrome:17.5rem]" style={{ zIndex: Z.viewer }} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 300, damping: 30 }}>
        <div className="flex items-center gap-3 px-5 pb-3">
          <span className="text-4xl" aria-hidden>
            📸
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="font-heading text-2xl font-semibold leading-tight">Snap time!</h1>
            <p className="text-sm text-muted tabular-nums">{prompt === "counting" ? `${clock} to snap it on time` : prompt === "caught" ? `${left > 0 ? `${clock} · ` : ""}Taken in time. Post it when you're ready` : "Post it anyway — it'll be marked later"}</p>
          </div>
          <button type="button" onClick={() => (takenAt === null ? onDismiss() : setLeaving(true))} disabled={leaving} className="tap rounded-full bg-surface-2 px-3 py-2 text-sm font-bold text-muted disabled:opacity-50">
            Not now
          </button>
        </div>
        {leaving && (
          <div className="flex items-center justify-between gap-2 px-5 pb-3">
            <p role="alert" className="min-w-0 flex-1 text-sm font-bold">
              Leave without posting your photo?
            </p>
            <Button variant="soft" onClick={() => setLeaving(false)} className="px-4 py-2 text-sm whitespace-nowrap">
              Keep it
            </Button>
            <Button onClick={onDismiss} className="px-4 py-2 text-sm">
              Leave
            </Button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
          <SnapCapture
            today={today}
            uid={uid}
            friendName={friendName}
            friendPosted={friendPosted}
            deadline={deadline}
            onPosted={onPosted}
            onTaken={(at) => {
              setTakenAt(at);
              setLeaving(false);
            }}
            modes={modes}
            send={send}
          />
        </div>
      </m.div>
    </Portal>
  );
}

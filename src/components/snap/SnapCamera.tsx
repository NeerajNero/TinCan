"use client";

import { m, useReducedMotion } from "framer-motion";
import { Flashlight, Images, Sun, SwitchCamera, Timer, TimerOff, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { LookOverlay, LookStrip, useLookSwipe } from "@/components/snap/SnapLooks";
import { Portal, Z } from "@/components/ui/Portal";
import { Pressable } from "@/components/ui/Pressable";
import { useCloseRequest } from "@/hooks/useCloseRequest";
import { useNow } from "@/hooks/useNow";
import { useVisible } from "@/hooks/useVisible";
import { cn } from "@/lib/cn";
import { haptic } from "@/lib/haptics";
import { cameraFailure, createCamera, hasTorch, setTorch, streamFacing, type CameraFacing, type CameraFailure } from "@/lib/media/camera";
import { lookById, type Look, type LookId } from "@/lib/media/filters";
import { captureFrame, SNAP_ASPECT } from "@/lib/media/frame";
import { SNAP_MODES, setOutcome, takeSet, type SetStep, type SetStop, type SnapMode } from "@/lib/media/snapSet";
import { formatCountdown, snapWindowLeftMs } from "@/lib/snap";

export type SelfTimer = 0 | 3 | 10;
const NEXT_TIMER: Record<SelfTimer, SelfTimer> = { 0: 3, 3: 10, 10: 0 };
/** How long the white screen lights a selfie before the frame is taken (the camera needs a moment to adjust). */
const SCREEN_LIGHT_MS = 600;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface SnapCameraProps {
  looks: readonly Look[];
  look: LookId;
  onLook: (id: LookId) => void;
  facing: CameraFacing;
  onFacing: (f: CameraFacing) => void;
  timer: SelfTimer;
  onTimer: (t: SelfTimer) => void;
  /** Shown on the white selfie screen, which covers the page's own countdown. */
  deadline: number | null;
  mode: SnapMode;
  onMode: (mode: SnapMode) => void;
  /** Both sides: the back photo is in, so there is something to lose; when the shutter was pressed. */
  onFirst: (pressedAt: number) => void;
  /** The unfiltered frames (booth: four; both sides: back, selfie; else one) and when the shutter was pressed (the press, not a capture). */
  onShot: (frames: HTMLCanvasElement[], pressedAt: number) => void;
  /** Why a set came to less than it should have; null when a new one starts. */
  onNote: (note: string | null) => void;
  onFail: (reason: CameraFailure) => void;
  onGallery: () => void;
}

/**
 * The live 3:4 camera (loaded lazily by `SnapCapture`). The stream runs only
 * while this is mounted and the app is visible; the effect's cleanup releases
 * it on hide, on switching sides and on unmount (a photo taken, the screen left).
 * One press runs a whole set (`lib/media/snapSet`); "both" switches sides itself.
 */
export function SnapCamera({ looks, look, onLook, facing, onFacing, timer, onTimer, deadline, mode, onMode, onFirst, onShot, onNote, onFail, onGallery }: SnapCameraProps) {
  const [camera] = useState(() => createCamera());
  const video = useRef<HTMLVideoElement>(null);
  const visible = useVisible();
  const [ready, setReady] = useState(false);
  const [mirrored, setMirrored] = useState(facing === "user");
  const [torch, setTorchState] = useState<"none" | "off" | "on">("none");
  const [screenLight, setScreenLight] = useState(false);
  /** The running set. */
  const [step, setStep] = useState<SetStep | null>(null);
  const [lit, setLit] = useState(false);
  const [onSelfie, setOnSelfie] = useState(false);
  const side: CameraFacing = mode === "both" ? (onSelfie ? "user" : "environment") : facing;
  /** The running set: ends it, and says whether a photo came of it. */
  const running = useRef<{ stop: (why: SetStop) => void; kept: Promise<boolean> } | null>(null);
  /** Waiting for the front camera's picture. */
  const front = useRef<{ open: () => void; fail: (why: CameraFailure) => void } | null>(null);
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  }, [onFail]);
  /** For the running set, which outlives the render it started in. */
  const mirroredNow = useRef(mirrored);
  const reduced = useReducedMotion() ?? false;
  const swipe = useLookSwipe({ looks, value: look, onChange: onLook });
  const current = lookById(look);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    camera
      .start(side)
      .then((stream) => {
        if (!stream || !live) return;
        mirroredNow.current = streamFacing(stream, side) === "user";
        setMirrored(mirroredNow.current);
        // Another app took the camera, or it was unplugged (our own stop() doesn't fire this).
        stream.getVideoTracks()[0]?.addEventListener("ended", () => {
          if (!live) return;
          const set = running.current;
          set?.stop("interrupted");
          void (set?.kept ?? Promise.resolve(false)).then((kept) => !kept && fail.current("busy"));
        });
        if (video.current) video.current.srcObject = stream;
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (front.current) front.current.fail(cameraFailure(err));
        else fail.current(cameraFailure(err));
      });
    return () => {
      live = false;
      camera.stop();
      setReady(false);
      setTorchState("none");
    };
  }, [camera, side, visible]);

  useEffect(() => {
    if (!visible) running.current?.stop("interrupted");
  }, [visible]);
  useEffect(() => () => running.current?.stop("closed"), []);

  function playing() {
    const stream = video.current?.srcObject;
    if (!(stream instanceof MediaStream) || !stream.active) return;
    setReady(true);
    setTorchState(hasTorch(stream) ? "off" : "none");
    front.current?.open();
  }

  /** One set, start to finish; true when a photo came of it. */
  async function shoot(signal: AbortSignal): Promise<boolean> {
    const pressedAt = Date.now();
    onNote(null);
    const result = await takeSet(
      mode,
      timer,
      {
        show: setStep,
        openFront: () => {
          const opened = new Promise<void>((open, reject) => {
            front.current = { open, fail: reject };
          });
          setOnSelfie(true);
          return opened;
        },
        light: async () => {
          if (!screenLight || !mirroredNow.current) return;
          setLit(true);
          await sleep(SCREEN_LIGHT_MS);
          setLit(false);
        },
        capture: () => {
          const frame = video.current && captureFrame(video.current, mirroredNow.current);
          if (frame && mode !== "photo") haptic("tap");
          if (frame && mode === "both") onFirst(pressedAt);
          return frame;
        },
      },
      signal,
    );
    running.current = null;
    front.current = null;
    setStep(null);
    setLit(false);
    setOnSelfie(false);
    const { keep, note } = setOutcome(mode, result);
    if (note) onNote(note);
    if (keep.length) onShot(keep, pressedAt);
    return keep.length > 0;
  }

  function press() {
    if (running.current) return running.current.stop("cancelled");
    const stop = new AbortController();
    running.current = { stop: (why) => stop.abort(why), kept: Promise.resolve(false) };
    running.current.kept = shoot(stop.signal);
  }

  async function toggleTorch() {
    const stream = video.current?.srcObject;
    if (!(stream instanceof MediaStream)) return;
    const on = torch !== "on";
    if (await setTorch(stream, on)) setTorchState(on ? "on" : "off");
  }

  const busy = step !== null;
  // Back stops the set, like its button, instead of leaving the page.
  useCloseRequest(busy, () => running.current?.stop("cancelled"));
  const set = mode !== "photo";
  const count = step?.count ?? null;
  const progress = !step || !set ? null : mode === "booth" ? `Photo ${step.shot + 1} of ${step.of}` : step.shot === 0 ? "Back photo" : "Now your selfie";
  const cancelName = !set ? "Cancel the photo" : mode === "both" && step?.shot === 1 ? "Skip the selfie" : "Cancel";
  return (
    <div className="flex w-full flex-col items-center gap-3 [--snap-extra:3.5rem]">
      <div className="snap-picture relative touch-pan-y overflow-hidden rounded-[20px] bg-surface-2 select-none" data-snap-live={ready} {...swipe}>
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          onPlaying={playing}
          aria-label="Live camera"
          className={cn("absolute inset-0 size-full object-cover transition-opacity", !ready && "opacity-0")}
          style={{ filter: current.css, transform: mirrored ? "scaleX(-1)" : undefined }}
        />
        {ready && <LookOverlay look={current} aspect={SNAP_ASPECT} />}
        {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-muted">{onSelfie ? "Switching to the front camera…" : "Starting the camera…"}</p>}
        {count !== null && (
          <p role={set ? undefined : "status"} aria-hidden={set || undefined} className="absolute inset-0 grid place-items-center font-heading text-8xl font-semibold text-white tabular-nums [text-shadow:0_2px_16px_rgba(0,0,0,0.6)]">
            {count}
          </p>
        )}
        {progress && (
          <p aria-hidden data-progress className="absolute inset-x-0 bottom-3 mx-auto w-fit rounded-full bg-black/60 px-4 py-1.5 text-base font-bold text-white tabular-nums">
            {progress}
          </p>
        )}
        {set && (
          <p aria-live="polite" className="sr-only">
            {progress && `${progress}${count === null ? "" : `, ${count}`}`}
          </p>
        )}
        {mode === "booth" && step !== null && step.shot > 0 && !reduced && <m.div key={step.shot} aria-hidden className="pointer-events-none absolute inset-0 bg-white" initial={{ opacity: 0.85 }} animate={{ opacity: 0 }} transition={{ duration: 0.25 }} />}
        <div className="absolute inset-x-2 top-2 flex justify-between">
          <PictureButton label={timer === 0 ? "Self-timer off" : `Self-timer ${timer} seconds`} on={timer !== 0} disabled={busy} onClick={() => onTimer(NEXT_TIMER[timer])}>
            {timer === 0 ? <TimerOff size={20} aria-hidden /> : <Timer size={20} aria-hidden />}
            {timer !== 0 && <span className="text-sm font-bold">{timer}s</span>}
          </PictureButton>
          {ready && mirrored && (
            <PictureButton label="Screen light" pressed={screenLight} on={screenLight} disabled={busy} onClick={() => setScreenLight((l) => !l)}>
              <Sun size={20} aria-hidden />
            </PictureButton>
          )}
          {ready && torch !== "none" && (
            <PictureButton label="Flashlight" pressed={torch === "on"} on={torch === "on"} disabled={busy} onClick={() => void toggleTorch()}>
              <Flashlight size={20} aria-hidden />
            </PictureButton>
          )}
        </div>
      </div>

      <div role="group" aria-label="Camera mode" className="flex w-full max-w-xs gap-1 rounded-full bg-surface-2 p-1">
        {SNAP_MODES.map(({ id, name }) => (
          <Pressable key={id} aria-pressed={id === mode} disabled={busy} onClick={() => onMode(id)} className={cn("tap flex-1 rounded-full text-sm font-bold whitespace-nowrap disabled:opacity-50", id === mode ? "bg-accent text-accent-ink" : "text-muted")}>
            {name}
          </Pressable>
        ))}
      </div>
      <LookStrip looks={looks} value={look} onChange={onLook} />

      <div className="grid w-full max-w-xs grid-cols-3 items-center justify-items-center">
        <Pressable onClick={onGallery} disabled={busy} aria-label="Choose from gallery" className={cn("tap grid size-12 place-items-center rounded-full bg-surface-2 disabled:opacity-50", set && "invisible")}>
          <Images size={22} aria-hidden />
        </Pressable>
        {busy && set ? (
          <Pressable onClick={press} className="my-3 flex h-12 items-center gap-2 rounded-full bg-accent px-5 font-bold whitespace-nowrap text-accent-ink">
            <X size={20} aria-hidden />
            {cancelName}
          </Pressable>
        ) : (
          <Pressable onClick={press} disabled={!ready} aria-label={busy ? cancelName : "Take the snap"} className="grid size-[72px] place-items-center rounded-full border-4 border-accent disabled:opacity-50">
            <span className={cn("bg-accent transition-all", busy ? "size-7 rounded-lg" : "size-14 rounded-full")} aria-hidden />
          </Pressable>
        )}
        <Pressable onClick={() => onFacing(facing === "user" ? "environment" : "user")} disabled={busy} aria-label={facing === "user" ? "Switch to the back camera" : "Switch to the front camera"} className={cn("tap grid size-12 place-items-center rounded-full bg-surface-2 disabled:opacity-50", mode === "both" && "invisible")}>
          <SwitchCamera size={22} aria-hidden />
        </Pressable>
      </div>

      {lit && <ScreenLight deadline={deadline} />}
    </div>
  );
}

/** A round button on the picture itself: dark glass, so it reads over any scene in both themes. */
function PictureButton({ label, pressed, on, disabled, onClick, children }: { label: string; pressed?: boolean; on: boolean; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Pressable aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick} className={cn("tap flex items-center justify-center gap-1 rounded-full px-3 disabled:opacity-50", on ? "bg-white text-black" : "bg-black/45 text-white")}>
      {children}
    </Pressable>
  );
}

/** The whole screen white for a moment, to light a face. */
function ScreenLight({ deadline }: { deadline: number | null }) {
  const now = useNow(250).getTime();
  const left = deadline === null ? 0 : snapWindowLeftMs(deadline, now);
  return (
    <Portal>
      <div data-screen-light className="fixed inset-0 flex justify-center bg-white pt-[max(env(safe-area-inset-top),24px)] text-lg font-bold text-black tabular-nums" style={{ zIndex: Z.confetti }}>
        {left > 0 && formatCountdown(left)}
      </div>
    </Portal>
  );
}

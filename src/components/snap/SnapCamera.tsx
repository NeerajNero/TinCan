"use client";

import { Flashlight, Images, Sun, SwitchCamera, Timer, TimerOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { LookOverlay, LookStrip, useLookSwipe } from "@/components/snap/SnapLooks";
import { Portal, Z } from "@/components/ui/Portal";
import { Pressable } from "@/components/ui/Pressable";
import { useNow } from "@/hooks/useNow";
import { useVisible } from "@/hooks/useVisible";
import { cn } from "@/lib/cn";
import { cameraFailure, createCamera, hasTorch, setTorch, streamFacing, type CameraFacing, type CameraFailure } from "@/lib/media/camera";
import { lookById, type Look, type LookId } from "@/lib/media/filters";
import { captureFrame, SNAP_ASPECT } from "@/lib/media/frame";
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
  /** The unfiltered frame and when the shutter was pressed (with the self-timer: the press, not the capture). */
  onShot: (frame: HTMLCanvasElement, pressedAt: number) => void;
  onFail: (reason: CameraFailure) => void;
  onGallery: () => void;
}

/**
 * The live 3:4 camera (loaded lazily by `SnapCapture`). The stream runs only
 * while this is mounted and the app is visible; the effect's cleanup releases
 * it on hide, on switching sides and on unmount (a photo taken, the screen left).
 */
export function SnapCamera({ looks, look, onLook, facing, onFacing, timer, onTimer, deadline, onShot, onFail, onGallery }: SnapCameraProps) {
  const [camera] = useState(() => createCamera());
  const video = useRef<HTMLVideoElement>(null);
  const visible = useVisible();
  const [ready, setReady] = useState(false);
  const [mirrored, setMirrored] = useState(facing === "user");
  const [torch, setTorchState] = useState<"none" | "off" | "on">("none");
  const [screenLight, setScreenLight] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [lit, setLit] = useState(false);
  /** Bumped to abandon a running self-timer. */
  const run = useRef(0);
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  }, [onFail]);
  const swipe = useLookSwipe({ looks, value: look, onChange: onLook });
  const current = lookById(look);

  function cancel() {
    run.current++;
    setCount(null);
    setLit(false);
  }

  useEffect(() => {
    if (!visible) return;
    let live = true;
    camera
      .start(facing)
      .then((stream) => {
        if (!stream || !live) return;
        setMirrored(streamFacing(stream, facing) === "user");
        // Another app took the camera, or it was unplugged (our own stop() doesn't fire this).
        stream.getVideoTracks()[0]?.addEventListener("ended", () => live && fail.current("busy"));
        if (video.current) video.current.srcObject = stream;
      })
      .catch((err: unknown) => {
        if (live) fail.current(cameraFailure(err));
      });
    return () => {
      live = false;
      camera.stop();
      cancel();
      setReady(false);
      setTorchState("none");
    };
  }, [camera, facing, visible]);

  function playing() {
    const stream = video.current?.srcObject;
    if (!(stream instanceof MediaStream) || !stream.active) return;
    setReady(true);
    setTorchState(hasTorch(stream) ? "off" : "none");
  }

  async function shoot() {
    if (count !== null || lit) {
      cancel();
      return;
    }
    const pressedAt = Date.now();
    const mine = ++run.current;
    for (let s: number = timer; s > 0; s--) {
      setCount(s);
      await sleep(1000);
      if (run.current !== mine) return;
    }
    setCount(null);
    if (mirrored && screenLight) {
      setLit(true);
      await sleep(SCREEN_LIGHT_MS);
      if (run.current !== mine) return;
      setLit(false);
    }
    const frame = video.current && captureFrame(video.current, mirrored);
    if (frame) onShot(frame, pressedAt);
  }

  async function toggleTorch() {
    const stream = video.current?.srcObject;
    if (!(stream instanceof MediaStream)) return;
    const on = torch !== "on";
    if (await setTorch(stream, on)) setTorchState(on ? "on" : "off");
  }

  const busy = count !== null || lit;
  return (
    <div className="flex w-full flex-col items-center gap-3">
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
        {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-muted">Starting the camera…</p>}
        {count !== null && (
          <p role="status" className="absolute inset-0 grid place-items-center font-heading text-8xl font-semibold text-white tabular-nums [text-shadow:0_2px_16px_rgba(0,0,0,0.6)]">
            {count}
          </p>
        )}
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

      <LookStrip looks={looks} value={look} onChange={onLook} />

      <div className="grid w-full max-w-xs grid-cols-3 items-center justify-items-center">
        <Pressable onClick={onGallery} disabled={busy} aria-label="Choose from gallery" className="tap grid size-12 place-items-center rounded-full bg-surface-2 disabled:opacity-50">
          <Images size={22} aria-hidden />
        </Pressable>
        <Pressable onClick={() => void shoot()} disabled={!ready} aria-label={busy ? "Cancel the photo" : "Take the snap"} className="grid size-[72px] place-items-center rounded-full border-4 border-accent disabled:opacity-50">
          <span className={cn("bg-accent transition-all", busy ? "size-7 rounded-lg" : "size-14 rounded-full")} aria-hidden />
        </Pressable>
        <Pressable onClick={() => onFacing(facing === "user" ? "environment" : "user")} disabled={busy} aria-label={facing === "user" ? "Switch to the back camera" : "Switch to the front camera"} className="tap grid size-12 place-items-center rounded-full bg-surface-2 disabled:opacity-50">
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

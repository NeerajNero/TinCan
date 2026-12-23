"use client";

import { Camera, Images, RefreshCw, SwitchCamera } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import type { SelfTimer } from "@/components/snap/SnapCamera";
import { LookOverlay, LookStrip, useLookSwipe } from "@/components/snap/SnapLooks";
import { useToast } from "@/components/toast/ToastProvider";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { Input } from "@/components/ui/Input";
import { uploadToCloudinary } from "@/lib/cloudinary";
import { postSnap } from "@/lib/db/snaps";
import { haptic } from "@/lib/haptics";
import { CAMERA_FAILURE_TEXT, type CameraFacing, type CameraFailure } from "@/lib/media/camera";
import { compressImage } from "@/lib/media/compress";
import { availableLooks, lookById, supportsCanvasFilter, type LookId } from "@/lib/media/filters";
import { photoFrame, renderSnap } from "@/lib/media/frame";
import { SNAP_CAPTION_MAX, snapTiming } from "@/lib/snap";
import { errorMessage } from "@/lib/swallow";
import type { SnapEntryDoc } from "@/lib/types";

const SnapCamera = dynamic(() => import("@/components/snap/SnapCamera").then((mod) => mod.SnapCamera), {
  ssr: false,
  loading: () => (
    <div className="flex justify-center">
      <div className="snap-picture animate-pulse rounded-[20px] bg-surface-2" aria-hidden />
    </div>
  ),
});

interface OutgoingSnap {
  uid: string;
  today: string;
  file: File;
  caption: string;
  timing: { onTime: boolean; later: boolean };
  onProgress: (fraction: number) => void;
}
export type SendSnap = (snap: OutgoingSnap) => Promise<SnapEntryDoc>;

/** Compress → signed upload to tincan/snaps → the entry and the day's summary. */
const uploadSnap: SendSnap = async ({ uid, today, file, caption, timing, onProgress }) => {
  const { blob, w, h } = await compressImage(file);
  const up = await uploadToCloudinary(blob, { kind: "image", folder: "snaps", onProgress });
  return postSnap(uid, today, { url: up.url, publicId: up.publicId, variants: up.variants, w: up.w ?? w, h: up.h ?? h }, caption, timing);
};

interface SnapCaptureProps {
  today: string;
  uid: string;
  friendName: string;
  friendPosted: boolean;
  /** A photo taken before this (ms) is `onTime`; null = always `later`. */
  deadline: number | null;
  onPosted: (entry: SnapEntryDoc) => void;
  /** When the photo waiting to be posted was taken (shutter press or pick); null again on Retake. */
  onTaken?: (at: number | null) => void;
  /** Tests only: replaces the upload. */
  send?: SendSnap;
}

/** A photo waiting to be posted: the unfiltered frame, the picked file it came from (if any) and when it was taken. */
interface Shot {
  frame: HTMLCanvasElement;
  file: File | null;
  at: number;
}

/**
 * Taking today's snap, shared by the Home takeover and /snap: the live camera
 * with looks (or, when it can't start, the reason plus the phone's own camera),
 * the gallery, then the photo with its look still changeable, Retake, a
 * 60-char caption and Post. The friend's snap stays a blurred placeholder here
 * (never fetched).
 */
export function SnapCapture({ today, uid, friendName, friendPosted, deadline, onPosted, onTaken, send = uploadSnap }: SnapCaptureProps) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [timer, setTimer] = useState<SelfTimer>(0);
  const [looks] = useState(() => availableLooks(supportsCanvasFilter()));
  const [look, setLook] = useState<LookId>("original");
  const [failure, setFailure] = useState<CameraFailure | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [caption, setCaption] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();

  function take(next: Shot | null) {
    setShot(next);
    setError(null);
    onTaken?.(next?.at ?? null);
  }

  async function pick(input: HTMLInputElement) {
    const at = Date.now();
    const file = input.files?.[0];
    input.value = "";
    if (!file?.type.startsWith("image/")) return;
    try {
      take({ frame: await photoFrame(file), file, at });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function post() {
    if (!shot || progress !== null) return;
    setError(null);
    setProgress(0);
    try {
      // A picked photo left as it is goes up from its own file, not a re-encoded copy.
      const file = shot.file && look === "original" ? shot.file : await renderSnap(shot.frame, lookById(look));
      const timing = snapTiming(deadline, shot.at);
      const entry = await send({ uid, today, file, caption, timing, onProgress: setProgress });
      haptic("success");
      toast({ key: "snap", emoji: "📸", title: timing.onTime ? "Snap posted!" : "Posted (a little later)", body: friendPosted ? `${friendName}'s is unlocked` : `Now waiting for ${friendName}`, vibrate: false });
      onPosted(entry);
    } catch (err) {
      haptic("error");
      setError(errorMessage(err, "Couldn't post the snap. Try again?"));
    } finally {
      setProgress(null);
    }
  }

  function flipPhoneCamera() {
    setFacing((f) => (f === "environment" ? "user" : "environment"));
    // After the render that updates the input's `capture`.
    setTimeout(() => cameraInput.current?.click(), 0);
  }

  const openGallery = () => galleryInput.current?.click();
  const phoneCamera = (reason: string) => (
    <Card className="flex flex-col items-center gap-3 py-6 text-center">
      <p className="text-sm text-muted">{reason}</p>
      <Button onClick={() => cameraInput.current?.click()} className="px-8 py-4 text-lg">
        <Camera size={22} aria-hidden />
        Open camera
      </Button>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="soft" onClick={flipPhoneCamera} className="px-4 py-2 text-sm">
          <SwitchCamera size={16} aria-hidden />
          {facing === "environment" ? "Flip to selfie" : "Back camera"}
        </Button>
        <Button variant="soft" onClick={openGallery} className="px-4 py-2 text-sm">
          <Images size={16} aria-hidden />
          Choose from gallery
        </Button>
        {failure !== null && failure !== "unsupported" && (
          <Button variant="ghost" onClick={() => setFailure(null)} className="px-4 py-2 text-sm">
            <RefreshCw size={16} aria-hidden />
            Try the live camera again
          </Button>
        )}
      </div>
    </Card>
  );

  return (
    <div className="flex flex-col gap-3">
      <input ref={cameraInput} type="file" accept="image/*" capture={facing} hidden data-snap-input="camera" onChange={(e) => void pick(e.currentTarget)} />
      <input ref={galleryInput} type="file" accept="image/*" hidden data-snap-input="gallery" onChange={(e) => void pick(e.currentTarget)} />

      {shot ? (
        <div className="flex flex-col items-center gap-3">
          <ShotPicture shot={shot} looks={looks} look={look} onLook={setLook} locked={progress !== null} />
          <LookStrip looks={looks} value={look} onChange={setLook} disabled={progress !== null} />
          <Input value={caption} onChange={(e) => setCaption(e.target.value.slice(0, SNAP_CAPTION_MAX))} placeholder="Caption (optional)" aria-label="Caption" maxLength={SNAP_CAPTION_MAX} />
          <div className="flex w-full items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => take(null)} disabled={progress !== null} className="px-4 py-2 text-sm">
              <RefreshCw size={16} aria-hidden />
              Retake
            </Button>
            <Button onClick={() => void post()} disabled={progress !== null} className="px-6">
              {progress !== null ? `Posting ${Math.round(progress * 100)}%` : "Post"}
            </Button>
          </div>
        </div>
      ) : failure ? (
        phoneCamera(CAMERA_FAILURE_TEXT[failure])
      ) : (
        <ErrorBoundary fallback={phoneCamera("The live camera didn't load.")}>
          <SnapCamera looks={looks} look={look} onLook={setLook} facing={facing} onFacing={setFacing} timer={timer} onTimer={setTimer} deadline={deadline} onShot={(frame, at) => take({ frame, file: null, at })} onFail={setFailure} onGallery={openGallery} />
        </ErrorBoundary>
      )}
      {error && (
        <p role="alert" className="text-center text-sm text-red-500">
          {error}
        </p>
      )}

      <Card className="flex items-center gap-3 py-3">
        <BlurredSnap />
        <p className="min-w-0 flex-1 text-sm text-muted">{friendPosted ? `${friendName} has posted · post yours to see it` : `${friendName} hasn't posted yet`}</p>
      </Card>
    </div>
  );
}

/** The taken photo with the look laid over it, exactly as `renderSnap` will save it. */
function ShotPicture({ shot, looks, look, onLook, locked }: { shot: Shot; looks: ReturnType<typeof availableLooks>; look: LookId; onLook: (id: LookId) => void; locked: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const swipe = useLookSwipe({ looks, value: look, onChange: onLook });
  const { frame } = shot;
  const aspect = frame.width / frame.height;
  const current = lookById(look);
  useEffect(() => {
    canvas.current?.getContext("2d")?.drawImage(frame, 0, 0);
  }, [frame]);
  return (
    <div className="snap-picture relative touch-pan-y overflow-hidden rounded-[20px] bg-surface-2 select-none [--snap-chrome:28rem]" style={{ "--snap-aspect": aspect } as React.CSSProperties} {...(locked ? {} : swipe)}>
      <canvas ref={canvas} width={frame.width} height={frame.height} role="img" aria-label="Your snap" className="absolute inset-0 size-full" style={{ filter: current.css }} />
      <LookOverlay look={current} aspect={aspect} />
    </div>
  );
}

export function BlurredSnap() {
  return (
    <span className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-surface-2" aria-hidden>
      <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,var(--accent),transparent_60%),radial-gradient(circle_at_70%_70%,var(--accent-soft),transparent_60%)] opacity-70 blur-md" />
      <span className="relative text-2xl">👀</span>
    </span>
  );
}

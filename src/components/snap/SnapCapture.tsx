"use client";

import { Camera, Images, RefreshCw, Sparkles, SwitchCamera } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useRef, useState } from "react";

import { EditedPhoto } from "@/components/snap/EditedPhoto";
import type { SelfTimer } from "@/components/snap/SnapCamera";
import { LookStrip, useLookSwipe } from "@/components/snap/SnapLooks";
import { Swatches } from "@/components/snap/Swatches";
import { useToast } from "@/components/toast/ToastProvider";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { Input } from "@/components/ui/Input";
import { useCloseRequest } from "@/hooks/useCloseRequest";
import { useNow } from "@/hooks/useNow";
import { uploadToCloudinary } from "@/lib/cloudinary";
import { cn } from "@/lib/cn";
import { postSnap } from "@/lib/db/snaps";
import { haptic } from "@/lib/haptics";
import { CAMERA_FAILURE_TEXT, type CameraFacing, type CameraFailure } from "@/lib/media/camera";
import { flatten, nextCorner, selfieBox, type Picture } from "@/lib/media/compose";
import { compressImage } from "@/lib/media/compress";
import { EDIT_COLORS, type Edits } from "@/lib/media/edits";
import { availableLooks, lookById, supportsCanvasFilter, type LookId } from "@/lib/media/filters";
import { photoFrame, renderSnap } from "@/lib/media/frame";
import { paintEdits, type Art } from "@/lib/media/paintEdits";
import type { SnapMode } from "@/lib/media/snapSet";
import { formatCountdown, SNAP_CAPTION_MAX, snapTiming, snapWindowLeftMs } from "@/lib/snap";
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

const SnapEditor = dynamic(() => import("@/components/snap/SnapEditor").then((mod) => mod.SnapEditor), { ssr: false });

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
  /** Offer Booth and Both sides by the live picture. The daily snap doesn't yet. */
  modes?: boolean;
  /** The test card in More: no friend, no "posted". */
  trial?: boolean;
  /** Tests and the test card: replaces the upload. */
  send?: SendSnap;
}

/** A photo waiting to be posted: the unfiltered picture, the picked file it came from (if any), when it was taken, and what was put on it. */
interface Shot {
  picture: Picture;
  file: File | null;
  at: number;
  edits: Edits;
  art: Art | null;
}

/** The finished picture. A picked photo left as it is goes up from its own file, not a re-encoded copy. */
async function finishedFile({ file, edits, art }: Shot, { frame, look }: ReturnType<typeof flatten>): Promise<File> {
  if (!edits.length) return file && look.id === "original" ? file : renderSnap(frame, look);
  if (!art) throw new Error("Couldn't add your stickers and text. Try again?"); // never without them
  return renderSnap(frame, look, (ctx, w) => paintEdits(ctx, w, edits, art));
}

/**
 * Taking today's snap, shared by the Home takeover and /snap: the live camera
 * with looks (or, when it can't start, the reason plus the phone's own camera),
 * the gallery, then the photo with its look still changeable, the editor
 * (stickers, text, pen), Retake, a 60-char caption and Post. The friend's snap stays a blurred placeholder here
 * (never fetched).
 */
export function SnapCapture({ today, uid, friendName, friendPosted, deadline, onPosted, onTaken, modes = false, trial = false, send = uploadSnap }: SnapCaptureProps) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [timer, setTimer] = useState<SelfTimer>(0);
  const [looks] = useState(() => availableLooks(supportsCanvasFilter()));
  const [look, setLook] = useState<LookId>("original");
  const [mode, setMode] = useState<SnapMode>("photo");
  /** What became of a set that didn't finish. */
  const [note, setNote] = useState<string | null>(null);
  const [failure, setFailure] = useState<CameraFailure | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [caption, setCaption] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  /** Retake was tapped with edits on the photo. */
  const [dropping, setDropping] = useState(false);
  const { toast } = useToast();
  const picture = shot?.picture;
  /** As it will be saved, before any edits. */
  const flat = useMemo(() => (picture ? flatten(picture, lookById(look)) : null), [picture, look]);

  function take(next: Shot | null) {
    setShot(next);
    setError(null);
    setDropping(false);
    onTaken?.(next?.at ?? null);
  }

  async function pick(input: HTMLInputElement) {
    const at = Date.now();
    const file = input.files?.[0];
    input.value = "";
    if (!file?.type.startsWith("image/")) return;
    try {
      take({ picture: { kind: "photo", frame: await photoFrame(file) }, file, at, edits: [], art: null });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function takeSet([first, ...rest]: HTMLCanvasElement[], at: number) {
    if (!first) return;
    const [selfie] = rest;
    const picture: Picture = rest.length > 1 ? { kind: "booth", photos: [first, ...rest], color: EDIT_COLORS[0].value } : selfie ? { kind: "both", back: first, selfie, corner: "top-left" } : { kind: "photo", frame: first };
    take({ picture, file: null, at, edits: [], art: null });
  }

  function retake() {
    if (progress !== null) return;
    if (shot?.edits.length && !dropping) setDropping(true);
    else {
      take(null);
      setNote(null);
    }
  }
  // Back goes to the camera, not off the page with the photo; while it asks, back keeps the photo.
  useCloseRequest(shot !== null && !editing, () => (dropping ? setDropping(false) : retake()));

  async function post() {
    if (!shot || !flat || progress !== null) return;
    setError(null);
    setProgress(0);
    try {
      const file = await finishedFile(shot, flat);
      const timing = snapTiming(deadline, shot.at);
      const entry = await send({ uid, today, file, caption, timing, onProgress: setProgress });
      haptic("success");
      if (!trial) toast({ key: "snap", emoji: "📸", title: timing.onTime ? "Snap posted!" : "Posted (a little later)", body: friendPosted ? `${friendName}'s is unlocked` : `Now waiting for ${friendName}`, vibrate: false });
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

      {note && (
        <p role="status" className="rounded-2xl bg-surface-2 px-4 py-2 text-center text-sm font-bold">
          {note}
        </p>
      )}
      {shot && flat ? (
        <div className="flex flex-col items-center gap-3">
          <ShotPicture shot={shot} flat={flat} looks={looks} look={look} onLook={setLook} onPicture={(next) => setShot({ ...shot, picture: next })} locked={progress !== null} />
          {shot.picture.kind === "booth" && <FrameColours picture={shot.picture} onPicture={(next) => setShot({ ...shot, picture: next })} locked={progress !== null} />}
          <LookStrip looks={looks} value={look} onChange={setLook} disabled={progress !== null} />
          <Button variant="soft" onClick={() => setEditing(true)} disabled={progress !== null} className="w-full px-4 py-2 text-sm">
            <Sparkles size={16} aria-hidden />
            Stickers, text and pen
          </Button>
          <Input value={caption} onChange={(e) => setCaption(e.target.value.slice(0, SNAP_CAPTION_MAX))} placeholder="Caption (optional)" aria-label="Caption" maxLength={SNAP_CAPTION_MAX} />
          {dropping ? (
            <div className="flex w-full items-center justify-between gap-2">
              <p role="alert" className="min-w-0 flex-1 text-sm font-bold">
                Drop what you added?
              </p>
              <Button variant="soft" onClick={() => setDropping(false)} className="px-4 py-2 text-sm">
                Keep it
              </Button>
              <Button onClick={retake} className="px-4 py-2 text-sm">
                Retake
              </Button>
            </div>
          ) : (
            <div className="flex w-full items-center justify-between gap-2">
              <Button variant="ghost" onClick={retake} disabled={progress !== null} className="px-4 py-2 text-sm">
                <RefreshCw size={16} aria-hidden />
                Retake
              </Button>
              <Button onClick={() => void post()} disabled={progress !== null} className="px-6">
                {progress !== null ? `Posting ${Math.round(progress * 100)}%` : trial ? "See the result" : "Post"}
              </Button>
            </div>
          )}
          {editing && (
            <ErrorBoundary fallback={<p className="text-center text-sm text-red-500">The editor didn&apos;t load. You can still post the photo.</p>}>
              <SnapEditor
                frame={flat.frame}
                look={flat.look}
                initial={shot.edits}
                status={<TakenStatus deadline={deadline} takenAt={shot.at} />}
                onDone={(edits, art) => {
                  setShot({ ...shot, edits, art });
                  setEditing(false);
                }}
                onCancel={() => setEditing(false)}
              />
            </ErrorBoundary>
          )}
        </div>
      ) : failure ? (
        phoneCamera(CAMERA_FAILURE_TEXT[failure])
      ) : (
        <ErrorBoundary fallback={phoneCamera("The live camera didn't load.")}>
          <SnapCamera looks={looks} look={look} onLook={setLook} facing={facing} onFacing={setFacing} timer={timer} onTimer={setTimer} deadline={deadline} mode={mode} onMode={modes ? setMode : null} onShot={takeSet} onNote={setNote} onFail={setFailure} onGallery={openGallery} />
        </ErrorBoundary>
      )}
      {error && (
        <p role="alert" className="text-center text-sm text-red-500">
          {error}
        </p>
      )}

      {!trial && (
        <Card className="flex items-center gap-3 py-3">
          <BlurredSnap />
          <p className="min-w-0 flex-1 text-sm text-muted">{friendPosted ? `${friendName} has posted · post yours to see it` : `${friendName} hasn't posted yet`}</p>
        </Card>
      )}
    </div>
  );
}

/** The taken photo with its look and edits, exactly as it will be saved. */
function ShotPicture({ shot, flat, looks, look, onLook, onPicture, locked }: { shot: Shot; flat: ReturnType<typeof flatten>; looks: ReturnType<typeof availableLooks>; look: LookId; onLook: (id: LookId) => void; onPicture: (next: Picture) => void; locked: boolean }) {
  const swipe = useLookSwipe({ looks, value: look, onChange: onLook });
  const { picture, edits, art } = shot;
  const { frame } = flat;
  const card = picture.kind === "both" ? selfieBox(frame.width, frame.height, picture.corner).card : null;
  return (
    <EditedPhoto
      frame={frame}
      look={flat.look}
      edits={edits}
      art={art}
      label="Your snap"
      className={cn("snap-picture touch-pan-y [--snap-chrome:28rem]", picture.kind === "booth" && "[--snap-extra:3.5rem]")}
      style={{ "--snap-aspect": frame.width / frame.height } as React.CSSProperties}
      {...(locked ? {} : swipe)}
    >
      {picture.kind === "both" && card && (
        <button
          type="button"
          aria-label="Move the selfie to the next corner"
          disabled={locked}
          onClick={() => onPicture({ ...picture, corner: nextCorner(picture.corner) })}
          className="absolute rounded-xl"
          style={{ left: `${(card.x / frame.width) * 100}%`, top: `${(card.y / frame.height) * 100}%`, width: `${(card.w / frame.width) * 100}%`, height: `${(card.h / frame.height) * 100}%` }}
        />
      )}
    </EditedPhoto>
  );
}

function FrameColours({ picture, onPicture, locked }: { picture: Extract<Picture, { kind: "booth" }>; onPicture: (next: Picture) => void; locked: boolean }) {
  return (
    <div inert={locked}>
      <Swatches name="Frame colour" value={picture.color} onChange={(color) => onPicture({ ...picture, color })} />
    </div>
  );
}

/** The countdown over the editor. The photo is already taken, so decorating it can't make it late. */
function TakenStatus({ deadline, takenAt }: { deadline: number | null; takenAt: number }) {
  const now = useNow(1000).getTime();
  if (deadline === null || !snapTiming(deadline, takenAt).onTime) return null;
  const left = snapWindowLeftMs(deadline, now);
  return (
    <>
      {left > 0 && <span className="block">{formatCountdown(left)}</span>}
      Taken in time
    </>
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

"use client";

import { Camera, Flashlight, SwitchCamera } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { useVisible } from "@/hooks/useVisible";
import { CAMERA_FAILURE_TEXT, cameraFailure, cameraPermission, createCamera, hasTorch, setTorch, streamFacing, type CameraFacing, type CameraFailure } from "@/lib/media/camera";

interface Live {
  stream: MediaStream;
  facing: CameraFacing;
}

/**
 * More → Camera check: does this phone's camera work inside Tincan? A live
 * picture, front / back, the real resolution, the flashlight, and one test
 * photo that stays in this component's memory (never uploaded or saved).
 */
export function CameraCheck() {
  const [camera] = useState(() => createCamera());
  const video = useRef<HTMLVideoElement>(null);
  const visible = useVisible();
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [live, setLive] = useState<Live | null>(null);
  const [failure, setFailure] = useState<CameraFailure | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [torch, setTorchState] = useState<"none" | "off" | "on">("none");
  const [permission, setPermission] = useState("checking…");
  const [photo, setPhoto] = useState<{ src: string; size: string } | null>(null);

  useEffect(() => {
    if (!visible) return;
    let current = true;
    camera
      .start(facing)
      .then((stream) => {
        if (!stream || !current) return;
        if (video.current) video.current.srcObject = stream;
        setFailure(null);
        setLive({ stream, facing: streamFacing(stream, facing) });
      })
      .catch((err: unknown) => current && setFailure(cameraFailure(err)))
      .finally(() => void cameraPermission().then((p) => current && setPermission(p)));
    return () => {
      current = false;
      camera.stop();
      setLive(null);
      setSize(null);
      setTorchState("none");
    };
  }, [camera, facing, visible]);

  function playing() {
    const v = video.current;
    if (!(v?.srcObject instanceof MediaStream)) return;
    setSize(`${v.videoWidth}×${v.videoHeight}`);
    setTorchState(hasTorch(v.srcObject) ? "off" : "none");
  }

  function takePhoto() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    setPhoto({ src: canvas.toDataURL("image/jpeg", 0.8), size: `${canvas.width}×${canvas.height}` });
  }

  async function toggleTorch() {
    if (!live) return;
    const on = torch !== "on";
    if (await setTorch(live.stream, on)) setTorchState(on ? "on" : "off");
  }

  const rows: Array<[string, string]> = [
    ["Permission", permission],
    ["Camera", failure ? CAMERA_FAILURE_TEXT[failure] : live ? (live.facing === "user" ? "front" : "back") : "starting…"],
    ["Resolution", size ?? "—"],
    ["Flashlight", size ? (torch === "none" ? "not available" : `available, ${torch}`) : "—"],
  ];

  return (
    <div className="flex flex-col gap-3">
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        onPlaying={playing}
        aria-label="Live camera"
        className="aspect-[3/4] max-h-[50dvh] w-full rounded-2xl bg-surface-2 object-contain"
        style={{ transform: live?.facing === "user" ? "scaleX(-1)" : undefined }}
      />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-bold text-muted">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button onClick={takePhoto} disabled={!size} className="px-4 py-2 text-sm">
          <Camera size={16} aria-hidden />
          Test photo
        </Button>
        <Button variant="soft" onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))} className="px-4 py-2 text-sm">
          <SwitchCamera size={16} aria-hidden />
          {facing === "user" ? "Back camera" : "Front camera"}
        </Button>
        {torch !== "none" && (
          <Button variant="soft" onClick={() => void toggleTorch()} aria-pressed={torch === "on"} className="px-4 py-2 text-sm">
            <Flashlight size={16} aria-hidden />
            Flashlight
          </Button>
        )}
      </div>
      {photo && (
        <figure className="flex flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
          <img src={photo.src} alt="Your test photo" className="max-h-[40dvh] self-start rounded-2xl" />
          <figcaption className="text-xs text-muted">Test photo, {photo.size}. Only shown here, never uploaded or saved.</figcaption>
        </figure>
      )}
    </div>
  );
}

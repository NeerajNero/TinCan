/**
 * The live camera (daily snap, More → Camera check): one stream at a time,
 * video only, with typed reasons when it can't start. Android refuses a
 * second camera while the first is open, so a new start always stops the old
 * stream first and waits for any start still in flight.
 */
export type CameraFacing = "environment" | "user";

/** Why there is no live picture. */
export type CameraFailure = "denied" | "none" | "busy" | "unsupported";

/** The part of `navigator.mediaDevices` used here, so tests can pass a fake. */
type Devices = Pick<MediaDevices, "getUserMedia">;

/** `getUserMedia` rejects with a DOMException whose name says why (older Chromes use the second spelling). */
export function cameraFailure(err: unknown): CameraFailure {
  switch ((err as { name?: unknown } | null)?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "none";
    case "TypeError":
    case "NotSupportedError":
      return "unsupported";
    default:
      return "busy"; // NotReadableError, AbortError: the camera exists but wouldn't open
  }
}

export const CAMERA_FAILURE_TEXT: Record<CameraFailure, string> = {
  denied: "Tincan isn't allowed to use the camera. You can allow it in your browser's site settings.",
  none: "No camera found on this device.",
  busy: "The camera didn't start. Another app may be using it.",
  unsupported: "This browser can't show a live camera here.",
};

/** Around 1440×1080 (a portrait phone delivers it turned, 1080×1440); `ideal`, so any camera still opens. */
export function cameraConstraints(facing: CameraFacing): MediaStreamConstraints {
  return { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1440 }, height: { ideal: 1080 } } };
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

export interface Camera {
  /** Open (or switch to) a camera. Resolves null when a later start / stop overtook it; rejects like getUserMedia. */
  start(facing: CameraFacing): Promise<MediaStream | null>;
  /** Release the camera, including one that is still opening. */
  stop(): void;
}

export function createCamera(devices: Devices | undefined = typeof navigator === "undefined" ? undefined : navigator.mediaDevices): Camera {
  let latest = 0;
  let current: MediaStream | null = null;
  let opening: Promise<unknown> = Promise.resolve();

  function stop() {
    latest++;
    stopTracks(current);
    current = null;
  }

  async function start(facing: CameraFacing): Promise<MediaStream | null> {
    stop();
    const mine = latest;
    if (!devices?.getUserMedia) throw new DOMException("No camera API", "NotSupportedError");
    const before = opening;
    const open = (async () => {
      await before;
      if (mine !== latest) return null;
      const stream = await devices.getUserMedia(cameraConstraints(facing));
      if (mine !== latest) {
        stopTracks(stream);
        return null;
      }
      current = stream;
      return stream;
    })();
    opening = open.catch(() => undefined);
    try {
      return await open;
    } catch (err) {
      if (mine !== latest) return null;
      throw err;
    }
  }

  return { start, stop };
}

/** The camera that actually opened: a laptop asked for the back one gives its only camera, often without saying which. */
export function streamFacing(stream: MediaStream, asked: CameraFacing): CameraFacing {
  const facing = stream.getVideoTracks()[0]?.getSettings().facingMode;
  return facing === "user" || facing === "environment" ? facing : asked;
}

/** True only when the device reports a flashlight on this camera (ask once the picture is playing). */
export function hasTorch(stream: MediaStream): boolean {
  const track = stream.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
  return caps?.torch === true;
}

/** Switch the flashlight; false when the camera refused. */
export async function setTorch(stream: MediaStream, on: boolean): Promise<boolean> {
  try {
    await stream.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/** "granted" / "denied" / "prompt", or "unknown" where the browser won't say. */
export async function cameraPermission(): Promise<PermissionState | "unknown"> {
  try {
    return (await navigator.permissions.query({ name: "camera" as PermissionName })).state;
  } catch {
    return "unknown";
  }
}

/**
 * One press of the shutter, as a sequence: a photo, the booth's four, or the
 * back camera and then a selfie ("both"). The camera and the screen are handed
 * in, so `pnpm test` can run whole sets, stopped or failing at any point.
 */
import { CAMERA_FAILURES, type CameraFailure } from "@/lib/media/camera";

export type SnapMode = "photo" | "booth" | "both";

export const SNAP_MODES: readonly { id: SnapMode; name: string }[] = [
  { id: "photo", name: "Photo" },
  { id: "booth", name: "Booth" },
  { id: "both", name: "Both sides" },
];

const BOOTH_PHOTOS = 4;
const SET_COUNT = 3;
/** A front camera that says nothing for this long has failed. */
export const FRONT_CAMERA_MS = 8000;

/** Seconds counted down before each photo. The self-timer only stretches the first one. */
export function setPlan(mode: SnapMode, timer: number): number[] {
  if (mode === "photo") return [timer];
  if (mode === "both") return [timer, SET_COUNT];
  return [Math.max(timer, SET_COUNT), ...Array<number>(BOOTH_PHOTOS - 1).fill(SET_COUNT)];
}

/** Where a running set is: which photo comes next, and the number on screen (null while opening or taking). */
export interface SetStep {
  shot: number;
  of: number;
  count: number | null;
}

/** cancelled: the Cancel button; interrupted: app hidden or camera taken away; closed: the screen is gone. */
export type SetStop = "cancelled" | "interrupted" | "closed";

interface SetIo<T> {
  show: (step: SetStep) => void;
  /** Switch to the front camera; resolves once its picture is running, rejects with a CameraFailure. */
  openFront: () => Promise<void>;
  /** Just before each photo (the white screen that lights a selfie). */
  light: () => Promise<void>;
  capture: () => T | null;
}

export interface SetResult<T> {
  photos: T[];
  ended: "done" | SetStop | CameraFailure;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isEnd = (why: unknown): why is SetStop | CameraFailure => why === "cancelled" || why === "interrupted" || why === "closed" || CAMERA_FAILURES.includes(why as CameraFailure);

/** Run a set. Abort `signal` with a SetStop to end it at once; the photos taken so far come back either way. */
export async function takeSet<T>(mode: SnapMode, timer: number, io: SetIo<T>, signal: AbortSignal): Promise<SetResult<T>> {
  const photos: T[] = [];
  const stopped = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  stopped.catch(() => undefined);
  const until = <R>(step: Promise<R>) => Promise.race([stopped, step]);
  const plan = setPlan(mode, timer);
  try {
    for (const [shot, seconds] of plan.entries()) {
      const at = { shot, of: plan.length };
      if (mode === "both" && shot === 1) {
        io.show({ ...at, count: null });
        await until(Promise.race([io.openFront(), wait(FRONT_CAMERA_MS).then(() => Promise.reject("busy" satisfies CameraFailure))]));
      }
      for (let count = seconds; count > 0; count--) {
        io.show({ ...at, count });
        await until(wait(1000));
      }
      io.show({ ...at, count: null });
      await until(io.light());
      const photo = io.capture();
      if (!photo) throw "busy" satisfies CameraFailure;
      photos.push(photo);
    }
    return { photos, ended: "done" };
  } catch (why) {
    return { photos, ended: isEnd(why) ? why : "busy" };
  }
}

const NO_SELFIE: Record<CameraFailure, string> = {
  denied: "Tincan isn't allowed to use the front camera, so this is just the back photo.",
  none: "No front camera found, so this is just the back photo.",
  busy: "The front camera didn't start, so this is just the back photo.",
  unsupported: "The front camera can't be opened here, so this is just the back photo.",
};

/** What comes of a set: all its photos, the back photo on its own, or nothing; and what to tell the person. */
export function setOutcome<T>(mode: SnapMode, { photos, ended }: SetResult<T>): { keep: T[]; note: string | null } {
  if (ended === "done") return { keep: photos, note: null };
  if (ended === "closed") return { keep: [], note: null };
  const back = mode === "both" ? photos.slice(0, 1) : [];
  if (back.length) return { keep: back, note: ended === "cancelled" ? null : ended === "interrupted" ? "The selfie was interrupted, so this is just the back photo." : NO_SELFIE[ended] };
  if (mode === "photo" || ended === "cancelled") return { keep: [], note: null };
  return { keep: [], note: "The set was interrupted, so nothing was kept. Start again when you're ready." };
}

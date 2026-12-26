import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRONT_CAMERA_MS, setOutcome, setPlan, takeSet, type SetStep, type SetStop, type SnapMode } from "@/lib/media/snapSet";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function run(mode: SnapMode, timer = 0, over: { openFront?: () => Promise<void>; capture?: () => string | null } = {}) {
  const steps: string[] = [];
  const log = { taken: [] as number[] };
  const start = Date.now();
  const stop = new AbortController();
  let n = 0;
  const done = takeSet<string>(
    mode,
    timer,
    {
      show: ({ shot, of, count }: SetStep) => steps.push(`${shot + 1}/${of}:${count ?? "-"}`),
      openFront: over.openFront ?? (() => Promise.resolve()),
      light: () => Promise.resolve(),
      capture:
        over.capture ??
        (() => {
          log.taken.push((Date.now() - start) / 1000);
          return `p${++n}`;
        }),
    },
    stop.signal,
  );
  return { steps, taken: log.taken, stop: (why: SetStop) => stop.abort(why), done };
}

describe("a set of photos", () => {
  it("plans each mode; the self-timer only stretches the first count", () => {
    expect(setPlan("photo", 0)).toEqual([0]);
    expect(setPlan("photo", 10)).toEqual([10]);
    expect(setPlan("booth", 0)).toEqual([3, 3, 3, 3]);
    expect(setPlan("booth", 10)).toEqual([10, 3, 3, 3]);
    expect(setPlan("both", 0)).toEqual([0, 3]);
  });

  it("booth: 3-2-1 before each of four", async () => {
    const set = run("booth");
    await vi.advanceTimersByTimeAsync(12_000);
    const result = await set.done;
    expect(set.taken).toEqual([3, 6, 9, 12]);
    expect(set.steps.slice(0, 5)).toEqual(["1/4:3", "1/4:2", "1/4:1", "1/4:-", "2/4:3"]);
    expect(setOutcome("booth", result)).toEqual({ keep: ["p1", "p2", "p3", "p4"], note: null });
  });

  it("both sides: the back at once, then the selfie counts only once the front camera runs", async () => {
    const set = run("both", 0, { openFront: () => new Promise((open) => setTimeout(open, 2000)) });
    await vi.advanceTimersByTimeAsync(5000);
    expect(setOutcome("both", await set.done)).toEqual({ keep: ["p1", "p2"], note: null });
    expect(set.taken).toEqual([0, 5]);
  });

  it.each([
    ["cancelled", null],
    ["interrupted", /nothing was kept/],
    ["closed", null],
  ] as const)("a booth set %s partway keeps nothing and takes no more", async (why, note) => {
    const set = run("booth");
    await vi.advanceTimersByTimeAsync(7000);
    set.stop(why);
    const out = setOutcome("booth", await set.done);
    expect(out.keep).toEqual([]);
    if (note) expect(out.note).toMatch(note);
    else expect(out.note).toBeNull();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(set.taken).toEqual([3, 6]);
  });

  it.each([
    ["cancelled", null],
    ["interrupted", /interrupted/],
  ] as const)("both sides %s before the selfie keeps the back photo", async (why, note) => {
    const set = run("both");
    await vi.advanceTimersByTimeAsync(1000);
    set.stop(why);
    const out = setOutcome("both", await set.done);
    expect(out.keep).toEqual(["p1"]);
    if (note) expect(out.note).toMatch(note);
    else expect(out.note).toBeNull();
  });

  it("both sides stopped before the back photo has nothing to keep", async () => {
    const set = run("both", 10);
    await vi.advanceTimersByTimeAsync(4000);
    set.stop("interrupted");
    expect(setOutcome("both", await set.done)).toMatchObject({ keep: [], note: expect.stringMatching(/nothing was kept/) });
  });

  it.each(["denied", "none", "busy", "unsupported"] as const)("a front camera that is %s leaves the back photo and says why", async (why) => {
    const set = run("both", 0, { openFront: () => Promise.reject(why) });
    const out = setOutcome("both", await set.done);
    expect(out.keep).toEqual(["p1"]);
    expect(out.note).toMatch(/front camera.*just the back photo/i);
  });

  it("a front camera that never answers is given up on", async () => {
    const set = run("both", 0, { openFront: () => new Promise(() => undefined) });
    await vi.advanceTimersByTimeAsync(FRONT_CAMERA_MS);
    expect(await set.done).toEqual({ photos: ["p1"], ended: "busy" });
  });

  it("no frame, or anything unexpected, ends the set as a camera that didn't work", async () => {
    expect(await run("photo", 0, { capture: () => null }).done).toEqual({ photos: [], ended: "busy" });
    const broken = run("photo", 0, {
      capture: () => {
        throw new Error("boom");
      },
    });
    expect(setOutcome("photo", await broken.done)).toEqual({ keep: [], note: null });
  });
});

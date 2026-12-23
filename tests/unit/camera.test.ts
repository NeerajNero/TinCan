import { describe, expect, it, vi } from "vitest";

import { CAMERA_FAILURE_TEXT, cameraConstraints, cameraFailure, createCamera, hasTorch, setTorch, streamFacing } from "@/lib/media/camera";

function fakeStream(over: Partial<Record<"getSettings" | "getCapabilities" | "applyConstraints", unknown>> = {}) {
  const track = { stop: vi.fn(), getSettings: () => ({}), getCapabilities: () => ({}), applyConstraints: vi.fn().mockResolvedValue(undefined), ...over };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}
const named = (name: string) => Object.assign(new Error(name), { name });

describe("camera failures", () => {
  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "none"],
    ["OverconstrainedError", "none"],
    ["NotReadableError", "busy"],
    ["AbortError", "busy"],
    ["NotSupportedError", "unsupported"],
    ["TypeError", "unsupported"],
  ] as const)("%s → %s, with a readable reason", (name, reason) => {
    expect(cameraFailure(named(name))).toBe(reason);
    expect(CAMERA_FAILURE_TEXT[reason].length).toBeGreaterThan(10);
  });
  it("anything unexpected still gets a reason", () => {
    expect(cameraFailure(null)).toBe("busy");
    expect(cameraFailure("boom")).toBe("busy");
  });
  it("a browser without the camera API is unsupported", async () => {
    const err = await createCamera({} as MediaDevices).start("user").catch((e: unknown) => e);
    expect(cameraFailure(err)).toBe("unsupported");
  });
});

describe("camera streams", () => {
  it("asks for video only, from the chosen side", async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    expect(await createCamera({ getUserMedia }).start("user")).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith(cameraConstraints("user"));
    expect(cameraConstraints("user")).toMatchObject({ audio: false, video: { facingMode: { ideal: "user" } } });
  });
  it("switching stops the old stream before opening the next", async () => {
    const a = fakeStream();
    const b = fakeStream();
    const getUserMedia = vi.fn().mockResolvedValueOnce(a.stream).mockImplementationOnce(async () => {
      expect(a.track.stop).toHaveBeenCalledTimes(1);
      return b.stream;
    });
    const cam = createCamera({ getUserMedia });
    await cam.start("environment");
    expect(await cam.start("user")).toBe(b.stream);
    expect(b.track.stop).not.toHaveBeenCalled();
    cam.stop();
    expect(b.track.stop).toHaveBeenCalledTimes(1);
  });
  it("a start that resolves after stop (unmounted) is released, not returned", async () => {
    const a = fakeStream();
    let open: (s: MediaStream) => void = () => undefined;
    const cam = createCamera({ getUserMedia: () => new Promise((r) => (open = r)) });
    const started = cam.start("user");
    await Promise.resolve();
    await Promise.resolve();
    cam.stop();
    open(a.stream);
    expect(await started).toBeNull();
    expect(a.track.stop).toHaveBeenCalledTimes(1);
  });
  it("two quick starts never open two cameras at once; the last one wins", async () => {
    const a = fakeStream();
    const b = fakeStream();
    const opens: Array<(s: MediaStream) => void> = [];
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((r) => opens.push(r)));
    const cam = createCamera({ getUserMedia });
    const first = cam.start("environment");
    await vi.waitFor(() => expect(opens).toHaveLength(1));
    const second = cam.start("user");
    await new Promise((r) => setTimeout(r, 5));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    opens[0]!(a.stream);
    expect(await first).toBeNull();
    expect(a.track.stop).toHaveBeenCalled();
    await vi.waitFor(() => expect(opens).toHaveLength(2));
    opens[1]!(b.stream);
    expect(await second).toBe(b.stream);
  });
  it("a failed start doesn't block the next one", async () => {
    const { stream } = fakeStream();
    const cam = createCamera({ getUserMedia: vi.fn().mockRejectedValueOnce(named("NotReadableError")).mockResolvedValueOnce(stream) });
    await expect(cam.start("user")).rejects.toThrow("NotReadableError");
    expect(await cam.start("user")).toBe(stream);
  });
});

describe("what the opened camera can do", () => {
  it("reports the side it really opened, else the side asked for", () => {
    expect(streamFacing(fakeStream({ getSettings: () => ({ facingMode: "user" }) }).stream, "environment")).toBe("user");
    expect(streamFacing(fakeStream().stream, "environment")).toBe("environment");
  });
  it("offers a flashlight only when the device says so, and survives a refusal", async () => {
    expect(hasTorch(fakeStream().stream)).toBe(false);
    expect(hasTorch(fakeStream({ getCapabilities: undefined }).stream)).toBe(false);
    const lit = fakeStream({ getCapabilities: () => ({ torch: true }) });
    expect(hasTorch(lit.stream)).toBe(true);
    expect(await setTorch(lit.stream, true)).toBe(true);
    expect(lit.track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(await setTorch(fakeStream({ applyConstraints: () => Promise.reject(new Error("no")) }).stream, true)).toBe(false);
  });
});

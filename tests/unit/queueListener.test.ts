/**
 * The ping / invite queue against a fake RTDB SDK. The old hooks read the
 * queue once and attached their listener only if that read succeeded, so
 * opening without a connection left pings and invites dead until a reload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { watchQueue, type QueueItem } from "@/lib/queueListener";

interface Child {
  key: string;
  val: () => unknown;
  ref: string;
}
type OnValue = (snap: { forEach: (fn: (c: Child) => void) => void }) => void;

const fake = vi.hoisted(() => ({
  attached: [] as Array<{ cb: OnValue; cancel: (e: Error) => void }>,
  detached: 0,
  removed: [] as string[],
  removeFails: false,
}));
vi.mock("firebase/database", () => ({
  onValue: (_q: unknown, cb: OnValue, cancel: (e: Error) => void) => {
    fake.attached.push({ cb, cancel });
    return () => void (fake.detached += 1);
  },
  get: () => Promise.reject(new Error("Client is offline")),
  remove: (ref: string) => {
    fake.removed.push(ref);
    return fake.removeFails ? Promise.reject(new Error("offline")) : Promise.resolve();
  },
}));

const snap = (...keys: string[]) => ({ forEach: (fn: (c: Child) => void) => keys.forEach((key) => fn({ key, val: () => `v-${key}`, ref: key })) });
const queue = {} as Parameters<typeof watchQueue>[0];
const last = () => fake.attached[fake.attached.length - 1]!;

describe("watchQueue", () => {
  let batches: Array<{ keys: string[]; waiting: boolean }>;
  const onBatch = (items: QueueItem[], waiting: boolean) => void batches.push({ keys: items.map((i) => i.key), waiting });

  beforeEach(() => {
    vi.useFakeTimers();
    batches = [];
    Object.assign(fake, { attached: [], detached: 0, removed: [], removeFails: false });
  });
  afterEach(() => vi.useRealTimers());

  it("listens at once, so the first snapshot may come whenever the connection does", () => {
    watchQueue(queue, onBatch);
    expect(fake.attached).toHaveLength(1);
    expect(batches).toEqual([]);
    last().cb(snap("a", "b"));
    expect(batches).toEqual([{ keys: ["a", "b"], waiting: true }]);
    expect(fake.removed).toEqual(["a", "b"]);
  });

  it("hands every child over once, even while its delete hasn't gone through", async () => {
    fake.removeFails = true;
    watchQueue(queue, onBatch);
    last().cb(snap());
    last().cb(snap("a"));
    last().cb(snap("a", "b"));
    await Promise.resolve();
    expect(batches).toEqual([
      { keys: ["a"], waiting: false },
      { keys: ["b"], waiting: false },
    ]);
  });

  it("attaches again after a dropped connection, once per cancel", () => {
    watchQueue(queue, onBatch);
    last().cancel(new Error("Client is offline"));
    last().cancel(new Error("Client is offline"));
    vi.advanceTimersByTime(2000);
    expect(fake.attached).toHaveLength(2);
    last().cb(snap("a"));
    expect(batches).toEqual([{ keys: ["a"], waiting: true }]);
  });

  it("stays detached after a rules denial and after stopping", () => {
    watchQueue(queue, onBatch);
    last().cancel(Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" }));
    vi.advanceTimersByTime(60_000);
    expect(fake.attached).toHaveLength(1);

    const stop = watchQueue(queue, onBatch);
    last().cancel(new Error("Client is offline"));
    stop();
    vi.advanceTimersByTime(60_000);
    expect(fake.attached).toHaveLength(2);
  });
});

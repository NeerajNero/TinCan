/** Live trivia runs on server time: a phone whose clock is wrong still starts the round for both at the same moment. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { advanceLive, openLiveSession } from "@/lib/db/trivia";
import type { Database } from "@/lib/firebase/rt";
import { LIVE_COUNTDOWN_MS } from "@/lib/trivia";

const h = vi.hoisted(() => ({ node: null as Record<string, unknown> | null, offset: 0, NOW: { ".sv": "timestamp" } }));
vi.mock("@/lib/firebase/client", () => ({ getDb: () => ({}), getRtdb: () => ({}) }));
vi.mock("@/lib/firebase/rt", () => ({
  ref: (_db: unknown, path: string) => path,
  onValue: (path: string, cb: (snap: unknown) => void) => {
    const value = path === ".info/serverTimeOffset" ? h.offset : h.node;
    cb({ exists: () => value !== null, val: () => value });
    return () => undefined;
  },
  update: async () => undefined,
  remove: async () => undefined,
  serverTimestamp: () => h.NOW,
  runTransaction: async (_path: string, fn: (cur: unknown) => unknown) => {
    h.node = (fn(h.node) as Record<string, unknown> | undefined) ?? h.node;
  },
}));

const db = {} as Database;
beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

it("starts the round by the server's clock, not this phone's", () => {
  h.offset = -45_000; // this phone is 45 s fast
  h.node = { joined: { me: 1, sam: 2 } };
  openLiveSession("r1", "me", ["me", "sam"], () => undefined, db)();
  expect(h.node).toMatchObject({ qIndex: 0, qStartedAt: 1_000_000 - 45_000 + LIVE_COUNTDOWN_MS });
});

it("lets the server stamp each next question", async () => {
  h.node = { qIndex: 0, qStartedAt: 5 };
  await advanceLive("r1", 0, 10, db);
  expect(h.node).toMatchObject({ qIndex: 1, qStartedAt: h.NOW });
});

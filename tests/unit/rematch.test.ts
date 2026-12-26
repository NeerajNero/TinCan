/** Rematch: both people land in one new game, and the push goes to the other person with the right first mover. */
import { beforeEach, expect, it, vi } from "vitest";

import { rematch, type LiveGame } from "@/lib/db/games";

const h = vi.hoisted(() => ({ nodes: new Map<string, Record<string, unknown>>(), next: 0, notify: vi.fn() }));
vi.mock("@/lib/firebase/client", () => ({ getDb: () => ({}), getRtdb: () => ({}) }));
vi.mock("@/lib/notify", () => ({ notify: h.notify }));
vi.mock("@/lib/firebase/rt", () => ({
  ref: (_db: unknown, path: string) => ({ path }),
  push: () => ({ key: `new${(h.next += 1)}`, path: `games/new${h.next}` }),
  update: async (r: { path: string }, patch: object) => void h.nodes.set(r.path, { ...h.nodes.get(r.path), ...patch }),
  serverTimestamp: () => 0,
  runTransaction: async (r: { path: string }, fn: (c: unknown) => unknown) => {
    const next = fn(h.nodes.get(r.path) ?? null);
    if (next) h.nodes.set(r.path, next as Record<string, unknown>);
    return { committed: next !== undefined, snapshot: { val: () => h.nodes.get(r.path) ?? null } };
  },
}));

const game = { id: "g1", type: "tictactoe", state: "{}", players: { first: "me", second: "sam" }, status: "finished", open: true } as unknown as LiveGame;

beforeEach(() => {
  h.nodes.clear();
  h.notify.mockReset().mockResolvedValue(undefined);
  h.nodes.set("games/g1", { ...game });
});

it("puts both people in the same new game", async () => {
  const ids = await Promise.all([rematch(game, "me"), rematch(game, "sam")]);
  expect(ids[0]).toBe(ids[1]);
  expect([...h.nodes.keys()].filter((k) => k !== "games/g1")).toHaveLength(1);
  expect(h.nodes.get(`games/${ids[0]}`)).toMatchObject({ players: { first: "sam", second: "me" }, status: "active" });
  expect(h.notify).toHaveBeenCalledTimes(1);
});

it.each([
  ["me", "sam", "You move first."],
  ["sam", "me", "They move first."],
])("tells the other person when %s asks", async (asker, friend, line) => {
  await rematch(game, asker);
  expect(h.notify).toHaveBeenCalledWith("yourTurn", expect.objectContaining({ toUid: friend, body: expect.stringContaining(line) as string }));
});

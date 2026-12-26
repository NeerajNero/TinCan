/**
 * Saving a trivia round. In a live duel both phones submit in the same
 * moment; each used to go by what its listener last showed, so both thought
 * the other was still playing and the duel never reached the win record.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { submitAnswers, type TriviaRoundDoc } from "@/lib/db/trivia";
import type { Firestore } from "@/lib/firebase/fs";
import { completeAnswers, QUESTION_MS, ROUND_SIZE, totalScore, type TriviaAnswer } from "@/lib/trivia";

/** One document with Firestore's rule: a commit whose read went stale runs again. */
const store = vi.hoisted(() => ({ data: undefined as Record<string, unknown> | undefined, version: 0 }));
vi.mock("firebase/firestore", async (importActual) => ({
  ...(await importActual<typeof import("firebase/firestore")>()),
  doc: () => ({ path: "trivia/r1" }),
  serverTimestamp: () => "now",
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    for (;;) {
      const read = store.version;
      let patch: Record<string, unknown> = {};
      const result = await fn({
        get: () => Promise.resolve({ data: () => structuredClone(store.data), exists: () => Boolean(store.data) }),
        update: (_ref: unknown, p: Record<string, unknown>) => void (patch = p),
      });
      await Promise.resolve();
      if (store.version !== read) continue;
      store.version += 1;
      for (const [path, value] of Object.entries(patch)) {
        const [field, key] = path.split(".") as [string, string | undefined];
        if (key) (store.data![field] as Record<string, unknown>)[key] = value;
        else store.data![field] = value;
      }
      return result;
    }
  },
}));

const db = {} as Firestore;
const right = (n: number): TriviaAnswer[] => completeAnswers(Array.from({ length: n }, () => ({ choice: 0, ms: 0, correct: true })));
const round = () => store.data as unknown as TriviaRoundDoc;

describe("submitAnswers", () => {
  beforeEach(() => {
    store.version = 0;
    store.data = { players: ["me", "sam"], answers: {}, scores: {}, finishedAt: null, startedAt: null };
  });

  it("lets exactly one of two simultaneous submissions complete the round", async () => {
    const [mine, theirs] = await Promise.all([submitAnswers("r1", "me", right(7), db), submitAnswers("r1", "sam", right(5), db)]);
    const settled = [mine, theirs].filter((o) => o.theirScore !== null);
    expect(settled).toHaveLength(1);
    expect(settled[0]!.theirScore).toBe(mine.theirScore !== null ? totalScore(right(5)) : totalScore(right(7)));
    expect(round().finishedAt).toBe("now");
    expect(Object.keys(round().answers).sort()).toEqual(["me", "sam"]);
  });

  it("leaves the round open for whoever still has to play", async () => {
    expect((await submitAnswers("r1", "me", right(3), db)).theirScore).toBeNull();
    expect(round().finishedAt).toBeNull();
  });

  it("rejects when the round is gone", async () => {
    store.data = undefined;
    await expect(submitAnswers("r1", "me", right(3), db)).rejects.toThrow("round_gone");
  });
});

describe("completeAnswers", () => {
  it("fills the questions this phone missed with timeouts, so nothing undefined is saved", () => {
    const answers: TriviaAnswer[] = [];
    answers[5] = { choice: 2, ms: 900, correct: true };
    const full = completeAnswers(answers);
    expect(full).toHaveLength(ROUND_SIZE);
    expect(full[0]).toEqual({ choice: -1, ms: QUESTION_MS, correct: false });
    expect(full[5]).toEqual({ choice: 2, ms: 900, correct: true });
    expect(full.every((a) => a !== undefined)).toBe(true);
  });
});

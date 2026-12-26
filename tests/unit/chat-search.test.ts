/** Chat search's matching: what may be found, where the highlight falls, and the conversation around a result. */
import { describe, expect, it } from "vitest";

import { around, searchMessages, snippet } from "@/lib/chat/search";
import type { Message } from "@/lib/types";

const msg = (id: string, text: string, over: Partial<Message> = {}) => ({ id, text, senderId: "me", type: "text", deletedFor: [], deletedForEveryone: false, ...over }) as unknown as Message;
const ids = (list: Message[]) => list.map((m) => m.id);

describe("searchMessages", () => {
  it("ignores case and accents, and keeps newest first", () => {
    const list = [msg("b", "CAFÉ at six?"), msg("x", "nothing"), msg("a", "that cafe again")];
    expect(ids(searchMessages(list, " Cafe ", "me"))).toEqual(["b", "a"]);
    expect(ids(searchMessages(list, "café", "me"))).toEqual(["b", "a"]);
    expect(searchMessages(list, "c", "me")).toEqual([]);
  });
  it("never shows deleted, hidden, view-once or system lines, and finds captions", () => {
    const list = [
      msg("gone", "mango", { deletedForEveryone: true }),
      msg("hidden", "mango", { deletedFor: ["me"] }),
      msg("once", "mango", { type: "image", viewOnce: true }),
      msg("sys", "mango", { type: "system" }),
      msg("photo", "mango", { type: "image", deletedFor: ["sam"] }),
    ];
    expect(ids(searchMessages(list, "mango", "me"))).toEqual(["photo"]);
  });
});

describe("snippet", () => {
  it("keeps the original letters of the match, whatever they folded to", () => {
    expect(snippet("👋 Meet at the CAFÉ now", "cafe")).toEqual({ before: "👋 Meet at the ", match: "CAFÉ", after: " now" });
    expect(snippet("un cafe\u0301 noir", "cafe").after.endsWith(" noir")).toBe(true);
    expect(snippet("İstanbul", "ist").match).toBe("İst");
  });
  it("trims long messages around the match", () => {
    const s = snippet(`${"a".repeat(100)} mango ${"b".repeat(200)}`, "mango");
    expect(s.match).toBe("mango");
    expect(s.before).toMatch(/^…a{29} $/);
    expect(s.after).toMatch(/^ b{89}…$/);
  });
});

it("shows the conversation around a result, oldest first, without hidden messages", () => {
  const list = Array.from({ length: 30 }, (_, i) => msg(`m${i}`, "x", i === 11 ? { deletedFor: ["me"] } : {}));
  const near = ids(around(list, "m10", "me"));
  expect(near).toHaveLength(17);
  expect(near[0]).toBe("m19");
  expect(near.at(-1)).toBe("m2");
  expect(near).not.toContain("m11");
});

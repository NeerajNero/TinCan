import { describe, expect, it } from "vitest";

import { evaluate, repeatedLetters } from "@/lib/wordle";

describe("daily word repeated letters", () => {
  it("colours only as many copies as the answer holds", () => {
    expect(evaluate("lolly", "label")).toEqual(["correct", "absent", "present", "absent", "absent"]);
    expect(evaluate("speed", "crane")).toEqual(["absent", "absent", "present", "absent", "absent"]);
  });

  it("badges a repeated letter only once it has been found", () => {
    expect(repeatedLetters([], "apple")).toEqual({});
    expect(repeatedLetters(["crane"], "apple")).toEqual({});
    expect(repeatedLetters(["crane", "spoil"], "apple")).toEqual({ p: 2 });
    expect(repeatedLetters(["apple"], "apple")).toEqual({ p: 2 });
    expect(repeatedLetters(["mercy"], "mummy")).toEqual({ m: 3 });
  });

  it("ignores a letter doubled in the guess but single in the answer", () => {
    expect(repeatedLetters(["speed"], "crane")).toEqual({});
  });
});

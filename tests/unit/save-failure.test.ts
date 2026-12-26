import { describe, expect, it } from "vitest";

import { isUnhandledSaveFailure } from "@/lib/swallow";

describe("isUnhandledSaveFailure", () => {
  it("catches Firestore and Realtime Database refusals", () => {
    expect(isUnhandledSaveFailure(Object.assign(new Error("Missing permissions"), { code: "permission-denied" }))).toBe(true);
    expect(isUnhandledSaveFailure(new Error("maxretry"))).toBe(true);
  });
  it("leaves a blocked play() and other errors alone", () => {
    expect(isUnhandledSaveFailure(new DOMException("play() failed", "NotAllowedError"))).toBe(false);
    expect(isUnhandledSaveFailure(new Error("boom"))).toBe(false);
    expect(isUnhandledSaveFailure(undefined)).toBe(false);
  });
});

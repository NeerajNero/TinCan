import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({ adminAuth: vi.fn(), adminDb: vi.fn() }));

import { adminAuth } from "@/lib/firebase/admin";
import { errorResponse, guard } from "@/lib/server/guard";

const request = () => new Request("http://localhost/api/gate", { method: "POST", headers: { authorization: "Bearer token" } });

async function gateResponse() {
  const err: unknown = await guard(request(), "gate").then(
    () => null,
    (e: unknown) => e,
  );
  const res = errorResponse(err, "gate");
  return { status: res.status, body: (await res.json()) as unknown };
}

describe("guard", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("answers 500 server_misconfigured when Firebase Admin can't start", async () => {
    vi.mocked(adminAuth).mockImplementation(() => {
      throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid base64 JSON");
    });
    expect(await gateResponse()).toEqual({ status: 500, body: { error: "server_misconfigured" } });
  });

  it("answers 401 when the token itself is rejected", async () => {
    const verifyIdToken = vi.fn().mockRejectedValue(new Error("expired"));
    vi.mocked(adminAuth).mockReturnValue({ verifyIdToken } as unknown as ReturnType<typeof adminAuth>);
    expect(await gateResponse()).toEqual({ status: 401, body: { error: "unauthorized" } });
  });
});

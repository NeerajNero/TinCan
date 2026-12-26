import { notFound } from "next/navigation";

import { SnapHarness } from "@/components/dev/SnapHarness";

/**
 * Test-only page for `pnpm test:e2e`: the snap takeover with a fake upload (no
 * sign-in, no Firebase). Served only when the server runs with E2E_HARNESS=1;
 * a 404 everywhere else, including production.
 */
export default function Page() {
  if (process.env.E2E_HARNESS !== "1") notFound();
  return <SnapHarness />;
}

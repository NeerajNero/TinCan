import { notFound } from "next/navigation";

import { SnapHarness } from "@/components/dev/SnapHarness";

/**
 * Test-only page for `pnpm test:e2e`: the snap takeover and the Camera check
 * with a fake upload (no sign-in, no Firebase). Served only when the server
 * runs with E2E_HARNESS=1; a 404 everywhere else, including production.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ check?: string }> }) {
  if (process.env.E2E_HARNESS !== "1") notFound();
  return <SnapHarness check={(await searchParams).check === "1"} />;
}

import { notFound } from "next/navigation";

import { SnapHarness } from "@/components/dev/SnapHarness";

/**
 * Test-only page for `pnpm test:e2e`: the snap takeover with a fake upload (no
 * sign-in, no Firebase). Served only when the server runs with E2E_HARNESS=1;
 * a 404 everywhere else, including production.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ modes?: string; more?: string }> }) {
  if (process.env.E2E_HARNESS !== "1") notFound();
  const { modes, more } = await searchParams;
  return <SnapHarness modes={modes === "1"} more={more === "1"} />;
}

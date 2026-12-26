import { notFound } from "next/navigation";

import { ChatSearchHarness } from "@/components/dev/ChatSearchHarness";

/**
 * Test-only page for `pnpm test:e2e`: chat search over a made-up thread (no
 * sign-in, no Firebase). Served only when the server runs with E2E_HARNESS=1;
 * a 404 everywhere else, including production.
 */
export default function Page() {
  if (process.env.E2E_HARNESS !== "1") notFound();
  return <ChatSearchHarness />;
}

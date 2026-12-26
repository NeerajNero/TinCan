// @vitest-environment happy-dom
/** Plan's events: those that began before today stay until their last day, and none shows twice. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { useEvents } from "@/hooks/useEvents";

const h = vi.hoisted(() => ({ listeners: {} as Record<string, (snap: unknown) => void> }));
vi.mock("@/lib/db/events", () => ({ eventsQuery: () => "ahead", runningEventsQuery: () => "running" }));
vi.mock("@/lib/firebase/fs", () => ({
  onSnapshot: (q: string, cb: (snap: unknown) => void) => {
    h.listeners[q] = cb;
    return () => undefined;
  },
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const snap = (...events: Array<{ id: string; date: string; endDate?: string }>) => ({ docs: events.map(({ id, ...data }) => ({ id, data: () => data })) });

it("merges running events with those ahead", () => {
  let seen: ReturnType<typeof useEvents> | null = null;
  function Probe() {
    seen = useEvents("2026-11-10");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  const later = { id: "later", date: "2026-11-12", endDate: "2026-11-13" };
  act(() => h.listeners.ahead!(snap({ id: "exam", date: "2026-11-11" }, later)));
  expect(seen!.ready).toBe(false);
  act(() => h.listeners.running!(snap({ id: "busy", date: "2026-11-08", endDate: "2026-11-10" }, later)));
  expect(seen!.ready).toBe(true);
  expect(seen!.events.map((e) => e.id)).toEqual(["busy", "exam", "later"]);
  act(() => root.unmount());
});

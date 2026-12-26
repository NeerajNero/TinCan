"use client";

import { useEffect, useMemo, useState } from "react";

import { eventsQuery, runningEventsQuery } from "@/lib/db/events";
import { onSnapshot, type Query, type QueryDocumentSnapshot } from "@/lib/firebase/fs";
import type { EventDoc } from "@/lib/types";
import type { EventWithId } from "@/lib/upcoming";

const mapDoc = (d: QueryDocumentSnapshot<EventDoc>): EventWithId => ({ id: d.id, ...d.data() });

function useEventList(makeQuery: (today: string) => Query<EventDoc>, today: string): { events: EventWithId[]; ready: boolean } {
  const [events, setEvents] = useState<EventWithId[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const unsub = onSnapshot(makeQuery(today), (snap) => {
      setEvents(snap.docs.map(mapDoc));
      setReady(true);
    });
    return () => {
      unsub();
      setReady(false);
    };
  }, [makeQuery, today]);
  return { events, ready };
}

/** Events of several days that began before today and aren't over yet (≤ 50). */
export function useRunningEvents(today: string): { events: EventWithId[]; ready: boolean } {
  const { events, ready } = useEventList(runningEventsQuery, today);
  return useMemo(() => ({ events: events.filter((e) => e.date < today), ready }), [events, ready, today]);
}

/** Plan's agenda: the running events, then those from today on (≤ 50 each), attached only while a Plan screen is mounted. */
export function useEvents(today: string): { events: EventWithId[]; ready: boolean } {
  const running = useRunningEvents(today);
  const ahead = useEventList(eventsQuery, today);
  return useMemo(() => ({ events: [...running.events, ...ahead.events], ready: running.ready && ahead.ready }), [running, ahead.events, ahead.ready]);
}

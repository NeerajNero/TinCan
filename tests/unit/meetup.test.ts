import { describe, expect, it } from "vitest";

import { reminderTarget } from "@/lib/meetup";
import type { PairDoc } from "@/lib/types";

const TODAY = "2026-11-10";
const trips = [{ id: "t1", title: "Goa", place: "Goa", startDate: "2026-11-17", endDate: "2026-11-20" }];
const pair = (date: string | null) => ({ nextMeetup: date ? { date, label: "Meet", place: "" } : null, tripsSummary: trips }) as Pick<PairDoc, "nextMeetup" | "tripsSummary">;

describe("reminderTarget", () => {
  it("uses the next meetup while it is today or ahead", () => {
    expect(reminderTarget(pair("2026-11-11"), TODAY)?.source).toBe("meetup");
    expect(reminderTarget(pair(TODAY), TODAY)?.source).toBe("meetup");
  });
  it("falls through to the trip once the meetup has passed, or without one", () => {
    expect(reminderTarget(pair("2026-11-01"), TODAY)).toMatchObject({ source: "trip", date: "2026-11-17" });
    expect(reminderTarget(pair(null), TODAY)?.source).toBe("trip");
  });
});

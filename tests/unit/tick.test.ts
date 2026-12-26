/**
 * `GET /api/tick` against an in-memory Firestore: what must hold when a push
 * fails, when two pings overlap and when one job breaks.
 */
import { Timestamp } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ db: null as unknown, push: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => {
  const empty = { get: async () => ({ val: () => null }) };
  return { adminDb: () => h.db, adminRtdb: () => ({ ref: () => ({ ...empty, orderByChild: () => ({ equalTo: () => empty }) }) }) };
});
vi.mock("@/lib/server/rulesDrift", () => ({ liveRulesStatus: vi.fn() }));
vi.mock("@/lib/server/cloudinary", () => ({ destroyAsset: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/server/push", async () => {
  const db = () => h.db as FakeDb;
  return {
    sendPushTo: h.push,
    pairUids: async () => ["me", "sam"],
    loadUser: async (uid: string) => db().docs.get(`users/${uid}`) ?? {},
    postSystemMessageAdmin: async (senderId: string, kind: string, text: string) => (await db().collection("messages").add({ senderId, kind, text })).id,
  };
});

import { GET } from "@/app/api/tick/route";

import { FakeDb } from "./fakeAdminDb";

let db: FakeDb;
const tick = async (query = "") => {
  const res = await GET(new Request(`http://localhost/api/tick${query}`, { headers: { "x-tick-secret": "s3cret" } }));
  return { status: res.status, body: (await res.json()) as { ok?: boolean; failed: string[]; jobs?: Record<string, number> } };
};
const pushes = (type: string) => h.push.mock.calls.filter(([, t]) => t === type).map(([to]) => to as string);
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-11-10T12:00:00Z");
  vi.stubEnv("TICK_SECRET", "s3cret");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  h.push.mockReset().mockResolvedValue({ sent: 1, failed: 0, pruned: 0, note: {} });
  db = new FakeDb();
  h.db = db;
  db.docs.set("pair/main", { uids: ["me", "sam"], roomTz: "UTC", snap: { todayKey: "2026-11-10", todayAt: Date.parse("2026-11-10T21:00:00Z") } });
  db.docs.set("users/me", { nickname: "Me" });
  db.docs.set("users/sam", { nickname: "Sam" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const schedule = (id: string, sendAt: string) => db.docs.set(`scheduled/${id}`, { senderId: "me", text: `text ${id}`, sendAt: Timestamp.fromDate(new Date(sendAt)), sentAt: null, messageId: null });

describe("scheduled messages", () => {
  it("delivers a due message once, though its push fails and the tick comes round again", async () => {
    schedule("a", "2026-11-10T11:55:00Z");
    schedule("later", "2026-11-10T13:00:00Z");
    h.push.mockRejectedValue(new Error("FCM is down"));
    expect((await tick()).status).toBe(200);
    await tick();
    expect(db.ids("messages")).toHaveLength(1);
    expect(db.docs.get("scheduled/a")).toMatchObject({ messageId: db.ids("messages")[0] });
    expect(db.docs.get("scheduled/later")!.sentAt).toBeNull();
    expect(pushes("scheduled")).toEqual(["sam"]);
  });

  it("delivers once when two ticks overlap", async () => {
    schedule("a", "2026-11-10T11:55:00Z");
    await Promise.all([tick(), tick()]);
    expect(db.ids("messages")).toHaveLength(1);
    expect(pushes("scheduled")).toEqual(["sam"]);
  });

  it("writes and claims nothing on a dry run", async () => {
    at("2026-11-10T20:05:00Z");
    schedule("a", "2026-11-10T11:55:00Z");
    const before = db.docs.size;
    expect((await tick("?dry=1")).status).toBe(200);
    expect(db.docs.size).toBe(before);
    expect(db.docs.get("scheduled/a")!.sentAt).toBeNull();
    expect(h.push.mock.calls.every(([, , opts]) => (opts as { dryRun?: boolean }).dryRun === true)).toBe(true);
  });
});

describe("once-a-day jobs", () => {
  beforeEach(() => at("2026-11-10T20:05:00Z")); // the daily-question nudge

  it("nudges each person once when two ticks overlap", async () => {
    await Promise.all([tick(), tick()]);
    expect(pushes("daily-nudge").sort()).toEqual(["me", "sam"]);
  });

  it("still reaches the second person when the first push fails, and doesn't repeat", async () => {
    h.push.mockRejectedValueOnce(new Error("FCM is down"));
    await tick();
    await tick();
    expect(pushes("daily-nudge").sort()).toEqual(["me", "sam"]);
  });

  it("tries again on the next tick when it failed before sending anything", async () => {
    db.failOn = "dailyQuestions/2026-11-10";
    expect((await tick()).body.failed).toEqual(["daily-nudge"]);
    expect(pushes("daily-nudge")).toEqual([]);
    db.failOn = null;
    await tick();
    expect(pushes("daily-nudge").sort()).toEqual(["me", "sam"]);
  });
});

it("runs the later jobs when an earlier one fails, and answers 500 with job names only", async () => {
  at("2026-11-10T20:05:00Z");
  db.failOn = "scheduled";
  const { status, body } = await tick();
  expect(status).toBe(500);
  expect(body).toMatchObject({ ok: false, failed: ["scheduled"] });
  expect(pushes("daily-nudge").sort()).toEqual(["me", "sam"]);
});

it("sweeps on past old snap days that keep a saved photo", async () => {
  const day = (i: number) => new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10);
  for (let i = 0; i < 25; i += 1) {
    db.docs.set(`snaps/${day(i)}`, { dateKey: day(i) });
    db.docs.set(`snaps/${day(i)}/entries/me`, { savedToMemories: i < 20 });
  }
  at("2026-11-10T03:05:00Z");
  await tick();
  expect(db.ids("snaps")).toHaveLength(25); // the oldest twenty are all saved
  at("2026-11-11T03:05:00Z");
  await tick();
  expect(db.ids("snaps").sort()).toEqual(Array.from({ length: 20 }, (_, i) => day(i)));
});

it("reminds about a trip a week ahead though an old meetup date is still set", async () => {
  Object.assign(db.docs.get("pair/main")!, { nextMeetup: { date: "2026-10-01", label: "Old", place: "" }, tripsSummary: [{ id: "t", title: "Goa", place: "", startDate: "2026-11-17", endDate: "2026-11-18" }] });
  at("2026-11-10T09:05:00Z");
  await tick();
  expect(pushes("meetup").sort()).toEqual(["me", "sam"]);
});

it("moves Home's countdown on when the event it showed is over", async () => {
  const event = (over: object) => ({ title: "Exam", who: "both", note: "", countdown: true, createdBy: "me", createdAt: null, ...over });
  Object.assign(db.docs.get("pair/main")!, { nextCountdown: { id: "old", title: "Old", date: "2026-11-08", who: "both" } });
  db.docs.set("events/old", event({ date: "2026-11-08" }));
  db.docs.set("events/quiet", event({ date: "2026-11-11", countdown: false }));
  db.docs.set("events/next", event({ date: "2026-11-14" }));
  at("2026-11-10T03:05:00Z");
  await tick();
  expect(db.docs.get("pair/main")!.nextCountdown).toMatchObject({ id: "next", date: "2026-11-14" });
});

describe("event reminders", () => {
  const event = (id: string, over: object) => db.docs.set(`events/${id}`, { title: "Exam", emoji: "📚", date: "2026-11-11", who: "both", note: "", countdown: false, createdBy: "me", createdAt: Timestamp.fromDate(new Date("2026-11-01T00:00:00Z")), ...over });

  it("goes out once, to whoever the event is for, at its own moment", async () => {
    event("eve", { remind: "eve", who: "sam", time: "09:30" });
    event("quiet", {});
    at("2026-11-10T17:59:00Z");
    await tick();
    expect(pushes("event-reminder")).toEqual([]);
    at("2026-11-10T18:10:00Z");
    await tick();
    await tick();
    expect(pushes("event-reminder")).toEqual(["sam"]);
    expect(h.push.mock.calls.find(([, t]) => t === "event-reminder")![2]).toMatchObject({ payload: { title: "📚 Exam", body: "Tomorrow at 09:30" } });
  });

  it("reminds again when the event moves, and never for one added after the moment", async () => {
    event("hour", { date: "2026-11-10", time: "13:00", remind: "hour" });
    event("late", { date: "2026-11-10", time: "13:00", remind: "hour", createdAt: Timestamp.fromDate(new Date("2026-11-10T12:05:00Z")) });
    at("2026-11-10T12:10:00Z");
    await tick();
    expect(pushes("event-reminder")).toEqual(["me", "sam"]);
    event("hour", { date: "2026-11-10", time: "15:00", remind: "hour" });
    at("2026-11-10T14:00:00Z");
    await tick();
    expect(pushes("event-reminder")).toHaveLength(4);
  });
});

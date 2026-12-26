import { format } from "date-fns";
import { fromZonedTime } from "date-fns-tz";
import { Timestamp } from "firebase-admin/firestore";
import { NextResponse } from "next/server";


import { relationshipFor } from "@/content/relationships";
import { isOwnerEmail } from "@/lib/allowlist";
import { questionFor } from "@/lib/daily";
import { addDays, dateKeyIn, dateKeyToLocalDate, daysBetween, minutesIntoDayIn, roomDateKey } from "@/lib/dates";
import { digestPush, type DigestInput } from "@/lib/digest";
import { adminDb, adminRtdb } from "@/lib/firebase/admin";
import { INBOX_KEEP } from "@/lib/inbox";
import { reminderTarget } from "@/lib/meetup";
import { todaysMilestones, verifyDueIn, yearsLine } from "@/lib/milestones";
import { noteExpired } from "@/lib/notes";
import { statFrom } from "@/lib/pet";
import { favouritePing, recapLine } from "@/lib/recap";
import { rulesInSync, rulesStatusLine } from "@/lib/rulesVersion";
import { destroyAsset } from "@/lib/server/cloudinary";
import { secretMatches } from "@/lib/server/guard";
import { loadUser, pairUids, postSystemMessageAdmin, sendPushTo, type SendResult, type UserDocLite } from "@/lib/server/push";
import { liveRulesStatus } from "@/lib/server/rulesDrift";
import { claimRun, deliverOne, releaseRun } from "@/lib/server/tickJobs";
import { pickSnapMinute, SNAP_RETENTION_DAYS, SNAP_WINDOW_MS } from "@/lib/snap";
import { swallow } from "@/lib/swallow";
import { DEFAULT_DIGEST_HOUR, EVENT_BOTH, type EventDoc, type MilestoneDoc, type PairDoc } from "@/lib/types";
import { countdownSummaryFrom, EVENTS_PAGE, reminderLine, reminderMoment } from "@/lib/upcoming";

export const dynamic = "force-dynamic";

/** Time-of-day jobs fire when now is inside [target, target + 15 min) in ROOM_TZ. */
const WINDOW_MIN = 15;
const DAILY_NUDGE_AT = 20 * 60;
const STREAK_RISK_AT = 21 * 60;
const REMINDERS_AT = 9 * 60;
/** Rules drift check: after the 09:00 reminders, once a day. */
const RULES_CHECK_AT = 9 * 60 + 30;
/** Daily snap: the minute is drawn from 00:05 on (the first tick after it), the sweep and note expiry run at 03:00. */
const SNAP_SCHEDULE_FROM = 5;
const HOUSEKEEPING_AT = 3 * 60;
const CAPSULE_LOOKBACK_MS = 48 * 60 * 60 * 1000;

interface Action {
  job: string;
  key: string;
  detail: string;
  result?: SendResult | { note: string };
}

interface Ctx {
  now: Date;
  dry: boolean;
  today: string;
  roomTz: string;
  uids: string[];
  names: Record<string, string>;
  users: Record<string, UserDocLite>;
  actions: Action[];
  /** Pushes and chat lines attempted so far, so `once` knows whether a failed job already reached anyone. */
  sends: number;
}

/** Midnight at the start of `dateKey` in `tz`, as a Firestore timestamp. */
const dayStart = (dateKey: string, tz: string) => Timestamp.fromDate(fromZonedTime(`${dateKey}T00:00:00`, tz));

function inWindow(minutes: number, target: number) {
  return minutes >= target && minutes < target + WINDOW_MIN;
}

/**
 * Run a job once per key. `tickLog/{key}` is claimed before the body, so two
 * overlapping ticks can't both send. A body that fails before sending anything
 * gives the claim back for the next tick; after a send the claim stays, since
 * a repeat would reach people twice. A dry run only looks.
 */
async function once(ctx: Ctx, job: string, key: string, body: () => Promise<string>) {
  const db = adminDb();
  if (ctx.dry) {
    if (!(await db.doc(`tickLog/${key}`).get()).exists) ctx.actions.push({ job, key, detail: await body() });
    return;
  }
  if (!(await claimRun(db, key))) return;
  const before = ctx.sends;
  try {
    ctx.actions.push({ job, key, detail: await body() });
  } catch (err) {
    if (ctx.sends === before) await releaseRun(db, key).catch(swallow);
    throw err;
  }
}

const friendOf = (ctx: Ctx, uid: string) => ctx.uids.find((u) => u !== uid) ?? uid;

async function push(ctx: Ctx, toUid: string, type: Parameters<typeof sendPushTo>[1], payload?: { title?: string; body?: string; data?: Record<string, string> }) {
  const from = friendOf(ctx, toUid);
  if (!ctx.dry) ctx.sends += 1;
  // One person's failed push must not cost the other theirs, nor the rest of the job.
  const result = await sendPushTo(toUid, type, { senderName: ctx.names[from] ?? "Your friend", payload, dryRun: ctx.dry }).catch((err: unknown) => {
    console.error(`[api/tick] push ${type}`, err);
    return { note: "push failed" };
  });
  ctx.actions.push({ job: type, key: `${type}:${toUid}`, detail: `push → ${ctx.names[toUid] ?? toUid}`, result });
}

/** A system line in the chat from inside a job (live runs only). */
async function chatLine(ctx: Ctx, ...args: Parameters<typeof postSystemMessageAdmin>) {
  ctx.sends += 1;
  await postSystemMessageAdmin(...args);
}

/* ── jobs ──────────────────────────────────────────────────────────────── */

async function deliverScheduled(ctx: Ctx) {
  const db = adminDb();
  const snap = await db.collection("scheduled").where("sentAt", "==", null).limit(100).get();
  const due = snap.docs.filter((d) => (d.data().sendAt as Timestamp).toMillis() <= ctx.now.getTime());
  for (const d of due) {
    if (ctx.dry) {
      const { senderId, text } = d.data() as { senderId: string; text: string };
      ctx.actions.push({ job: "scheduled", key: d.id, detail: `deliver "${text.slice(0, 40)}" from ${ctx.names[senderId] ?? senderId}` });
      await push(ctx, friendOf(ctx, senderId), "scheduled", { body: text });
      continue;
    }
    // Message and stamp commit together, so neither a failed push nor an overlapping tick can deliver it again.
    const sent = await deliverOne(db, d.ref, ctx.now.getTime());
    if (!sent) continue;
    ctx.actions.push({ job: "scheduled", key: d.id, detail: `delivered as message ${sent.messageId}` });
    await push(ctx, friendOf(ctx, sent.senderId), "scheduled", { body: sent.text, data: { messageId: sent.messageId } });
  }
}

async function dailyNudge(ctx: Ctx, minutes: number) {
  if (!inWindow(minutes, DAILY_NUDGE_AT)) return;
  await once(ctx, "daily-nudge", `daily-nudge-${ctx.today}`, async () => {
    const answers = ((await adminDb().doc(`dailyQuestions/${ctx.today}`).get()).data()?.answers ?? {}) as Record<string, unknown>;
    const missing = ctx.uids.filter((u) => !answers[u]);
    for (const uid of missing) await push(ctx, uid, "daily-nudge", { body: `“${questionFor(ctx.today).slice(0, 90)}”` });
    return missing.length ? `nudged ${missing.map((u) => ctx.names[u] ?? u).join(", ")}` : "both answered";
  });
}

async function streakRisk(ctx: Ctx, minutes: number, pair: PairDoc) {
  if (!inWindow(minutes, STREAK_RISK_AT)) return;
  await once(ctx, "streak-risk", `streak-risk-${ctx.today}`, async () => {
    const checkins = ((await adminDb().doc(`checkins/${ctx.today}`).get()).data() ?? {}) as Record<string, boolean>;
    const present = ctx.uids.filter((u) => checkins[u]);
    const [who] = present;
    if (present.length !== 1 || who === undefined) return `checked in: ${present.length}, nothing to do`;
    const other = friendOf(ctx, who);
    const count = pair.streak?.count ?? 0;
    const shielded = (pair.streak?.shields ?? 0) > 0;
    const keep = shielded ? `Your ${count}-day streak 🔥 — a shield will cover tonight, but say hi anyway?` : `Open Tincan today to keep your ${count}-day streak 🔥`;
    await push(ctx, other, "streak-risk", { body: count > 0 ? keep : `Open Tincan today — ${ctx.names[who] ?? "they"} already did` });
    return `warned ${ctx.names[other] ?? other}`;
  });
}

async function capsulesUnlocked(ctx: Ctx) {
  const db = adminDb();
  const snap = await db.collection("capsules").where("unlockAt", "<=", Timestamp.fromDate(ctx.now)).orderBy("unlockAt", "desc").limit(20).get();
  for (const d of snap.docs) {
    const data = d.data() as { title?: string; unlockAt: Timestamp; authorId: string };
    if (ctx.now.getTime() - data.unlockAt.toMillis() > CAPSULE_LOOKBACK_MS) continue;
    await once(ctx, "capsule-unlocked", `capsule-${d.id}`, async () => {
      for (const uid of ctx.uids) await push(ctx, uid, "capsule-unlocked", { body: `“${data.title ?? "A capsule"}” is ready to open` });
      if (!ctx.dry) await chatLine(ctx, data.authorId, "capsule-unlock", `⏳ A time capsule unlocked: “${data.title ?? "untitled"}”`);
      return `unlocked “${data.title ?? d.id}”`;
    });
  }
}

async function reminders(ctx: Ctx, minutes: number, pair: PairDoc) {
  if (!inWindow(minutes, REMINDERS_AT)) return;
  await once(ctx, "reminders", `reminders-${ctx.today}`, async () => {
    const notes: string[] = [];
    const milestones = await adminDb().collection("milestones").limit(100).get();
    const [, mm, dd] = ctx.today.split("-");
    for (const d of milestones.docs) {
      const m = d.data() as Partial<MilestoneDoc>;
      if (!m.date) continue;
      const hit = m.repeatYearly ? m.date.slice(5) === `${mm}-${dd}` : m.date === ctx.today;
      if (!hit) continue;
      for (const uid of ctx.uids) await push(ctx, uid, "milestone", { title: `${m.emoji ?? "🎉"} ${m.title ?? "Milestone"}`, body: "It's today!" });
      notes.push(`milestone “${m.title}”`);
    }
    // The next meetup while it is ahead, else the nearest upcoming trip.
    const target = reminderTarget(pair, ctx.today);
    if (target) {
      const days = daysBetween(ctx.today, target.date);
      if (days === 7 || days === 1) {
        const where = [target.label, target.place].filter(Boolean).join(" · ");
        for (const uid of ctx.uids) await push(ctx, uid, "meetup", { title: days === 1 ? "Meetup tomorrow ✈️" : "Meetup in a week ✈️", body: where || "Get ready!" });
        notes.push(`${target.source === "trip" ? "trip" : "meetup"} in ${days} day(s)`);
      }
    }
    return notes.length ? notes.join("; ") : "nothing today";
  });
}

/** How long after its moment a reminder may still go out, for a cron run that came late. */
const EVENT_REMINDER_LATE_MS = 45 * 60 * 1000;

/** Every tick: events of today and tomorrow whose own reminder has come due → whoever the event is for, once per moment (a moved event reminds again). */
async function eventReminders(ctx: Ctx) {
  const snap = await adminDb().collection("events").where("date", ">=", ctx.today).where("date", "<=", addDays(ctx.today, 1)).orderBy("date").limit(EVENTS_PAGE).get();
  for (const d of snap.docs) {
    const ev = d.data() as EventDoc;
    const moment = reminderMoment(ev);
    if (!moment) continue;
    const due = fromZonedTime(`${moment.date}T${moment.time}:00`, ctx.roomTz).getTime();
    const late = ctx.now.getTime() - due;
    // An event added after its reminder's moment has nothing left to remind about.
    if (late < 0 || late >= EVENT_REMINDER_LATE_MS || (ev.createdAt?.toMillis() ?? 0) > due) continue;
    const key = `event-reminder-${d.id}-${moment.date}-${moment.time.replace(":", "")}`;
    await once(ctx, "event-reminder", key, async () => {
      const to = ev.who === EVENT_BOTH ? ctx.uids : ctx.uids.filter((u) => u === ev.who);
      for (const uid of to) await push(ctx, uid, "event-reminder", { title: `${ev.emoji || "📅"} ${ev.title}`, body: reminderLine(ev, ctx.today), data: { tag: key } });
      return `reminded ${to.length} about an event`;
    });
  }
}

const VERIFY_AHEAD_DAYS = 7;

/** 09:00 ROOM_TZ: a milestone still marked `verify` exactly 7 days out → both get "is this date right?" linking to its editor. */
async function verifyDates(ctx: Ctx, minutes: number) {
  if (!inWindow(minutes, REMINDERS_AT)) return;
  await once(ctx, "verify-date", `verify-date-${ctx.today}`, async () => {
    const snap = await adminDb().collection("milestones").limit(100).get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Partial<MilestoneDoc>) })).filter((m): m is typeof m & { date: string } => typeof m.date === "string");
    const due = verifyDueIn(rows.map((m) => ({ ...m, repeatYearly: Boolean(m.repeatYearly) })), ctx.today, VERIFY_AHEAD_DAYS);
    for (const m of due) {
      const when = format(dateKeyToLocalDate(m.nextDate), "d MMM");
      for (const uid of ctx.uids) await push(ctx, uid, "milestone", { title: "Is this date right?", body: `${m.emoji ?? "🎉"} ${m.title ?? "Milestone"} is in ${VERIFY_AHEAD_DAYS} days — is ${when} right? Tap to check`, data: { url: `/memories/milestones?edit=${m.id}` } });
    }
    return due.length ? `asked about ${due.map((m) => m.title).join(", ")}` : "nothing to verify";
  });
}

const ABANDON_MS = 7 * 24 * 60 * 60 * 1000;

const FINISHED_LISTED_MS = 6 * 60 * 60 * 1000;

/** Finished games leave the Play list after six hours; games nobody has touched for a week end with no winner. */
async function abandonStaleGames(ctx: Ctx) {
  const snap = await adminRtdb().ref("games").orderByChild("open").equalTo(true).get();
  const games = (snap.val() ?? {}) as Record<string, { type?: string; lastMoveAt?: number; status?: string; finishedAt?: number }>;
  for (const [id, g] of Object.entries(games)) {
    if (g.status === "finished") {
      if (ctx.now.getTime() - (g.finishedAt ?? g.lastMoveAt ?? 0) < FINISHED_LISTED_MS) continue;
      ctx.actions.push({ job: "close-game", key: id, detail: `${g.type ?? "game"} finished, unlisting` });
      if (!ctx.dry) await closeGame(id, { open: false });
      continue;
    }
    const last = g.lastMoveAt ?? 0;
    if (ctx.now.getTime() - last < ABANDON_MS) continue;
    ctx.actions.push({ job: "abandon-game", key: id, detail: `${g.type ?? "game"} (${g.status ?? "?"}) idle since ${new Date(last).toISOString()}` });
    if (!ctx.dry) await closeGame(id, { status: "finished", open: false, endReason: "abandoned", winnerId: null });
  }
  // Pictionary keeps its own open index; a round nobody touched for a week is called off, a finished one unlisted,
  // and the canvas node beside it (`pictionaryStrokes/{id}`) dropped either way.
  const pict = await adminRtdb().ref("pictionary").orderByChild("open").equalTo(true).get();
  const rounds = (pict.val() ?? {}) as Record<string, { status?: string; createdAt?: number; roundStartedAt?: number; solvedAt?: number }>;
  for (const [id, g] of Object.entries(rounds)) {
    const last = Math.max(g.createdAt ?? 0, g.roundStartedAt ?? 0, g.solvedAt ?? 0);
    const over = g.status === "finished" || g.status === "declined";
    if (ctx.now.getTime() - last < (over ? FINISHED_LISTED_MS : ABANDON_MS)) continue;
    ctx.actions.push({ job: over ? "close-game" : "abandon-game", key: id, detail: `pictionary (${g.status ?? "?"}) idle since ${new Date(last).toISOString()}` });
    if (ctx.dry) continue;
    await adminRtdb().ref(`pictionary/${id}`).update(over ? { open: false } : { status: "declined", open: false });
    await adminRtdb().ref(`pictionaryStrokes/${id}`).remove();
  }
}

/** Unlist or abandon a game and drop its owner-only subtree (Hangman words, Battleship fleets), which nothing needs afterwards. */
async function closeGame(id: string, patch: Record<string, unknown>) {
  await adminRtdb().ref(`games/${id}`).update(patch);
  await adminRtdb().ref(`gamePrivate/${id}`).remove();
  await adminRtdb().ref(`gameReactions/${id}`).remove();
}

const PET_MIN_PER_POINT = 14.4;
const PET_WARN_MS = 2 * 60 * 60 * 1000;

/** Once a day: when hunger would hit zero within two hours, push both (petHungry toggle) and leave a chat line. */
async function petHunger(ctx: Ctx, pair: PairDoc) {
  const pet = pair.pet;
  if (!pet) {
    ctx.actions.push({ job: "pet-hungry", key: "none", detail: "no pet yet", result: { note: "skipped" } });
    return;
  }
  const emptyAt = pet.hungerAt + 100 * PET_MIN_PER_POINT * 60_000;
  if (emptyAt - ctx.now.getTime() > PET_WARN_MS) return;
  await once(ctx, "pet-hungry", `pet-hungry-${ctx.today}`, async () => {
    for (const uid of ctx.uids) await push(ctx, uid, "petHungry", { title: `${pet.name} is hungry 🍽️`, body: emptyAt <= ctx.now.getTime() ? `${pet.name}'s bowl has been empty for a while` : `${pet.name} runs out of food in under 2 hours` });
    const [first] = ctx.uids;
    if (!ctx.dry && first !== undefined) await chatLine(ctx, first, "pet-hungry", `🍽️ ${pet.name} is getting hungry — someone feed them?`, { pet: pet.name });
    return `warned about ${pet.name}`;
  });
}

type OpenGame = { status?: string; createdBy?: string; turn?: "first" | "second"; players?: { first: string; second: string } };

/** The RTDB open-games index, once per tick (shared by the digest and the stale-game sweep). */
async function openGames(): Promise<Record<string, OpenGame>> {
  const snap = await adminRtdb().ref("games").orderByChild("open").equalTo(true).get();
  return (snap.val() ?? {}) as Record<string, OpenGame>;
}

/**
 * Morning digest: at each person's chosen hour in their own tz (15-min window,
 * once per person per local day), one push listing only what exists.
 */
async function morningDigest(ctx: Ctx, pair: PairDoc) {
  const db = adminDb();
  let games: Record<string, OpenGame> | null = null;
  for (const uid of ctx.uids) {
    const user = ctx.users[uid];
    const digest = user?.notif?.digest;
    if (!user || digest?.enabled !== true || user.notif?.enabled !== true) continue;
    const tz = user.tz || ctx.roomTz;
    const minutes = minutesIntoDayIn(tz, ctx.now);
    if (!inWindow(minutes, (digest.hour ?? DEFAULT_DIGEST_HOUR) * 60)) continue;
    const localDay = dateKeyIn(tz, ctx.now);
    await once(ctx, "digest", `digest-${uid}-${localDay}`, async () => {
      const friend = friendOf(ctx, uid);
      games ??= await openGames();
      let yourTurn = 0;
      let invites = 0;
      for (const g of Object.values(games)) {
        if (g.status === "invited" && g.createdBy !== uid) invites += 1;
        if (g.status === "active" && g.players && g.turn && g.players[g.turn] === uid) yourTurn += 1;
      }
      const [jar, daily, capsules, unread] = await Promise.all([
        db.collection("jar").where("forUid", "==", uid).where("drawnAt", "==", null).limit(10).get(),
        db.doc(`dailyQuestions/${ctx.today}`).get(),
        db.collection("capsules").where("unlockAt", ">=", dayStart(ctx.today, ctx.roomTz)).where("unlockAt", "<", dayStart(addDays(ctx.today, 1), ctx.roomTz)).limit(10).get(),
        db.collection("messages").where("senderId", "==", friend).where("readAt", "==", null).count().get(),
      ]);
      // Today's snap minute (plus its two minutes) has passed and this person hasn't posted: one read, only then.
      const snapDue = pair.snap?.todayKey === ctx.today && ctx.now.getTime() >= pair.snap.todayAt + SNAP_WINDOW_MS;
      const snapWaiting = snapDue ? !((await db.doc(`snaps/${ctx.today}`).get()).data()?.posted as Record<string, boolean> | undefined)?.[uid] : false;
      const preset = relationshipFor(pair.relationship);
      const input: DigestInput = {
        yourTurn,
        invites,
        jarNotes: jar.size,
        dailyUnanswered: !(daily.data()?.answers as Record<string, unknown> | undefined)?.[uid],
        pet: pair.pet ? { name: pair.pet.name, food: statFrom(pair.pet.hungerAt, ctx.now.getTime()), joy: statFrom(pair.pet.happyAt, ctx.now.getTime()) } : null,
        capsulesToday: capsules.size,
        milestonesToday: todaysMilestones(pair.milestonesSummary, pair.friendsSince, ctx.today, preset).map((m) => (m.derived && m.years !== null ? yearsLine(m.years, preset.pairNoun) : m.title)),
        unread: unread.data().count,
        snapWaiting,
      };
      const note = digestPush(ctx.names[uid] ?? "you", input);
      if (!note) return "nothing to say";
      await push(ctx, uid, "digest", note);
      return `digest → ${ctx.names[uid] ?? uid}: ${note.body}`;
    });
  }
}

/**
 * 09:30 ROOM_TZ, once a day: read the version markers out of the live
 * Firestore and RTDB rules and compare them with the version this deployment
 * was built from (see lib/rulesVersion). On a mismatch the owner (first
 * allowlisted email, else the first uid) gets one push under the master
 * switch only; a dry run reports the comparison without sending.
 */
async function rulesDrift(ctx: Ctx, minutes: number) {
  if (!inWindow(minutes, RULES_CHECK_AT)) return;
  await once(ctx, "rules-drift", `rules-drift-${ctx.today}`, async () => {
    const status = await liveRulesStatus();
    const line = rulesStatusLine(status);
    if (rulesInSync(status)) return `rules in sync: ${line}`;
    const owner = ctx.uids.find((u) => isOwnerEmail(ctx.users[u]?.email)) ?? ctx.uids[0];
    if (owner !== undefined) await push(ctx, owner, "rules-drift", { body: `CI deploy failed or hasn't run · ${line}` });
    return `rules drift: ${line}`;
  });
}

/* ── daily snap (phase 27) ─────────────────────────────────────────────── */

/**
 * From 00:05 ROOM_TZ, the first tick of a day with no minute yet picks one
 * uniformly in [09:00, 22:00) (or in what's left of that range when the tick
 * runs late) and writes `pair/main.snap.todayKey / todayAt`. Once per day.
 */
async function snapSchedule(ctx: Ctx, minutes: number, pair: PairDoc) {
  if (minutes < SNAP_SCHEDULE_FROM || pair.snap?.todayKey === ctx.today) return;
  await once(ctx, "snap-schedule", `snap-schedule-${ctx.today}`, async () => {
    const minute = pickSnapMinute(Math.random(), minutes + 1);
    if (minute === null) return "too late in the day, no snap today";
    const todayAt = fromZonedTime(`${ctx.today}T00:00:00`, ctx.roomTz).getTime() + minute * 60_000;
    if (!ctx.dry) await adminDb().doc("pair/main").update({ "snap.todayKey": ctx.today, "snap.todayAt": todayAt });
    return `snap at ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")} ${ctx.roomTz}`;
  });
}

/**
 * At (or after) today's minute: "📸 Snap time! You have 2 minutes", once. The
 * app prompts in-app (the Home takeover), so this push is opt-in: the `snap`
 * toggle defaults off and `sendPushTo` skips anyone who hasn't turned it on.
 */
async function snapTime(ctx: Ctx, pair: PairDoc) {
  const s = pair.snap;
  if (!s || s.todayKey !== ctx.today || ctx.now.getTime() < s.todayAt) return;
  await once(ctx, "snap-time", `snap-push-${ctx.today}`, async () => {
    for (const uid of ctx.uids) await push(ctx, uid, "snap", { data: { url: "/snap" } });
    return `snap time pushed to ${ctx.uids.length}`;
  });
}

const SWEEP_DAYS_PER_RUN = 20;
/** Where the last sweep stopped. Days with a saved snap stay, so always starting from the oldest would one day find only those. */
const SWEEP_CURSOR = "tickLog/snap-sweep";

/**
 * 03:00 ROOM_TZ housekeeping, once a day: notes past their expiry are
 * nulled, snap days older than 60 days lose their entries (Cloudinary
 * asset + doc) unless an entry was saved to memories (a day with no entries
 * left loses its summary too), and each inbox keeps its newest 200 rows.
 */
/** The countdown event Home shows is over: move the mirror on to the next one, which otherwise waits for somebody to edit an event. */
async function refreshCountdown(ctx: Ctx, pair: PairDoc): Promise<string | null> {
  const shown = pair.nextCountdown;
  if (!shown || (shown.endDate ?? shown.date) >= ctx.today) return null;
  const db = adminDb();
  const pages = await Promise.all([
    db.collection("events").where("date", ">=", ctx.today).orderBy("date").limit(EVENTS_PAGE).get(),
    db.collection("events").where("endDate", ">=", ctx.today).orderBy("endDate").limit(EVENTS_PAGE).get(),
  ]);
  const docs = pages.flatMap((s) => s.docs);
  const next = countdownSummaryFrom(docs.map((d) => ({ id: d.id, ...(d.data() as EventDoc) })), ctx.today);
  if (!ctx.dry) await db.doc("pair/main").update({ nextCountdown: next });
  return next ? "countdown moved on to the next event" : "finished countdown cleared";
}

async function housekeeping(ctx: Ctx, minutes: number, pair: PairDoc) {
  if (!inWindow(minutes, HOUSEKEEPING_AT)) return;
  await once(ctx, "housekeeping", `housekeeping-${ctx.today}`, async () => {
    const db = adminDb();
    const notes: string[] = [];
    let expiredNotes = 0;
    for (const uid of ctx.uids) {
      if (!noteExpired(ctx.users[uid]?.note, ctx.now.getTime())) continue;
      expiredNotes += 1;
      if (!ctx.dry) await db.doc(`users/${uid}`).update({ note: null });
    }
    if (expiredNotes) notes.push(`${expiredNotes} expired note(s) cleared`);

    const cutoff = addDays(ctx.today, -SNAP_RETENTION_DAYS);
    const sweptTo = (await db.doc(SWEEP_CURSOR).get()).data()?.dateKey as string | undefined;
    const due = db.collection("snaps").where("dateKey", "<", cutoff).orderBy("dateKey");
    const old = await (sweptTo ? due.startAfter(sweptTo) : due).limit(SWEEP_DAYS_PER_RUN).get();
    let removed = 0;
    let kept = 0;
    for (const day of old.docs) {
      const entries = await day.ref.collection("entries").get();
      let remaining = 0;
      for (const e of entries.docs) {
        const data = e.data() as { publicId?: string; savedToMemories?: boolean };
        if (data.savedToMemories === true) {
          remaining += 1;
          kept += 1;
          continue;
        }
        removed += 1;
        if (ctx.dry) continue;
        if (data.publicId) await destroyAsset(data.publicId, "image").catch(swallow);
        await e.ref.delete();
      }
      if (remaining === 0 && !ctx.dry) await day.ref.delete();
    }
    const lastDay = old.docs[old.docs.length - 1];
    if (lastDay && !ctx.dry) await db.doc(SWEEP_CURSOR).set({ dateKey: lastDay.id });
    if (old.size) notes.push(`${old.size} snap day(s) before ${cutoff}: ${removed} entries removed, ${kept} kept (saved)`);

    let prunedRows = 0;
    for (const uid of ctx.uids) {
      const extra = await db.collection(`inbox/${uid}/items`).orderBy("createdAt", "desc").offset(INBOX_KEEP).limit(INBOX_KEEP).get();
      prunedRows += extra.size;
      if (extra.empty || ctx.dry) continue;
      const batch = db.batch();
      extra.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    if (prunedRows) notes.push(`${prunedRows} inbox row(s) beyond the newest ${INBOX_KEEP} removed`);
    const countdown = await refreshCountdown(ctx, pair);
    if (countdown) notes.push(countdown);
    return notes.length ? notes.join("; ") : "nothing to clean";
  });
}

/**
 * Monthly recap on the 1st at 09:00 ROOM_TZ: last month's messages per person
 * (two count() queries), games won / drawn (three), stickers earned, the
 * month's longest streak and the favourite ping, as one "recap" chat line.
 * Then `streak.monthBest` restarts from the current count and the ping
 * counts are snapshotted on `pair.recap` so next month can diff them.
 */
async function monthlyRecap(ctx: Ctx, minutes: number, pair: PairDoc) {
  if (ctx.today.slice(8) !== "01" || !inWindow(minutes, REMINDERS_AT)) return;
  const prevMonthKey = addDays(ctx.today, -1).slice(0, 7); // yyyy-MM of the month that just ended
  await once(ctx, "recap", `recap-${prevMonthKey}`, async () => {
    const db = adminDb();
    const start = dayStart(`${prevMonthKey}-01`, ctx.roomTz);
    const end = dayStart(ctx.today, ctx.roomTz);
    const [a, b] = ctx.uids;
    if (a === undefined || b === undefined) return "pair incomplete";
    // Both shapes need the composite indexes in firestore.indexes.json (messages: senderId + createdAt; gameResults: winnerId + endedAt).
    const messagesBy = async (uid: string) => (await db.collection("messages").where("senderId", "==", uid).where("createdAt", ">=", start).where("createdAt", "<", end).count().get()).data().count;
    const resultsWonBy = async (winnerId: string | null) => (await db.collection("gameResults").where("winnerId", "==", winnerId).where("endedAt", ">=", start).where("endedAt", "<", end).count().get()).data().count;
    const [msgA, msgB, winA, winB, draws] = await Promise.all([messagesBy(a), messagesBy(b), resultsWonBy(a), resultsWonBy(b), resultsWonBy(null)]);
    const stickers = Object.values(pair.garden?.stickers ?? {}).filter((s) => {
      const ms = s?.at?.toMillis?.() ?? 0;
      return ms >= start.toMillis() && ms < end.toMillis();
    }).length;
    const [y, m] = prevMonthKey.split("-").map(Number) as [number, number];
    const line = recapLine({
      monthLabel: format(new Date(y, m - 1, 1), "MMMM"),
      uids: [a, b],
      names: ctx.names,
      messages: { [a]: msgA, [b]: msgB },
      wins: { [a]: winA, [b]: winB },
      draws,
      stickers,
      longestStreak: pair.streak?.monthBest ?? pair.streak?.count ?? 0,
      favouritePing: favouritePing(pair.counters?.pingCounts, pair.recap?.pingCounts),
    });
    if (!ctx.dry) {
      await chatLine(ctx, a, "recap", line, { month: format(new Date(y, m - 1, 1), "MMMM yyyy") });
      const patch: Record<string, unknown> = { recap: { month: prevMonthKey, pingCounts: pair.counters?.pingCounts ?? {} } };
      if (pair.streak) patch["streak.monthBest"] = pair.streak.count;
      await db.doc("pair/main").update(patch);
    }
    return line;
  });
}

/* ── handler ───────────────────────────────────────────────────────────── */

/**
 * GET /api/tick — pinged every 15 minutes by cron-job.org. Header
 * x-tick-secret must match TICK_SECRET. `?dry=1` reports without writing or sending.
 */
export async function GET(req: Request) {
  if (!secretMatches(req.headers.get("x-tick-secret"), process.env.TICK_SECRET)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const now = new Date();

  try {
    const pairSnap = await adminDb().doc("pair/main").get();
    const pair = (pairSnap.data() ?? {}) as PairDoc;
    const uids = await pairUids();
    if (uids.length === 0) return NextResponse.json({ dry, now: now.toISOString(), actions: [], note: "no pair yet" });
    const roomTz = pair.roomTz || "UTC";
    const names: Record<string, string> = {};
    const users: Record<string, UserDocLite> = {};
    for (const uid of uids) {
      users[uid] = await loadUser(uid);
      names[uid] = users[uid].nickname ?? uid;
    }

    const ctx: Ctx = { now, dry, today: roomDateKey({ roomTz }, now), roomTz, uids, names, users, actions: [], sends: 0 };
    const minutes = minutesIntoDayIn(roomTz, now);

    const jobs: Array<[name: string, run: () => Promise<void>]> = [
      ["scheduled", () => deliverScheduled(ctx)],
      ["daily-nudge", () => dailyNudge(ctx, minutes)],
      ["streak-risk", () => streakRisk(ctx, minutes, pair)],
      ["capsules", () => capsulesUnlocked(ctx)],
      ["reminders", () => reminders(ctx, minutes, pair)],
      ["event-reminders", () => eventReminders(ctx)],
      ["verify-date", () => verifyDates(ctx, minutes)],
      ["stale-games", () => abandonStaleGames(ctx)],
      ["pet-hungry", () => petHunger(ctx, pair)],
      ["digest", () => morningDigest(ctx, pair)],
      ["recap", () => monthlyRecap(ctx, minutes, pair)],
      ["rules-drift", () => rulesDrift(ctx, minutes)],
      ["snap-schedule", () => snapSchedule(ctx, minutes, pair)],
      ["snap-time", () => snapTime(ctx, pair)],
      ["housekeeping", () => housekeeping(ctx, minutes, pair)],
    ];
    // One after the other, but a job that fails doesn't take the later ones with it.
    const failed: string[] = [];
    for (const [name, run] of jobs) {
      try {
        await run();
      } catch (err) {
        console.error(`[api/tick] ${name}`, err);
        failed.push(name);
      }
    }
    // 500 when anything failed, so cron-job.org still shows (and reports) the run as failed.
    const status = failed.length ? 500 : 200;

    // A live run answers with counts only: cron-job.org keeps response bodies in its history, and the
    // action details carry nicknames, scheduled-message text and capsule titles. Details: ?dry=1 (pnpm tick:dry).
    if (!dry) {
      const counts: Record<string, number> = {};
      for (const a of ctx.actions) counts[a.job] = (counts[a.job] ?? 0) + 1;
      return NextResponse.json({ ok: failed.length === 0, now: now.toISOString(), actions: ctx.actions.length, jobs: counts, failed }, { status });
    }
    return NextResponse.json({ dry, now: now.toISOString(), roomTz, today: ctx.today, localMinutes: minutes, actions: ctx.actions, failed }, { status });
  } catch (err) {
    console.error("[api/tick]", err);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}

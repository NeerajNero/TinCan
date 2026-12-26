/** Chat search, the pure half: Firestore has no text search, so the phone reads the thread back in pages and matches here. */
import type { Message } from "@/lib/types";

export const SEARCH_MIN_CHARS = 2;
/** Messages read per page, and pages per go: one tap costs at most a thousand reads. */
export const SEARCH_PAGE = 200;
export const SEARCH_PAGES_PER_GO = 5;
/** Neighbours shown either side of an opened result. */
const CONTEXT = 8;

const foldChar = (ch: string) => ch.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Case and accents folded away, with the original index each folded unit came from. */
function fold(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = foldChar(ch);
    folded += f;
    for (let k = 0; k < f.length; k++) at.push(i);
    i += ch.length;
  }
  at.push(i);
  return { folded, at };
}

const foldQuery = (query: string) => fold(query.trim()).folded;

/** What a search may look at: typed words and photo captions, never deleted, hidden or view-once messages. */
const searchable = (m: Message, uid: string) => m.type !== "system" && !m.deletedForEveryone && !m.viewOnce && !m.deletedFor.includes(uid) && m.text.length > 0;

/** Matches, newest first. `messages` is newest first too. */
export function searchMessages(messages: readonly Message[], query: string, uid: string): Message[] {
  const q = foldQuery(query);
  if (q.length < SEARCH_MIN_CHARS) return [];
  return messages.filter((m) => searchable(m, uid) && fold(m.text).folded.includes(q));
}

/** The text around the first match, split so the match can be highlighted. */
export function snippet(text: string, query: string, lead = 30, tail = 90): { before: string; match: string; after: string } {
  const { folded, at } = fold(text);
  const q = foldQuery(query);
  const hit = q ? folded.indexOf(q) : -1;
  if (hit < 0) return { before: text.slice(0, lead + tail), match: "", after: "" };
  const start = at[hit] ?? 0;
  let last = hit + q.length;
  // Stay clear of the middle of a character that folded to several.
  while (last < folded.length && at[last] === at[last - 1]) last += 1;
  const end = at[last] ?? text.length;
  const from = Math.max(0, start - lead);
  return { before: `${from > 0 ? "…" : ""}${text.slice(from, start)}`, match: text.slice(start, end), after: `${text.slice(end, end + tail)}${end + tail < text.length ? "…" : ""}` };
}

/** The conversation around one message, oldest first. `messages` is newest first. */
export function around(messages: readonly Message[], id: string, uid: string): Message[] {
  const shown = messages.filter((m) => !m.deletedFor.includes(uid));
  const i = shown.findIndex((m) => m.id === id);
  return i < 0 ? [] : shown.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).reverse();
}

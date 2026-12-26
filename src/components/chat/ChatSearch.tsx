"use client";

import { formatInTimeZone } from "date-fns-tz";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Sheet } from "@/components/ui/Sheet";
import { around, SEARCH_MIN_CHARS, SEARCH_PAGES_PER_GO, searchMessages, snippet } from "@/lib/chat/search";
import { cn } from "@/lib/cn";
import { mediaLabel, readSearchPage, type SearchPage } from "@/lib/db/messages";
import { revealRef } from "@/lib/focus";
import { errorMessage } from "@/lib/swallow";
import type { Message } from "@/lib/types";

interface ChatSearchProps {
  open: boolean;
  onClose: () => void;
  uid: string;
  tz: string;
  friendName: string;
  /** Replaced by the browser-test harness. */
  readPage?: (after: SearchPage["cursor"]) => Promise<SearchPage>;
}

/** Search in chat: the thread is read back a thousand messages at a time, only while the sheet is open, and matched on the phone. */
export function ChatSearch({ open, onClose, ...rest }: ChatSearchProps) {
  return (
    <Sheet open={open} onClose={onClose} label="Search in chat" height="90dvh" maxHeight="90dvh" scroll={false} dragToClose className="gap-3 px-4">
      <Search {...rest} />
    </Sheet>
  );
}

const when = (m: Message, tz: string) => formatInTimeZone(new Date(m.createdAtMs), tz, "d MMM yyyy, h:mm a");

function Search({ uid, tz, friendName, readPage = readSearchPage }: Omit<ChatSearchProps, "open" | "onClose">) {
  const [query, setQuery] = useState("");
  const [held, setHeld] = useState<Message[]>([]);
  const [phase, setPhase] = useState<"idle" | "reading" | "more" | "done">("idle");
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const cursor = useRef<SearchPage["cursor"]>(null);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  /** One go: up to five pages further back, results showing as each arrives. */
  async function read() {
    setPhase("reading");
    setError(null);
    try {
      for (let i = 0; i < SEARCH_PAGES_PER_GO; i++) {
        const page = await readPage(cursor.current);
        if (closed.current) return;
        cursor.current = page.cursor;
        setOffline(page.offline);
        setHeld((list) => {
          const have = new Set(list.map((m) => m.id));
          return [...list, ...page.messages.filter((m) => !have.has(m.id))];
        });
        if (!page.cursor) return setPhase("done");
      }
      setPhase("more");
    } catch (err) {
      if (closed.current) return;
      setError(errorMessage(err, "Couldn't read older messages"));
      setPhase("more");
    }
  }

  function type(value: string) {
    setQuery(value);
    if (phase === "idle" && value.trim().length >= SEARCH_MIN_CHARS) void read();
  }

  const results = searchMessages(held, query, uid);
  const typed = query.trim().length >= SEARCH_MIN_CHARS;
  const name = (m: Message) => (m.senderId === uid ? "You" : friendName);

  if (openId) {
    return (
      <>
        <button type="button" onClick={() => setOpenId(null)} className="tap flex min-h-11 shrink-0 items-center gap-2 self-start rounded-full pr-4 text-sm font-bold text-[var(--accent)]">
          <ArrowLeft size={18} aria-hidden /> Back to results
        </button>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pb-2">
          {around(held, openId, uid).map((m) => (
            <div key={m.id} ref={m.id === openId ? revealRef : undefined} className={cn("rounded-2xl px-3 py-2", m.type === "system" ? "text-center text-xs text-muted" : m.senderId === uid ? "ml-8 bg-[var(--bubble-mine)]" : "mr-8 bg-surface-2", m.id === openId && "ring-2 ring-[var(--accent)] ring-inset")}>
              <p className="text-sm break-words whitespace-pre-wrap">{mediaLabel(m)}</p>
              {m.type !== "system" && (
                <p className="mt-0.5 text-[11px] text-muted">
                  {name(m)} · {when(m, tz)}
                </p>
              )}
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <Input type="search" value={query} onChange={(e) => type(e.target.value)} placeholder="A word or a name" aria-label="Search in chat" autoFocus className="shrink-0" />
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain pb-2">
        {!typed && <p className="py-6 text-center text-sm text-muted">Type at least two letters to look through your messages and photo captions.</p>}
        {typed &&
          results.map((m) => {
            const s = snippet(m.text, query);
            return (
              <button key={m.id} type="button" onClick={() => setOpenId(m.id)} className="tap w-full shrink-0 rounded-2xl bg-surface-2 px-3 py-2 text-left">
                <span className="block text-xs text-muted">
                  <b>{name(m)}</b> · {when(m, tz)}
                </span>
                <span className="block text-sm break-words">
                  {m.type === "image" && "📷 "}
                  {s.before}
                  <mark className="rounded bg-accent-soft px-0.5 font-bold text-text">{s.match}</mark>
                  {s.after}
                </span>
              </button>
            );
          })}
        {typed && (
          <div className="flex flex-col items-center gap-2 py-3 text-center text-sm text-muted" aria-live="polite">
            {phase === "reading" && <p>Looking through your messages…</p>}
            {phase !== "reading" && results.length === 0 && <p>{phase === "done" && !offline ? "Nothing found in your whole chat." : `Nothing found in the last ${held.length} messages.`}</p>}
            {phase === "done" && offline && <p>You&apos;re offline, so only messages kept on this phone were searched.</p>}
            {error && <p className="font-bold text-red-500">{error}</p>}
            {phase === "more" && (
              <Button variant="soft" onClick={() => void read()} className="px-5 py-2.5 text-sm">
                {error ? "Try again" : "Search older messages"}
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

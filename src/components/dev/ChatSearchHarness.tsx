"use client";

import { useState } from "react";

import { ChatSearch } from "@/components/chat/ChatSearch";
import type { SearchPage } from "@/lib/db/messages";
import type { Message } from "@/lib/types";

const PER_PAGE = 20;
const PAGES = 7;
const START = Date.UTC(2026, 10, 10, 12);

/** Newest first: a mango in the third-newest message, and one more that only a second go reaches. */
const thread = Array.from({ length: PER_PAGE * PAGES }, (_, i): Message => {
  const text = i === 2 ? `Remember the ${"very ".repeat(30)}ripe Mángo we shared?` : i === 130 ? "Mango season starts today" : `Message number ${i}`;
  return { id: `m${i}`, senderId: i % 2 ? "me" : "sam", type: "text", text, createdAtMs: START - i * 60_000, deletedFor: [], deletedForEveryone: false, reactions: {} } as unknown as Message;
});

const readPage = async (after: SearchPage["cursor"]): Promise<SearchPage> => {
  const from = (after as unknown as number | null) ?? 0;
  const next = from + PER_PAGE;
  return { messages: thread.slice(from, next), cursor: (next < thread.length ? next : null) as unknown as SearchPage["cursor"], offline: false };
};

/** Test-only: the real search sheet over a made-up thread of seven pages. */
export function ChatSearchHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div className="p-4">
      <button type="button" onClick={() => setOpen(true)}>
        Open search
      </button>
      <ChatSearch open={open} onClose={() => setOpen(false)} uid="me" tz="UTC" friendName="Sam" readPage={readPage} />
    </div>
  );
}

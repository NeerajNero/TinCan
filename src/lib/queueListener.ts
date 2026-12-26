/**
 * One listener on a delete-after-showing RTDB queue (`pings/{me}`,
 * `invites/{me}`). It is a single `value` listener with no `get()` before it:
 * a one-off read fails when the app opens without a connection, and a listener
 * attached only after that read would then never start, while a listener on its
 * own just gets its first snapshot late.
 *
 * Every child is handed over once and deleted. The first snapshot is whatever
 * was waiting (`onBatch(items, true)`); later ones carry only new children.
 * A rules denial is final (the wrapper logged it); any other cancel attaches
 * again after a backoff.
 */
import { firebaseErrorCode, isPermissionDenied } from "@/lib/diagLog";
import { onValue, remove, type Query } from "@/lib/firebase/rt";
import { swallow } from "@/lib/swallow";

const RETRY_MS = [2000, 5000, 15000, 30000];

export interface QueueItem {
  key: string;
  value: unknown;
}

export function watchQueue(queue: Query, onBatch: (items: QueueItem[], waiting: boolean) => void): () => void {
  const seen = new Set<string>();
  let stopped = false;
  let first = true;
  let attempt = 0;
  let detach: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const attach = () => {
    if (stopped) return;
    let cancelled = false; // the SDK may report one cancel more than once
    detach = onValue(
      queue,
      (snap) => {
        attempt = 0;
        const items: QueueItem[] = [];
        snap.forEach((child) => {
          const key = child.key ?? "";
          if (seen.has(key)) return;
          seen.add(key);
          items.push({ key, value: child.val() as unknown });
          remove(child.ref).catch(swallow);
        });
        const waiting = first;
        first = false;
        if (items.length) onBatch(items, waiting);
      },
      (err) => {
        if (cancelled || stopped) return;
        cancelled = true;
        detach = null; // the SDK has already dropped the registration
        if (isPermissionDenied(firebaseErrorCode(err))) return;
        timer = setTimeout(attach, RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]);
        attempt += 1;
      },
    );
  };
  attach();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    detach?.();
  };
}

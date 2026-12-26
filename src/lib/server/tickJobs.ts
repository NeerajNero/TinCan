import "server-only";

import { FieldValue, type DocumentReference, type Firestore, type Timestamp } from "firebase-admin/firestore";

/** gRPC ALREADY_EXISTS, what `create()` answers when the document is there. */
const ALREADY_EXISTS = 6;

/**
 * Claim `tickLog/{key}` for this run. `create()` is atomic, so of two ticks
 * that overlap only one gets true. Read first: a job stays due for many ticks
 * (a hungry pet, an unlocked capsule) and a refused create still costs a write.
 */
export async function claimRun(db: Firestore, key: string): Promise<boolean> {
  const ref = db.doc(`tickLog/${key}`);
  if ((await ref.get()).exists) return false;
  try {
    await ref.create({ ranAt: FieldValue.serverTimestamp() });
    return true;
  } catch (err) {
    if ((err as { code?: unknown }).code === ALREADY_EXISTS) return false;
    throw err;
  }
}

/** Give a claim back so a later tick tries again: only for a run that failed before it sent anything. */
export async function releaseRun(db: Firestore, key: string): Promise<void> {
  await db.doc(`tickLog/${key}`).delete();
}

export interface Delivered {
  messageId: string;
  senderId: string;
  text: string;
}

/**
 * Turn one due scheduled message into a chat message, exactly once: the
 * message and the `sentAt` stamp commit together, and the document is read
 * again inside the transaction, so a repeat, an overlapping tick or a
 * last-second cancel delivers nothing (null). The push comes after, outside.
 */
export function deliverOne(db: Firestore, ref: DocumentReference, nowMs: number): Promise<Delivered | null> {
  const message = db.collection("messages").doc();
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() as { senderId: string; text: string; sendAt: Timestamp; sentAt: Timestamp | null } | undefined;
    if (!data || data.sentAt || data.sendAt.toMillis() > nowMs) return null;
    const { senderId, text } = data;
    tx.create(message, {
      senderId,
      type: "text",
      text,
      replyTo: null,
      reactions: {},
      status: "sent",
      deliveredAt: null,
      readAt: null,
      deletedFor: [],
      deletedForEveryone: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.update(ref, { sentAt: FieldValue.serverTimestamp(), messageId: message.id });
    return { messageId: message.id, senderId, text };
  });
}

"use client";

import { useState } from "react";

import type { SendSnap } from "@/components/snap/SnapCapture";
import { SnapTakeover } from "@/components/snap/SnapTakeover";
import { ToastProvider } from "@/components/toast/ToastProvider";
import type { SnapEntryDoc } from "@/lib/types";

declare global {
  interface Window {
    __snap?: { file: File; caption: string; onTime: boolean }[];
  }
}

/** Keeps what would have been uploaded in `window.__snap`. */
const record: SendSnap = async ({ file, caption, timing }) => {
  (window.__snap ??= []).push({ file, caption, onTime: timing.onTime });
  return {} as SnapEntryDoc;
};

/** Test-only: the real takeover (camera, looks, review, editor) with the upload replaced. */
export function SnapHarness() {
  const [posted, setPosted] = useState(false);
  return (
    <ToastProvider>
      {posted ? <p data-posted>Posted</p> : <SnapTakeover today="2026-12-23" uid="me" friendName="Sam" friendPosted={false} onPosted={() => setPosted(true)} onDismiss={() => undefined} send={record} />}
    </ToastProvider>
  );
}

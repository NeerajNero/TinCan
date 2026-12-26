"use client";

import { useEffect } from "react";

import { useToast } from "@/components/toast/ToastProvider";
import { isUnhandledSaveFailure } from "@/lib/swallow";

/**
 * The safety net under every button: a Firebase write nobody caught shows one
 * short toast instead of nothing at all. Background work opts out with
 * `.catch(swallow)`, and a screen with its own error line has caught it already.
 * The details stay in More → Diagnostics.
 */
export function ActionFailureToast() {
  const { toast } = useToast();
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isUnhandledSaveFailure(e.reason)) toast({ key: "action-failed", emoji: "😕", title: "That didn't work", body: "Check your connection and try again.", vibrate: false });
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, [toast]);
  return null;
}

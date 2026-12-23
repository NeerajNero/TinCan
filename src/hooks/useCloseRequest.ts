"use client";

import { useEffect, useRef } from "react";

/** Not in TypeScript's DOM library yet. */
interface CloseWatcher {
  onclose: (() => void) | null;
  destroy(): void;
}

/**
 * While `active`, Android's back button or gesture (and Escape) calls `onClose`
 * instead of leaving the page. Where the browser has no CloseWatcher, back
 * leaves as it always did. The newest one mounted answers first.
 */
export function useCloseRequest(active: boolean, onClose: () => void): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const Watcher = (window as { CloseWatcher?: new () => CloseWatcher }).CloseWatcher;
    if (!active || !Watcher) return;
    let watcher: CloseWatcher;
    const watch = () => {
      watcher = new Watcher();
      // One request uses a watcher up; onClose may only have asked a question, so listen again.
      watcher.onclose = () => {
        watch();
        latest.current();
      };
    };
    watch();
    return () => {
      watcher.onclose = null;
      watcher.destroy();
    };
  }, [active]);
}

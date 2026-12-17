"use client";

import { useEffect } from "react";

/**
 * While `busy`, warns before the page is closed (leaving would silently lose
 * the work) and keeps the screen awake (long jobs on phones die when the
 * screen locks).
 */
export function useBusyGuards(busy: boolean) {
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  useEffect(() => {
    if (!busy || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let released = false;
    const acquire = () =>
      navigator.wakeLock.request("screen").then(
        (sentinel) => (released ? void sentinel.release() : (lock = sentinel)),
        () => {},
      );
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, [busy]);
}

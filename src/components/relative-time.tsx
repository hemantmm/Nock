"use client";

import { useCallback, useSyncExternalStore } from "react";
import { formatRelative } from "@/lib/format";

const listeners = new Set<() => void>();
let currentNow = Date.now();
let timer: number | undefined;

function startClock(): void {
  if (timer !== undefined) return;
  currentNow = Date.now();
  timer = window.setInterval(() => {
    currentNow = Date.now();
    for (const listener of listeners) listener();
  }, 1_000);
}

function stopClock(): void {
  if (timer === undefined || listeners.size > 0) return;
  window.clearInterval(timer);
  timer = undefined;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  startClock();
  return () => {
    listeners.delete(listener);
    stopClock();
  };
}

function getServerSnapshot(): string {
  return "";
}

/**
 * Renders a live-updating relative timestamp in a leaf component so parent
 * views do not re-render on every clock tick.
 */
export function RelativeTime({ iso }: { iso: string }) {
  const getSnapshot = useCallback(() => formatRelative(iso, currentNow), [iso]);
  const label = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return <>{label || formatRelative(iso, Date.parse(iso))}</>;
}

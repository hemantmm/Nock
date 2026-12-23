import type { EventSummary } from "./types";

export type EventListLoadMode = "replace" | "merge" | "append";
export type EventFilterMatch = "match" | "unknown" | "mismatch";

export type EventListFilters = {
  method: string;
  verification: string;
  status: string;
  query: string;
  rangeMs: number | null;
};

export const LIVE_RECONCILE_INTERVAL_MS = 30_000;
export const FALLBACK_POLL_INTERVAL_MS = 3_000;

export function compareEventsDesc(a: EventSummary, b: EventSummary): number {
  const timeDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (timeDiff !== 0) return timeDiff;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

export function mergeEventPages(current: EventSummary[], incoming: EventSummary[]): EventSummary[] {
  const byId = new Map<string, EventSummary>();
  for (const event of current) {
    byId.set(event.id, event);
  }
  for (const event of incoming) {
    byId.set(event.id, event);
  }
  return Array.from(byId.values()).sort(compareEventsDesc);
}

export function resolveNextCursor(params: {
  mode: EventListLoadMode;
  currentCursor: string | null;
  incomingCursor: string | null;
  hasLoadedMore: boolean;
}): string | null {
  if (params.mode === "merge" && params.hasLoadedMore) {
    return params.currentCursor;
  }
  return params.incomingCursor;
}

export function matchEventFilters(
  event: EventSummary,
  filters: EventListFilters,
  nowMs = Date.now(),
): EventFilterMatch {
  if (filters.method !== "ALL" && event.method.toUpperCase() !== filters.method.toUpperCase()) {
    return "mismatch";
  }
  if (filters.verification === "valid" && event.verification?.status !== "valid") {
    return "mismatch";
  }
  if (filters.verification === "invalid" && event.verification?.status !== "invalid") {
    return "mismatch";
  }
  if (filters.verification === "none" && event.verification !== null) {
    return "mismatch";
  }
  const statusText = filters.status.trim();
  if (statusText) {
    if (!/^\d{3}$/.test(statusText)) return "unknown";
    if (event.responseStatus !== Number(statusText)) return "mismatch";
  }
  if (filters.rangeMs !== null && Date.parse(event.createdAt) < nowMs - filters.rangeMs) {
    return "mismatch";
  }
  const needle = filters.query.trim().toLowerCase();
  if (needle) {
    if (
      event.bodyPreview.toLowerCase().includes(needle) ||
      event.path.toLowerCase().includes(needle)
    ) {
      return "match";
    }
    return "unknown";
  }
  return "match";
}

export function reconciliationIntervalMs(live: boolean): number {
  return live ? LIVE_RECONCILE_INTERVAL_MS : FALLBACK_POLL_INTERVAL_MS;
}

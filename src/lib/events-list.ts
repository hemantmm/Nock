import type { EventSummary } from "./types";

export type EventListLoadMode = "replace" | "merge" | "append";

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

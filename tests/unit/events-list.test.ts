import { describe, expect, it } from "vitest";
import {
  FALLBACK_POLL_INTERVAL_MS,
  LIVE_RECONCILE_INTERVAL_MS,
  compareEventsDesc,
  matchEventFilters,
  mergeEventPages,
  reconciliationIntervalMs,
  resolveNextCursor,
} from "../../src/lib/events-list";
import type { EventSummary } from "../../src/lib/types";

function makeEvent(
  id: string,
  createdAt: string,
  overrides: Partial<EventSummary> = {},
): EventSummary {
  return {
    id,
    method: "POST",
    path: "/webhooks",
    query: [],
    contentType: "application/json",
    bodyPreview: "{}",
    bodySize: 2,
    bodyTruncated: false,
    sourceIp: "127.0.0.1",
    responseStatus: 200,
    verification: null,
    createdAt,
    ...overrides,
  };
}

describe("events list merging and pagination", () => {
  it("merges incoming refresh events while preserving previously loaded older pages", () => {
    const page1Initial = makeEvent("evt_3", "2026-12-21T10:03:00.000Z");
    const page1Second = makeEvent("evt_2", "2026-12-21T10:02:00.000Z");
    const page2Older = makeEvent("evt_1", "2026-12-21T10:01:00.000Z");

    const loaded = [page1Initial, page1Second, page2Older];
    const incomingNew = makeEvent("evt_4", "2026-12-21T10:04:00.000Z");

    const merged = mergeEventPages(loaded, [incomingNew, page1Initial]);

    expect(merged.map((event) => event.id)).toEqual(["evt_4", "evt_3", "evt_2", "evt_1"]);
  });

  it("updates matching events in place without duplicating entries", () => {
    const existing = makeEvent("evt_2", "2026-12-21T10:02:00.000Z", { responseStatus: 200 });
    const older = makeEvent("evt_1", "2026-12-21T10:01:00.000Z");
    const refreshed = makeEvent("evt_2", "2026-12-21T10:02:00.000Z", {
      responseStatus: 200,
      verification: {
        status: "valid",
        provider: "stripe",
        reason: "ok",
        summary: "Valid signature",
        detail: "Verified.",
        checks: [],
      },
    });

    const merged = mergeEventPages([existing, older], [refreshed]);

    expect(merged).toHaveLength(2);
    expect(merged[0]?.id).toBe("evt_2");
    expect(merged[0]?.verification?.status).toBe("valid");
    expect(merged[1]?.id).toBe("evt_1");
  });

  it("orders ties deterministically by id descending to match server pagination", () => {
    const ts = "2026-12-21T10:00:00.000Z";
    const a = makeEvent("evt_a", ts);
    const b = makeEvent("evt_b", ts);
    const c = makeEvent("evt_c", ts);

    expect([a, c, b].sort(compareEventsDesc).map((event) => event.id)).toEqual([
      "evt_c",
      "evt_b",
      "evt_a",
    ]);
  });

  it("preserves pagination cursor on merge after loading earlier pages", () => {
    expect(
      resolveNextCursor({
        mode: "merge",
        currentCursor: "cursor_page_3",
        incomingCursor: "cursor_page_2",
        hasLoadedMore: true,
      }),
    ).toBe("cursor_page_3");

    expect(
      resolveNextCursor({
        mode: "merge",
        currentCursor: null,
        incomingCursor: "cursor_page_2",
        hasLoadedMore: true,
      }),
    ).toBeNull();
  });

  it("updates cursor on replace, append, and initial page-1 merge", () => {
    expect(
      resolveNextCursor({
        mode: "merge",
        currentCursor: null,
        incomingCursor: "cursor_page_2",
        hasLoadedMore: false,
      }),
    ).toBe("cursor_page_2");

    expect(
      resolveNextCursor({
        mode: "append",
        currentCursor: "cursor_page_2",
        incomingCursor: "cursor_page_3",
        hasLoadedMore: true,
      }),
    ).toBe("cursor_page_3");

    expect(
      resolveNextCursor({
        mode: "append",
        currentCursor: "cursor_page_3",
        incomingCursor: null,
        hasLoadedMore: true,
      }),
    ).toBeNull();

    expect(
      resolveNextCursor({
        mode: "replace",
        currentCursor: "cursor_page_3",
        incomingCursor: "cursor_filtered_2",
        hasLoadedMore: false,
      }),
    ).toBe("cursor_filtered_2");
  });

  it("matches live SSE events against active filters locally", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    const event = makeEvent("evt_live", "2026-12-23T11:55:00.000Z", {
      method: "POST",
      path: "/webhooks/stripe",
      bodyPreview: '{"customer":"cus_123"}',
      responseStatus: 201,
      verification: {
        status: "valid",
        provider: "stripe",
        reason: "ok",
        summary: "Valid",
        detail: "Verified.",
        checks: [],
      },
    });
    const baseFilters = {
      method: "ALL",
      verification: "all",
      status: "",
      query: "",
      rangeMs: 15 * 60 * 1000,
    };

    expect(matchEventFilters(event, baseFilters, now)).toBe("match");
    expect(matchEventFilters(event, { ...baseFilters, method: "POST" }, now)).toBe("match");
    expect(matchEventFilters(event, { ...baseFilters, method: "GET" }, now)).toBe("mismatch");
    expect(matchEventFilters(event, { ...baseFilters, verification: "valid" }, now)).toBe("match");
    expect(matchEventFilters(event, { ...baseFilters, verification: "invalid" }, now)).toBe("mismatch");
    expect(matchEventFilters(event, { ...baseFilters, verification: "none" }, now)).toBe("mismatch");
    expect(matchEventFilters(event, { ...baseFilters, status: "201" }, now)).toBe("match");
    expect(matchEventFilters(event, { ...baseFilters, status: "500" }, now)).toBe("mismatch");
    expect(matchEventFilters(event, { ...baseFilters, status: "20" }, now)).toBe("unknown");
    expect(matchEventFilters(event, { ...baseFilters, rangeMs: 60 * 1000 }, now)).toBe("mismatch");
    expect(matchEventFilters(event, { ...baseFilters, query: "CUS_123" }, now)).toBe("match");
    expect(matchEventFilters(event, { ...baseFilters, query: "stripe" }, now)).toBe("match");
    expect(matchEventFilters(event, { ...baseFilters, query: "missing_in_preview" }, now)).toBe("unknown");
  });

  it("uses slower reconciliation polling while live and faster fallback when disconnected", () => {
    expect(reconciliationIntervalMs(true)).toBe(LIVE_RECONCILE_INTERVAL_MS);
    expect(reconciliationIntervalMs(false)).toBe(FALLBACK_POLL_INTERVAL_MS);
    expect(LIVE_RECONCILE_INTERVAL_MS).toBeGreaterThan(FALLBACK_POLL_INTERVAL_MS);
  });
});

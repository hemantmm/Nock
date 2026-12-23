import type { Endpoint, Event } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

let createdData: Record<string, unknown> | null = null;
let lastFindManyArgs: { select?: Record<string, boolean>; take?: number } | null = null;
let storedSummaryRows: Array<Record<string, unknown>> = [];

const mockPrisma = {
  event: {
    create: async (args: { data: Record<string, unknown> }) => {
      createdData = args.data;
      return {
        ...args.data,
        createdAt: new Date("2026-12-23T12:00:00.000Z"),
      } as Event;
    },
    findMany: async (args: { select?: Record<string, boolean>; take?: number }) => {
      lastFindManyArgs = args;
      return storedSummaryRows;
    },
  },
};

vi.mock("../../src/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("../../src/lib/bus", () => ({ publish: () => undefined }));

const {
  EVENT_SUMMARY_SELECT,
  buildBodyPreview,
  captureRequest,
  listEvents,
  toSummary,
} = await import("../../src/lib/capture");

describe("lightweight event summaries and bodyPreview storage", () => {
  beforeEach(() => {
    createdData = null;
    lastFindManyArgs = null;
    storedSummaryRows = [];
  });

  it("builds bounded previews for empty, binary, normal, long, and truncated bodies", () => {
    expect(buildBodyPreview("", false, 0)).toBe("");
    expect(buildBodyPreview(null, false, 12)).toBe("Binary body");
    expect(buildBodyPreview(null, true, 12)).toBe("Binary body, truncated");
    expect(buildBodyPreview('{"ok":true}', false, 11)).toBe('{"ok":true}');

    const longText = "a".repeat(250);
    const preview = buildBodyPreview(longText, false, 250);
    expect(preview).toHaveLength(181);
    expect(preview.endsWith("…")).toBe(true);

    expect(buildBodyPreview("short", true, 5)).toBe("short…");
  });

  it("stores bodyPreview on captureRequest", async () => {
    const body = Buffer.from(JSON.stringify({ payload: "x".repeat(400) }), "utf8");
    const endpoint = {
      id: "ep_summary_test",
      responseStatus: 200,
      signingProvider: null,
      burstThreshold: 0,
    } as Endpoint;

    await captureRequest({
      endpoint,
      method: "post",
      path: "/webhooks",
      query: [],
      headers: [{ name: "content-type", value: "application/json" }],
      body,
      truncated: false,
      contentType: "application/json",
      sourceIp: "127.0.0.1",
    });

    expect(createdData).not.toBeNull();
    const savedPreview = createdData?.bodyPreview as string;
    expect(savedPreview).toHaveLength(181);
    expect(savedPreview.endsWith("…")).toBe(true);
    expect(savedPreview.startsWith('{"payload":"xxxx')).toBe(true);
  });

  it("uses Prisma select without raw bodies when listing events", async () => {
    storedSummaryRows = [
      {
        id: "evt_light_1",
        method: "POST",
        path: "/webhooks",
        query: [],
        contentType: "application/json",
        bodyPreview: '{"hello":"world"}',
        bodySize: 17,
        bodyTruncated: false,
        sourceIp: "127.0.0.1",
        responseStatus: 200,
        verification: null,
        createdAt: new Date("2026-12-23T12:00:00.000Z"),
      },
    ];

    const page = await listEvents("ep_summary_test", {});

    expect(lastFindManyArgs?.select).toEqual(EVENT_SUMMARY_SELECT);
    expect("body" in EVENT_SUMMARY_SELECT).toBe(false);
    expect("bodyText" in EVENT_SUMMARY_SELECT).toBe(false);
    expect("headers" in EVENT_SUMMARY_SELECT).toBe(false);
    expect("headersText" in EVENT_SUMMARY_SELECT).toBe(false);
    expect(page.nextCursor).toBeNull();
    expect(page.events).toHaveLength(1);
    expect(page.events[0]?.bodyPreview).toBe('{"hello":"world"}');
  });

  it("maps summary rows directly via toSummary without requiring body or bodyText", () => {
    const summary = toSummary({
      id: "evt_sum_1",
      method: "GET",
      path: "/ping",
      query: [{ name: "a", value: "1" }],
      contentType: null,
      bodyPreview: "Binary body",
      bodySize: 8,
      bodyTruncated: false,
      sourceIp: null,
      responseStatus: 204,
      verification: null,
      createdAt: new Date("2026-12-23T12:05:00.000Z"),
    });

    expect(summary.bodyPreview).toBe("Binary body");
    expect(summary.createdAt).toBe("2026-12-23T12:05:00.000Z");
  });
});

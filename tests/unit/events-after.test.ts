import type { Endpoint, Event } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publish } from "../../src/lib/bus";

let store: Event[] = [];
let findManyCalls: Array<{ take?: number; select?: Record<string, boolean> }> = [];
let findManyErrorAtCall: number | null = null;
let findManyCount = 0;

function compareAsc(a: Event, b: Event): number {
  const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
  if (timeDiff !== 0) return timeDiff;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

const mockPrisma = {
  event: {
    findFirst: async (args: {
      where: { id?: string; endpointId?: string };
      orderBy?: unknown;
      select?: { id?: boolean; createdAt?: boolean };
    }) => {
      let rows = store.filter((row) =>
        args.where.endpointId ? row.endpointId === args.where.endpointId : true,
      );
      if (args.where.id) {
        rows = rows.filter((row) => row.id === args.where.id);
      } else {
        rows = [...rows].sort((a, b) => -compareAsc(a, b));
      }
      const match = rows[0] ?? null;
      if (!match) return null;
      if (args.select) {
        return { id: match.id, createdAt: match.createdAt };
      }
      return match;
    },
    findMany: async (args: {
      where: {
        endpointId: string;
        OR: Array<{ createdAt: { gt?: Date } | Date; id?: { gt: string } }>;
      };
      take: number;
      select?: Record<string, boolean>;
    }) => {
      findManyCount += 1;
      findManyCalls.push({ take: args.take, select: args.select });
      if (findManyErrorAtCall !== null && findManyCount === findManyErrorAtCall) {
        throw new Error("simulated database failure");
      }
      const gtClause = args.where.OR[0]!.createdAt as { gt: Date };
      const eqClause = args.where.OR[1]!;
      const eqDate = eqClause.createdAt as Date;
      const eqId = eqClause.id!.gt;

      return store
        .filter((row) => {
          if (row.endpointId !== args.where.endpointId) return false;
          const time = row.createdAt.getTime();
          return time > gtClause.gt.getTime() || (time === eqDate.getTime() && row.id > eqId);
        })
        .sort(compareAsc)
        .slice(0, args.take);
    },
  },
};

vi.mock("../../src/lib/db", () => ({
  prisma: mockPrisma,
}));

vi.mock("../../src/lib/endpoints", () => ({
  authorizeEndpoint: async () => null,
  requireEndpoint: async (_req: Request, id: string) =>
    ({ id, ownerTokenHash: "hash" }) as Endpoint,
  signingSecretOf: () => ({ secret: null }),
}));

const {
  EVENT_SUMMARY_SELECT,
  EVENTS_AFTER_PAGE_SIZE,
  listEventsAfter,
  paginateEventsAfter,
  toSummary,
} = await import("../../src/lib/capture");
const { GET: streamGet } = await import("../../src/app/api/endpoints/[id]/stream/route");

function makeEvent(endpointId: string, index: number, createdAt: Date): Event {
  return {
    id: `evt_${String(index).padStart(4, "0")}`,
    endpointId,
    method: "POST",
    path: "/webhooks",
    query: [],
    headers: [],
    headersText: "",
    body: new Uint8Array(),
    bodyText: "{}",
    bodyPreview: "{}",
    bodySize: 2,
    bodyTruncated: false,
    contentType: "application/json",
    sourceIp: "127.0.0.1",
    responseStatus: 200,
    verificationStatus: null,
    verification: null,
    createdAt,
  };
}

function seedEvents(endpointId: string, count: number, options?: { sameTimestamp?: boolean }): Event[] {
  const base = Date.UTC(2026, 11, 22, 12, 0, 0);
  const events: Event[] = [];
  for (let i = 0; i < count; i += 1) {
    const timestamp = options?.sameTimestamp ? new Date(base) : new Date(base + i * 1000);
    events.push(makeEvent(endpointId, i, timestamp));
  }
  return events;
}

function parseSseData(raw: string): Array<{ id?: string; payload: { type: string; event?: { id: string } } }> {
  const frames: Array<{ id?: string; payload: { type: string; event?: { id: string } } }> = [];
  for (const chunk of raw.split("\n\n")) {
    const lines = chunk.split("\n");
    const idLine = lines.find((line) => line.startsWith("id: "));
    const dataLine = lines.find((line) => line.startsWith("data: "));
    if (!dataLine) continue;
    frames.push({
      id: idLine?.slice(4),
      payload: JSON.parse(dataLine.slice(6)) as { type: string; event?: { id: string } },
    });
  }
  return frames;
}

describe("missed event replay pagination", () => {
  beforeEach(() => {
    store = [];
    findManyCalls = [];
    findManyErrorAtCall = null;
    findManyCount = 0;
  });

  it("paginates through all missed events beyond a single 200-event batch", async () => {
    store = seedEvents("ep_test", 451);
    const replayed = await listEventsAfter("ep_test", "evt_0000");

    expect(replayed).toHaveLength(450);
    expect(replayed[0]?.id).toBe("evt_0001");
    expect(replayed[replayed.length - 1]?.id).toBe("evt_0450");
    expect(findManyCalls).toHaveLength(3);
    expect(findManyCalls.every((call) => call.take === EVENTS_AFTER_PAGE_SIZE)).toBe(true);
    expect(findManyCalls.every((call) => call.select === EVENT_SUMMARY_SELECT)).toBe(true);
  });

  it("handles exact page multiples and equal timestamps without skipping or duplicating", async () => {
    store = seedEvents("ep_test", 401, { sameTimestamp: true });
    const replayed = await listEventsAfter("ep_test", "evt_0000");

    expect(replayed).toHaveLength(400);
    expect(replayed.map((event) => event.id)).toEqual(
      Array.from({ length: 400 }, (_, i) => `evt_${String(i + 1).padStart(4, "0")}`),
    );
    expect(findManyCalls).toHaveLength(3);
  });

  it("returns empty when the cursor event does not exist or belongs to another endpoint", async () => {
    store = seedEvents("ep_other", 10);
    expect(await listEventsAfter("ep_test", "evt_0000")).toEqual([]);
    expect(await listEventsAfter("ep_test", "evt_missing")).toEqual([]);
    expect(findManyCalls).toHaveLength(0);
  });

  it("stops paginating when the abort signal fires", async () => {
    store = seedEvents("ep_test", 500);
    const controller = new AbortController();
    const batches: Array<Array<{ id: string }>> = [];
    for await (const batch of paginateEventsAfter("ep_test", "evt_0000", {
      pageSize: 100,
      signal: controller.signal,
    })) {
      batches.push(batch);
      if (batches.length === 2) controller.abort();
    }

    expect(batches).toHaveLength(2);
    expect(findManyCalls).toHaveLength(2);
  });

  it("streams all >200 missed events over SSE without skipping and deduplicates live overlaps", async () => {
    store = seedEvents("ep_stream", 451);
    const controller = new AbortController();
    const req = new Request("http://localhost/api/endpoints/ep_stream/stream", {
      headers: { "last-event-id": "evt_0000" },
      signal: controller.signal,
    });

    const response = await streamGet(req, { params: Promise.resolve({ id: "ep_stream" }) });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let raw = "";
    const receivedIds: string[] = [];

    const readUntil = async (targetCount: number) => {
      while (receivedIds.length < targetCount) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        raw += chunk;
        const frames = parseSseData(raw);
        receivedIds.length = 0;
        for (const frame of frames) {
          if (frame.payload.type === "event" && frame.payload.event?.id) {
            receivedIds.push(frame.payload.event.id);
          }
        }
      }
    };

    await readUntil(450);

    // Publish an overlapping event and a brand-new live event
    const duplicateEvent = store[450]!;
    const liveEvent = makeEvent("ep_stream", 451, new Date(Date.UTC(2026, 11, 22, 13, 0, 0)));
    publish("ep_stream", { type: "event", event: toSummary(duplicateEvent) });
    publish("ep_stream", { type: "event", event: toSummary(liveEvent) });

    await readUntil(452);
    controller.abort();
    await reader.cancel().catch(() => undefined);

    expect(receivedIds.slice(0, 450)).toEqual(
      Array.from({ length: 450 }, (_, i) => `evt_${String(i + 1).padStart(4, "0")}`),
    );
    expect(receivedIds).toHaveLength(452);
    expect(receivedIds[451]).toBe("evt_0451");
  });

  it("closes the SSE stream if replay pagination fails mid-stream instead of skipping to live events", async () => {
    store = seedEvents("ep_fail", 451);
    findManyErrorAtCall = 2;

    const req = new Request("http://localhost/api/endpoints/ep_fail/stream", {
      headers: { "last-event-id": "evt_0000" },
    });
    const response = await streamGet(req, { params: Promise.resolve({ id: "ep_fail" }) });
    const raw = await response.text();
    const frames = parseSseData(raw);
    const eventFrames = frames.filter((frame) => frame.payload.type === "event");

    expect(eventFrames).toHaveLength(200);
    expect(eventFrames[eventFrames.length - 1]?.payload.event?.id).toBe("evt_0200");
  });
});

import type { Endpoint } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

type StoredEvent = {
  id: string;
  endpointId: string;
  createdAt: Date;
  method: string;
  path: string;
  query: Array<{ name: string; value: string }>;
  headers: Array<{ name: string; value: string }>;
  bodyText: string | null;
  body: Uint8Array;
  bodySize: number;
  bodyTruncated: boolean;
  contentType: string | null;
  sourceIp: string | null;
  responseStatus: number;
  verificationStatus: string | null;
  verification: unknown;
};

let store: StoredEvent[] = [];
let findManyCalls: Array<{ take: number; select?: Record<string, boolean> }> = [];
let endpointExists = true;
let bodySizeOverride: number | null = null;

function compareDesc(a: StoredEvent, b: StoredEvent): number {
  const diff = b.createdAt.getTime() - a.createdAt.getTime();
  if (diff !== 0) return diff;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

const mockPrisma = {
  event: {
    count: async () => store.length,
    aggregate: async () => ({
      _sum: {
        bodySize: bodySizeOverride ?? store.reduce((sum, row) => sum + row.bodySize, 0),
      },
    }),
    findMany: async (args: {
      where: {
        AND: Array<{
          endpointId?: string;
          OR?: Array<{ createdAt: { lt?: Date } | Date; id?: { lt: string } }>;
        }>;
      };
      take: number;
      select?: Record<string, boolean>;
    }) => {
      findManyCalls.push({ take: args.take, select: args.select });
      const endpointClause = args.where.AND[0];
      const cursorClause = args.where.AND[1]?.OR;
      return store
        .filter((row) => {
          if (endpointClause?.endpointId && row.endpointId !== endpointClause.endpointId) return false;
          if (!cursorClause) return true;
          const ltDate = (cursorClause[0]!.createdAt as { lt: Date }).lt.getTime();
          const eqDate = (cursorClause[1]!.createdAt as Date).getTime();
          const ltId = cursorClause[1]!.id!.lt;
          const t = row.createdAt.getTime();
          return t < ltDate || (t === eqDate && row.id < ltId);
        })
        .sort(compareDesc)
        .slice(0, args.take);
    },
  },
};

vi.mock("../../src/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("../../src/lib/endpoints", () => ({
  requireEndpoint: async (_req: Request, id: string) =>
    endpointExists ? ({ id } as Endpoint) : null,
}));

const { GET } = await import("../../src/app/api/endpoints/[id]/events/export/route");

function seed(count: number, options?: { sameTimestamp?: boolean }): StoredEvent[] {
  const base = Date.UTC(2026, 11, 23, 12, 0, 0);
  return Array.from({ length: count }, (_, i) => {
    const bodyText = `{"i":${i}}`;
    const body = new Uint8Array(Buffer.from(bodyText, "utf8"));
    return {
      id: `evt_${String(i).padStart(4, "0")}`,
      endpointId: "ep_export",
      createdAt: new Date(options?.sameTimestamp ? base : base + i * 1000),
      method: "POST",
      path: i === 0 ? '=HYPERLINK("bad")' : `/hooks/${i}`,
      query: [],
      headers: [{ name: "x-index", value: String(i) }],
      bodyText,
      body,
      bodySize: body.length,
      bodyTruncated: false,
      contentType: "application/json",
      sourceIp: "127.0.0.1",
      responseStatus: 200,
      verificationStatus: null,
      verification: null,
    };
  });
}

describe("streaming event exports", () => {
  beforeEach(() => {
    store = [];
    findManyCalls = [];
    endpointExists = true;
    bodySizeOverride = null;
  });

  it("streams JSON exports in bounded batches with valid structure and descending order", async () => {
    store = seed(250);
    const response = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=json"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const parsed = (await response.json()) as {
      endpointId: string;
      exportedAt: string;
      events: Array<{ id: string; bodyBase64: string; bodyText: string }>;
    };

    expect(parsed.endpointId).toBe("ep_export");
    expect(parsed.events).toHaveLength(250);
    expect(parsed.events[0]?.id).toBe("evt_0249");
    expect(parsed.events[249]?.id).toBe("evt_0000");
    expect(Buffer.from(parsed.events[0]!.bodyBase64, "base64").toString("utf8")).toBe(
      parsed.events[0]?.bodyText,
    );
    expect(findManyCalls.length).toBeGreaterThanOrEqual(3);
    expect(findManyCalls.every((call) => call.take <= 100)).toBe(true);
    expect(findManyCalls.every((call) => call.select && !("headersText" in call.select))).toBe(true);
  });

  it("streams CSV exports with BOM, headers, escaping, and formula protection", async () => {
    store = seed(200, { sameTimestamp: true });
    const response = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=csv"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    const raw = Buffer.from(await response.arrayBuffer());
    expect(raw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
    const text = raw.subarray(3).toString("utf8");
    expect(text.startsWith("id,createdAt,method,")).toBe(true);
    const lines = text.split("\r\n");
    expect(lines).toHaveLength(201);
    expect(lines[1]?.startsWith('"evt_0199"')).toBe(true);
    expect(lines[200]?.startsWith('"evt_0000"')).toBe(true);
    expect(lines[200]).toContain('"\'=HYPERLINK(""bad"")"');
    expect(findManyCalls.every((call) => call.take <= 100)).toBe(true);
  });

  it("handles empty JSON and CSV exports cleanly", async () => {
    store = [];
    const jsonRes = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=json"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );
    const jsonBody = (await jsonRes.json()) as { events: unknown[] };
    expect(jsonBody.events).toEqual([]);

    const csvRes = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=csv"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );
    const csvRaw = Buffer.from(await csvRes.arrayBuffer());
    expect(csvRaw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
    const csvBody = csvRaw.subarray(3).toString("utf8");
    expect(csvBody.startsWith("id,createdAt,method,")).toBe(true);
    expect(csvBody.includes("\r\n")).toBe(false);
  });

  it("stops querying further batches when the consumer cancels the stream", async () => {
    store = seed(500);
    const response = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=json"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );
    const reader = response.body!.getReader();
    await reader.read(); // preamble
    await reader.read(); // first batch
    await reader.cancel();

    expect(findManyCalls.length).toBeLessThanOrEqual(2);
  });

  it("preserves 400, 404, and 413 guard responses", async () => {
    endpointExists = false;
    const missing = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=json"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );
    expect(missing.status).toBe(404);

    endpointExists = true;
    const badFormat = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=xml"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );
    expect(badFormat.status).toBe(400);

    bodySizeOverride = 51 * 1024 * 1024;
    const tooLarge = await GET(
      new Request("http://localhost/api/endpoints/ep_export/events/export?format=json"),
      { params: Promise.resolve({ id: "ep_export" }) },
    );
    expect(tooLarge.status).toBe(413);
  });
});

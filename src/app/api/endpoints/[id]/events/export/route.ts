import type { Prisma } from "@prisma/client";
import { requireEndpoint } from "@/lib/endpoints";
import { prisma } from "@/lib/db";
import { HttpError, errorResponse, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const EXPORT_LIMIT = 5_000;
const EXPORT_BATCH_SIZE = 100;
const EXPORT_BODY_BYTES_LIMIT = 50 * 1024 * 1024;

const EXPORT_COLUMNS = [
  "id",
  "createdAt",
  "method",
  "path",
  "query",
  "headers",
  "bodyText",
  "bodyBase64",
  "bodySize",
  "bodyTruncated",
  "contentType",
  "sourceIp",
  "responseStatus",
  "verificationStatus",
  "verification",
] as const;

const EVENT_EXPORT_SELECT = {
  id: true,
  createdAt: true,
  method: true,
  path: true,
  query: true,
  headers: true,
  bodyText: true,
  body: true,
  bodySize: true,
  bodyTruncated: true,
  contentType: true,
  sourceIp: true,
  responseStatus: true,
  verificationStatus: true,
  verification: true,
} satisfies Prisma.EventSelect;

type ExportRow = Prisma.EventGetPayload<{ select: typeof EVENT_EXPORT_SELECT }>;

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const endpoint = await requireEndpoint(req, id);
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);
    const format = new URL(req.url).searchParams.get("format") ?? "json";
    if (format !== "json" && format !== "csv") throw new HttpError(400, "Format must be json or csv.");

    const [eventCount, bodyStats] = await Promise.all([
      prisma.event.count({ where: { endpointId: endpoint.id } }),
      prisma.event.aggregate({ where: { endpointId: endpoint.id }, _sum: { bodySize: true } }),
    ]);
    if (eventCount > EXPORT_LIMIT) {
      throw new HttpError(413, `Export is limited to ${EXPORT_LIMIT.toLocaleString()} requests. Clear older requests before exporting.`);
    }
    if ((bodyStats._sum.bodySize ?? 0) > EXPORT_BODY_BYTES_LIMIT) {
      throw new HttpError(413, "Export exceeds the 50 MB raw body limit. Clear older requests before exporting.");
    }

    const stream = createExportStream({
      endpointId: endpoint.id,
      format,
      signal: req.signal,
    });

    if (format === "json") {
      return new Response(stream, {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="hooktrace-${endpoint.id}-events.json"`,
          "cache-control": "no-store",
        },
      });
    }
    return new Response(stream, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="hooktrace-${endpoint.id}-events.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

function createExportStream(input: {
  endpointId: string;
  format: "json" | "csv";
  signal: AbortSignal;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const exportedAt = new Date().toISOString();
  let headerSent = false;
  let emitted = 0;
  let done = false;
  let cancelled = false;
  let cursor: { createdAt: Date; id: string } | null = null;

  const isStopped = () => cancelled || input.signal.aborted;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (isStopped()) {
        done = true;
        return;
      }
      try {
        if (!headerSent) {
          headerSent = true;
          const preamble =
            input.format === "json"
              ? `{"endpointId":${JSON.stringify(input.endpointId)},"exportedAt":${JSON.stringify(exportedAt)},"events":[`
              : `\uFEFF${EXPORT_COLUMNS.join(",")}`;
          controller.enqueue(encoder.encode(preamble));
          return;
        }
        if (done) {
          controller.close();
          return;
        }

        const remaining = EXPORT_LIMIT - emitted;
        if (remaining <= 0) {
          done = true;
          if (input.format === "json") controller.enqueue(encoder.encode("]}"));
          controller.close();
          return;
        }

        const take = Math.min(EXPORT_BATCH_SIZE, remaining);
        const batch = await fetchExportBatch(input.endpointId, cursor, take);
        if (isStopped()) {
          done = true;
          return;
        }

        if (batch.length > 0) {
          let chunk = "";
          for (const event of batch) {
            const row = toExportRecord(event);
            if (input.format === "json") {
              chunk += emitted > 0 ? `,${JSON.stringify(row)}` : JSON.stringify(row);
            } else {
              chunk += `\r\n${EXPORT_COLUMNS.map((column) => csvCell(row[column])).join(",")}`;
            }
            emitted += 1;
          }
          controller.enqueue(encoder.encode(chunk));
          const last = batch[batch.length - 1]!;
          cursor = { createdAt: last.createdAt, id: last.id };
        }

        if (batch.length < take || emitted >= EXPORT_LIMIT) {
          done = true;
          if (input.format === "json") controller.enqueue(encoder.encode("]}"));
          controller.close();
        }
      } catch (error) {
        done = true;
        if (!isStopped()) controller.error(error);
      }
    },
    cancel() {
      cancelled = true;
      done = true;
    },
  });
}

async function fetchExportBatch(
  endpointId: string,
  cursor: { createdAt: Date; id: string } | null,
  take: number,
): Promise<ExportRow[]> {
  const and: Prisma.EventWhereInput[] = [{ endpointId }];
  if (cursor) {
    and.push({
      OR: [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ],
    });
  }
  return prisma.event.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    select: EVENT_EXPORT_SELECT,
  });
}

function toExportRecord(event: ExportRow) {
  return {
    id: event.id,
    createdAt: event.createdAt.toISOString(),
    method: event.method,
    path: event.path,
    query: event.query,
    headers: event.headers,
    bodyText: event.bodyText,
    bodyBase64: Buffer.from(event.body).toString("base64"),
    bodySize: event.bodySize,
    bodyTruncated: event.bodyTruncated,
    contentType: event.contentType,
    sourceIp: event.sourceIp,
    responseStatus: event.responseStatus,
    verificationStatus: event.verificationStatus,
    verification: event.verification,
  };
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  const safe = /^[\s]*[=+@\-]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

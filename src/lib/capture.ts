import { Prisma, type Endpoint, type Event, type Replay, type ReplaySchedule } from "@prisma/client";
import { publish } from "./bus";
import { createAlert } from "./alerts";
import { generateId } from "./crypto";
import { authorizeEndpoint, signingSecretOf } from "./endpoints";
import { prisma } from "./db";
import { headersText } from "./headers";
import { isProvider, isSigningEncoding } from "./providers";
import type {
  BackoffStrategy,
  EventDetail,
  EventSummary,
  HeaderPair,
  ReplayScheduleStatus,
  ReplayScheduleView,
  ReplayView,
  VerificationResult,
} from "./types";
import { verifyRequest } from "./verify";
import { decodeUtf8 } from "./verify/diagnose";

export const EVENT_SUMMARY_SELECT = {
  id: true,
  method: true,
  path: true,
  query: true,
  contentType: true,
  bodyPreview: true,
  bodySize: true,
  bodyTruncated: true,
  sourceIp: true,
  responseStatus: true,
  verification: true,
  createdAt: true,
} satisfies Prisma.EventSelect;

export type EventSummaryRow = Prisma.EventGetPayload<{ select: typeof EVENT_SUMMARY_SELECT }>;

export async function captureRequest(input: {
  endpoint: Endpoint;
  method: string;
  path: string;
  query: HeaderPair[];
  headers: HeaderPair[];
  body: Buffer;
  truncated: boolean;
  contentType: string | null;
  sourceIp: string | null;
}): Promise<Event> {
  const bodyText = decodeUtf8(input.body);
  const bodyPreview = buildBodyPreview(bodyText, input.truncated, input.body.length);
  const verification = verifyCaptured(input.endpoint, input.body, input.headers);
  const event = await prisma.event.create({
    data: {
      id: generateId("evt", 12),
      endpointId: input.endpoint.id,
      method: input.method.toUpperCase(),
      path: input.path,
      query: input.query as Prisma.InputJsonValue,
      headers: input.headers as Prisma.InputJsonValue,
      headersText: headersText(input.headers),
      body: new Uint8Array(input.body),
      bodyText,
      bodyPreview,
      bodySize: input.body.length,
      bodyTruncated: input.truncated,
      contentType: input.contentType,
      sourceIp: input.sourceIp,
      responseStatus: input.endpoint.responseStatus,
      verificationStatus: verification?.status ?? null,
      verification: verification ? (verification as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });
  if (verification?.status === "invalid") {
    await createAlertSafely({
      endpointId: input.endpoint.id,
      eventId: event.id,
      type: "signature_failure",
      title: "Webhook signature failed",
      message: `${verification.provider} verification failed: ${verification.summary}`,
    });
  }
  if (input.endpoint.burstThreshold > 0) {
    try {
      const windowStart = new Date(Date.now() - 60_000);
      const recentCount = await prisma.event.count({
        where: { endpointId: input.endpoint.id, createdAt: { gte: windowStart } },
      });
      if (recentCount >= input.endpoint.burstThreshold) {
        const minute = Math.floor(Date.now() / 60_000);
        await createAlert({
          endpointId: input.endpoint.id,
          eventId: event.id,
          type: "traffic_burst",
          title: "High webhook traffic",
          message: `Received at least ${input.endpoint.burstThreshold} requests within 60 seconds.`,
          dedupeKey: `burst:${input.endpoint.id}:${minute}`,
        });
      }
    } catch (error) {
      console.error(error instanceof Error ? `traffic alert failed: ${error.message}` : "traffic alert failed");
    }
  }
  publish(input.endpoint.id, { type: "event", event: toSummary(event) });
  return event;
}

async function createAlertSafely(input: Parameters<typeof createAlert>[0]): Promise<void> {
  try {
    await createAlert(input);
  } catch (error) {
    console.error(error instanceof Error ? `alert creation failed: ${error.message}` : "alert creation failed");
  }
}

export function verifyCaptured(
  endpoint: Endpoint,
  body: Buffer,
  headers: HeaderPair[],
  now?: Date,
): VerificationResult | null {
  if (!isProvider(endpoint.signingProvider)) return null;
  const loaded = signingSecretOf(endpoint);
  if (loaded.error) {
    return {
      status: "invalid",
      provider: endpoint.signingProvider,
      reason: "secret_unavailable",
      summary: "The saved signing secret could not be decrypted.",
      detail:
        "HOOKTRACE_ENCRYPTION_KEY does not match the key that encrypted this secret. Save the secret again, or restore the original encryption key.",
      checks: [
        {
          id: "secret",
          label: "Signing secret",
          state: "fail",
          detail: "Decryption failed.",
        },
      ],
    };
  }
  return verifyRequest({
    provider: endpoint.signingProvider,
    secret: loaded.secret ?? "",
    body,
    headers,
    toleranceSeconds: endpoint.toleranceSeconds,
    signingHeader: endpoint.signingHeader,
    signingEncoding: isSigningEncoding(endpoint.signingEncoding) ? endpoint.signingEncoding : "hex",
    timestampHeader: endpoint.timestampHeader,
    now,
  });
}

export async function reverifyRecentEvents(endpoint: Endpoint): Promise<void> {
  const events = await prisma.event.findMany({
    where: { endpointId: endpoint.id },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      body: true,
      headers: true,
      createdAt: true,
    },
  });
  for (const event of events) {
    const verification = verifyCaptured(
      endpoint,
      Buffer.from(event.body),
      asPairs(event.headers),
      event.createdAt,
    );
    await prisma.event.update({
      where: { id: event.id },
      data: {
        verificationStatus: verification?.status ?? null,
        verification: verification ? (verification as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      },
    });
  }
  publish(endpoint.id, { type: "refresh" });
}

export async function listEvents(
  endpointId: string,
  query: {
    method?: string;
    status?: number;
    verification?: "valid" | "invalid" | "none";
    q?: string;
    from?: string;
    to?: string;
    cursor?: string;
  },
): Promise<{ events: EventSummary[]; nextCursor: string | null }> {
  const and: Prisma.EventWhereInput[] = [{ endpointId }];
  if (query.method && query.method !== "ALL") and.push({ method: query.method.toUpperCase() });
  if (query.status) and.push({ responseStatus: query.status });
  if (query.verification === "valid" || query.verification === "invalid") {
    and.push({ verificationStatus: query.verification });
  }
  if (query.verification === "none") and.push({ verificationStatus: null });
  if (query.from) and.push({ createdAt: { gte: new Date(query.from) } });
  if (query.to) and.push({ createdAt: { lte: new Date(query.to) } });
  if (query.q?.trim()) {
    const q = query.q.trim();
    and.push({
      OR: [
        { bodyText: { contains: q, mode: "insensitive" } },
        { headersText: { contains: q, mode: "insensitive" } },
        { path: { contains: q, mode: "insensitive" } },
      ],
    });
  }
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  if (cursor) {
    and.push({
      OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
    });
  }

  const rows = await prisma.event.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 51,
    select: EVENT_SUMMARY_SELECT,
  });
  const page = rows.slice(0, 50);
  const last = page.at(-1);
  const nextCursor = rows.length > 50 && last ? encodeCursor(last.createdAt, last.id) : null;
  return { events: page.map(toSummary), nextCursor };
}

export async function getEvent(
  endpointId: string,
  eventId: string,
): Promise<(Event & { replays: Replay[]; replaySchedules: ReplaySchedule[] }) | null> {
  return prisma.event.findFirst({
    where: { id: eventId, endpointId },
    include: {
      replays: { orderBy: { createdAt: "desc" }, take: 20 },
      replaySchedules: { orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
}

export async function getOwnedEvent(req: Request, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      endpoint: true,
      replays: { orderBy: { createdAt: "desc" }, take: 20 },
      replaySchedules: { orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  if (!event) return null;
  const allowed = await authorizeEndpoint(req, event.endpoint);
  if (!allowed) return null;
  return event;
}

export async function latestEventId(endpointId: string): Promise<string | null> {
  const row = await prisma.event.findFirst({
    where: { endpointId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return row?.id ?? null;
}

export const EVENTS_AFTER_PAGE_SIZE = 200;

export async function* paginateEventsAfter(
  endpointId: string,
  afterEventId: string,
  options?: { pageSize?: number; signal?: AbortSignal },
): AsyncGenerator<EventSummaryRow[]> {
  const pageSize = Math.max(1, options?.pageSize ?? EVENTS_AFTER_PAGE_SIZE);
  const initial = await prisma.event.findFirst({
    where: { id: afterEventId, endpointId },
    select: { id: true, createdAt: true },
  });
  if (!initial) return;

  let cursor: { id: string; createdAt: Date } = initial;
  while (!options?.signal?.aborted) {
    const batch = await prisma.event.findMany({
      where: {
        endpointId,
        OR: [
          { createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: cursor.id } },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: pageSize,
      select: EVENT_SUMMARY_SELECT,
    });
    if (batch.length === 0) break;
    yield batch;
    if (batch.length < pageSize) break;
    const last = batch[batch.length - 1]!;
    cursor = { id: last.id, createdAt: last.createdAt };
  }
}

export async function listEventsAfter(endpointId: string, afterEventId: string): Promise<EventSummaryRow[]> {
  const events: EventSummaryRow[] = [];
  for await (const batch of paginateEventsAfter(endpointId, afterEventId)) {
    events.push(...batch);
  }
  return events;
}

export function toSummary(event: EventSummaryRow): EventSummary {
  const verification = asVerification(event.verification);
  return {
    id: event.id,
    method: event.method,
    path: event.path,
    query: asPairs(event.query),
    contentType: event.contentType,
    bodyPreview: event.bodyPreview,
    bodySize: event.bodySize,
    bodyTruncated: event.bodyTruncated,
    sourceIp: event.sourceIp,
    responseStatus: event.responseStatus,
    verification,
    createdAt: event.createdAt.toISOString(),
  };
}

export function toDetail(event: Event & { replays: Replay[]; replaySchedules?: ReplaySchedule[] }): EventDetail {
  const body = Buffer.from(event.body);
  return {
    ...toSummary(event),
    headers: asPairs(event.headers),
    bodyText: event.bodyText,
    bodyBase64: body.toString("base64"),
    replays: event.replays.map(toReplay),
    schedules: (event.replaySchedules ?? []).map(toReplaySchedule),
  };
}

export function toReplay(replay: Replay): ReplayView {
  const responseBody = replay.responseBody ? Buffer.from(replay.responseBody) : null;
  return {
    id: replay.id,
    targetUrl: replay.targetUrl,
    method: replay.method,
    requestHeaders: asPairs(replay.requestHeaders),
    responseStatus: replay.responseStatus,
    responseHeaders: asPairs(replay.responseHeaders),
    responseBodyText: responseBody ? decodeUtf8(responseBody) : null,
    responseTruncated: replay.responseTruncated,
    latencyMs: replay.latencyMs,
    error: replay.error,
    source:
      replay.source === "forward"
        ? "forward"
        : replay.source === "scheduled_retry"
          ? "scheduled_retry"
          : "replay",
    scheduleId: replay.scheduleId ?? null,
    attemptNumber: replay.attemptNumber,
    createdAt: replay.createdAt.toISOString(),
  };
}

export function toReplaySchedule(schedule: ReplaySchedule): ReplayScheduleView {
  const strategy: BackoffStrategy = schedule.backoffStrategy === "fixed" ? "fixed" : "exponential";
  const status = (["pending", "running", "succeeded", "exhausted", "stopped"].includes(schedule.status)
    ? schedule.status
    : "pending") as ReplayScheduleStatus;
  return {
    id: schedule.id,
    endpointId: schedule.endpointId,
    eventId: schedule.eventId,
    targetUrl: schedule.targetUrl,
    method: schedule.method,
    backoffStrategy: strategy,
    initialDelaySeconds: schedule.initialDelaySeconds,
    maxDelaySeconds: schedule.maxDelaySeconds,
    maxAttempts: schedule.maxAttempts,
    attemptCount: schedule.attemptCount,
    status,
    lastReplayId: schedule.lastReplayId,
    lastError: schedule.lastError,
    lastStatus: schedule.lastStatus,
    nextRunAt: schedule.nextRunAt?.toISOString() ?? null,
    stoppedAt: schedule.stoppedAt?.toISOString() ?? null,
    completedAt: schedule.completedAt?.toISOString() ?? null,
    createdAt: schedule.createdAt.toISOString(),
    updatedAt: schedule.updatedAt.toISOString(),
  };
}

export function buildBodyPreview(text: string | null, truncated: boolean, size: number): string {
  if (size === 0) return "";
  if (text === null) return truncated ? "Binary body, truncated" : "Binary body";
  const slice = text.slice(0, 180);
  return text.length > 180 || truncated ? `${slice}…` : slice;
}

export function asPairs(value: unknown): HeaderPair[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const name = "name" in item ? item.name : null;
    const headerValue = "value" in item ? item.value : null;
    if (typeof name !== "string" || typeof headerValue !== "string") return [];
    return [{ name, value: headerValue }];
  });
}

export function asVerification(value: unknown): VerificationResult | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<VerificationResult>;
  if (record.status !== "valid" && record.status !== "invalid") return null;
  if (!record.provider || !record.reason || !record.summary || !record.detail) return null;
  if (!Array.isArray(record.checks)) return null;
  return record as VerificationResult;
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const split = decoded.indexOf("|");
    if (split <= 0) return null;
    const createdAt = new Date(decoded.slice(0, split));
    const id = decoded.slice(split + 1);
    if (Number.isNaN(createdAt.getTime()) || !id) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

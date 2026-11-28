import { Prisma, type Event } from "@prisma/client";
import { createAlert } from "./alerts";
import { publish } from "./bus";
import { asPairs, toReplay } from "./capture";
import { generateId } from "./crypto";
import { prisma } from "./db";
import { isHopByHop } from "./headers";
import { performReplay, type ReplayOutcome } from "./outbound";
import { isSensitiveHeader } from "./redact";
import { createScheduleForFailedReplay, isReplayFailure, type RetryPolicy } from "./retries";
import { assertReplayTarget, SsrfError } from "./ssrf";
import type { HeaderPair, ReplayScheduleView, ReplayView } from "./types";

const REPLAY_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export { performReplay };

export async function replayCapturedEvent(input: {
  event: Event;
  targetUrl: string;
  method?: string;
  headers?: HeaderPair[];
  body?: string;
  includeSensitive?: boolean;
  retry?: RetryPolicy;
}): Promise<{ replay: ReplayView; schedule: ReplayScheduleView | null }> {
  const method = (input.method || input.event.method || "POST").toUpperCase();
  if (!REPLAY_METHODS.has(method)) {
    throw new SsrfError("Replay supports GET, POST, PUT, PATCH, DELETE, HEAD, and OPTIONS.");
  }

  const sourceHeaders = input.headers ?? asPairs(input.event.headers);
  const headers = sourceHeaders.filter((header) => {
    if (isHopByHop(header.name)) return false;
    if (!input.headers && !input.includeSensitive && isSensitiveHeader(header.name)) return false;
    return true;
  });
  const body = method === "GET" || method === "HEAD"
    ? Buffer.alloc(0)
    : input.body !== undefined
      ? Buffer.from(input.body, "utf8")
      : Buffer.from(input.event.body);

  let outcome: ReplayOutcome;
  try {
    await assertReplayTarget(input.targetUrl);
    outcome = await performReplay({ url: input.targetUrl, method, headers, body });
  } catch (error) {
    outcome = {
      responseStatus: null,
      responseHeaders: [],
      responseBody: Buffer.alloc(0),
      responseTruncated: false,
      latencyMs: 0,
      error: error instanceof Error ? error.message : "Replay failed.",
    };
  }

  const replay = await prisma.replay.create({
    data: {
      id: generateId("rpl", 12),
      eventId: input.event.id,
      targetUrl: input.targetUrl,
      method,
      requestHeaders: headers as Prisma.InputJsonValue,
      requestBody: new Uint8Array(body),
      responseStatus: outcome.responseStatus,
      responseHeaders: outcome.responseHeaders as Prisma.InputJsonValue,
      responseBody: new Uint8Array(outcome.responseBody),
      responseTruncated: outcome.responseTruncated,
      latencyMs: outcome.latencyMs,
      error: outcome.error,
    },
  });

  if (isReplayFailure(outcome)) {
    const failureMessage = outcome.error || `The target returned HTTP ${outcome.responseStatus}.`;
    try {
      await createAlert({
        endpointId: input.event.endpointId,
        eventId: input.event.id,
        type: "replay_failure",
        title: "Webhook replay failed",
        message: failureMessage.slice(0, 500),
      });
    } catch (error) {
      console.error(error instanceof Error ? `alert creation failed: ${error.message}` : "alert creation failed");
    }
  }

  let policy: RetryPolicy | undefined = input.retry;
  if (!policy && isReplayFailure(outcome)) {
    const endpoint = await prisma.endpoint.findUnique({
      where: { id: input.event.endpointId },
      select: {
        retryMaxAttempts: true,
        retryBackoffStrategy: true,
        retryInitialDelaySeconds: true,
        retryMaxDelaySeconds: true,
      },
    });
    if (endpoint && endpoint.retryMaxAttempts > 1) {
      policy = {
        maxAttempts: endpoint.retryMaxAttempts,
        backoffStrategy: endpoint.retryBackoffStrategy === "fixed" ? "fixed" : "exponential",
        initialDelaySeconds: endpoint.retryInitialDelaySeconds,
        maxDelaySeconds: endpoint.retryMaxDelaySeconds,
      };
    }
  }

  const schedule = policy
    ? await createScheduleForFailedReplay({
        endpointId: input.event.endpointId,
        eventId: input.event.id,
        replayId: replay.id,
        targetUrl: input.targetUrl,
        method,
        headers,
        body,
        outcome,
        policy,
      })
    : null;

  return { replay: toReplay(replay), schedule };
}

export async function recordForward(input: {
  event: Event;
  targetUrl: string;
  method: string;
  responseStatus: number | null;
  responseHeaders: HeaderPair[];
  responseBody: Buffer;
  responseTruncated: boolean;
  latencyMs: number;
  error: string | null;
}): Promise<ReplayView> {
  const replay = await prisma.replay.create({
    data: {
      id: generateId("rpl", 12),
      eventId: input.event.id,
      targetUrl: input.targetUrl,
      method: input.method.toUpperCase(),
      requestHeaders: asPairs(input.event.headers) as Prisma.InputJsonValue,
      requestBody: new Uint8Array(Buffer.from(input.event.body)),
      responseStatus: input.responseStatus,
      responseHeaders: input.responseHeaders as Prisma.InputJsonValue,
      responseBody: new Uint8Array(input.responseBody),
      responseTruncated: input.responseTruncated,
      latencyMs: input.latencyMs,
      error: input.error,
      source: "forward",
    },
  });
  if (input.error || (input.responseStatus !== null && input.responseStatus >= 400)) {
    const failureMessage = input.error || `The target returned HTTP ${input.responseStatus}.`;
    try {
      await createAlert({
        endpointId: input.event.endpointId,
        eventId: input.event.id,
        type: "replay_failure",
        title: "Webhook forwarding failed",
        message: failureMessage.slice(0, 500),
      });
    } catch (error) {
      console.error(error instanceof Error ? `alert creation failed: ${error.message}` : "alert creation failed");
    }
  }
  publish(input.event.endpointId, { type: "refresh" });
  return toReplay(replay);
}

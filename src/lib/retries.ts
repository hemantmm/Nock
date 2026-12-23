import { Prisma, type Replay, type ReplaySchedule } from "@prisma/client";
import { createAlert } from "./alerts";
import { publish } from "./bus";
import { asPairs, toReplay, toReplaySchedule } from "./capture";
import { generateId } from "./crypto";
import { prisma } from "./db";
import { HttpError } from "./http";
import { performReplay, type ReplayOutcome } from "./outbound";
import { assertReplayTarget } from "./ssrf";
import type { BackoffStrategy, HeaderPair, ReplayScheduleView, ReplayView } from "./types";

export type RetryPolicy = {
  maxAttempts: number;
  backoffStrategy: BackoffStrategy;
  initialDelaySeconds: number;
  maxDelaySeconds: number;
};

export const DEFAULT_RETRY_BATCH_SIZE = 20;
export const DEFAULT_RETRY_CONCURRENCY = 5;
export const STALE_RUNNING_MS = 2 * 60 * 1000;
export const LEASE_RENEW_INTERVAL_MS = 30 * 1000;

const globalRetries = globalThis as typeof globalThis & {
  __hooktraceRetries?: ReturnType<typeof setInterval>;
};

function nextLockTimestamp(previous?: Date): Date {
  const now = Date.now();
  if (!previous) return new Date(now);
  return new Date(Math.max(now, previous.getTime() + 1));
}

export function isReplayFailure(outcome: { error: string | null; responseStatus: number | null }): boolean {
  return outcome.error !== null || outcome.responseStatus === null || outcome.responseStatus >= 400;
}

export function computeBackoffDelaySeconds(input: {
  strategy: BackoffStrategy;
  initialDelaySeconds: number;
  maxDelaySeconds: number;
  failedAttempts: number;
}): number {
  const initial = Math.max(1, input.initialDelaySeconds);
  const cap = Math.max(initial, input.maxDelaySeconds);
  const attempts = Math.max(1, input.failedAttempts);
  if (input.strategy === "fixed") {
    return Math.min(initial, cap);
  }
  const exponent = Math.min(attempts - 1, 20);
  return Math.min(Math.round(initial * Math.pow(2, exponent)), cap);
}

export async function createScheduleForFailedReplay(input: {
  endpointId: string;
  eventId: string;
  replayId: string;
  targetUrl: string;
  method: string;
  headers: HeaderPair[];
  body: Buffer;
  outcome: ReplayOutcome;
  policy: RetryPolicy;
}): Promise<ReplayScheduleView | null> {
  if (input.policy.maxAttempts <= 1 || !isReplayFailure(input.outcome)) {
    return null;
  }

  const delaySeconds = computeBackoffDelaySeconds({
    strategy: input.policy.backoffStrategy,
    initialDelaySeconds: input.policy.initialDelaySeconds,
    maxDelaySeconds: input.policy.maxDelaySeconds,
    failedAttempts: 1,
  });
  const nextRunAt = new Date(Date.now() + delaySeconds * 1000);
  const lastError = input.outcome.error || `The target returned HTTP ${input.outcome.responseStatus}.`;

  const schedule = await prisma.$transaction(async (tx) => {
    const created = await tx.replaySchedule.create({
      data: {
        id: generateId("sch", 12),
        endpointId: input.endpointId,
        eventId: input.eventId,
        targetUrl: input.targetUrl,
        method: input.method,
        requestHeaders: input.headers as Prisma.InputJsonValue,
        requestBody: new Uint8Array(input.body),
        backoffStrategy: input.policy.backoffStrategy,
        initialDelaySeconds: input.policy.initialDelaySeconds,
        maxDelaySeconds: input.policy.maxDelaySeconds,
        maxAttempts: input.policy.maxAttempts,
        attemptCount: 1,
        status: "pending",
        lastReplayId: input.replayId,
        lastError: lastError.slice(0, 500),
        lastStatus: input.outcome.responseStatus,
        nextRunAt,
      },
    });
    await tx.replay.update({
      where: { id: input.replayId },
      data: { scheduleId: created.id, attemptNumber: 1 },
    });
    return created;
  });

  publish(input.endpointId, { type: "refresh" });
  return toReplaySchedule(schedule);
}

export async function listEndpointSchedules(
  endpointId: string,
  status: "active" | "all" = "all",
): Promise<ReplayScheduleView[]> {
  const rows = await prisma.replaySchedule.findMany({
    where: {
      endpointId,
      ...(status === "active" ? { status: { in: ["pending", "running"] } } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    take: 50,
  });
  return rows.map(toReplaySchedule);
}

export async function stopReplaySchedule(endpointId: string, scheduleId: string): Promise<ReplayScheduleView> {
  const existing = await prisma.replaySchedule.findFirst({
    where: { id: scheduleId, endpointId },
  });
  if (!existing) throw new HttpError(404, "Retry schedule not found.");
  if (existing.status === "succeeded" || existing.status === "exhausted") {
    throw new HttpError(409, "This retry schedule has already finished.");
  }
  if (existing.status === "stopped") {
    return toReplaySchedule(existing);
  }
  const updated = await prisma.replaySchedule.update({
    where: { id: existing.id },
    data: {
      status: "stopped",
      nextRunAt: null,
      stoppedAt: new Date(),
    },
  });
  publish(endpointId, { type: "refresh" });
  return toReplaySchedule(updated);
}

export async function retryScheduleNow(
  endpointId: string,
  scheduleId: string,
): Promise<{ schedule: ReplayScheduleView; replay: ReplayView }> {
  const claimed = await prisma.$transaction(async (tx) => {
    const existing = await tx.replaySchedule.findFirst({
      where: { id: scheduleId, endpointId },
    });
    if (!existing) throw new HttpError(404, "Retry schedule not found.");
    if (existing.status === "running") {
      throw new HttpError(409, "A retry attempt is already running.");
    }
    if (existing.status === "succeeded") {
      throw new HttpError(409, "This replay already succeeded.");
    }
    const claimAt = nextLockTimestamp(existing.updatedAt);
    const updated = await tx.replaySchedule.updateMany({
      where: { id: existing.id, status: existing.status, updatedAt: existing.updatedAt },
      data: { status: "running", updatedAt: claimAt },
    });
    if (updated.count === 0) {
      throw new HttpError(409, "Could not claim retry schedule. Try again.");
    }
    return {
      schedule: { ...existing, status: "running", updatedAt: claimAt },
      previousStatus: existing.status,
    };
  });

  const result = await executeScheduleAttempt(claimed.schedule, "replay", claimed.previousStatus === "stopped");
  return { schedule: result.schedule, replay: result.replay! };
}

async function claimNextDueSchedule(): Promise<ReplaySchedule | null> {
  const rows = await prisma.$queryRaw<ReplaySchedule[]>`
    UPDATE "ReplaySchedule" AS s
    SET "status" = 'running',
        "updatedAt" = GREATEST(DATE_TRUNC('milliseconds', NOW() AT TIME ZONE 'UTC'), s."updatedAt" + INTERVAL '1 millisecond')
    FROM (
      SELECT "id"
      FROM "ReplaySchedule"
      WHERE "status" = 'pending'
        AND "nextRunAt" IS NOT NULL
        AND "nextRunAt" <= NOW() AT TIME ZONE 'UTC'
      ORDER BY "nextRunAt" ASC, "id" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    ) AS due
    WHERE s."id" = due."id"
    RETURNING s.*
  `;
  return rows[0] ?? null;
}

export async function processDueRetries(
  batchSize = DEFAULT_RETRY_BATCH_SIZE,
  options?: { concurrency?: number },
): Promise<{
  processed: number;
  succeeded: number;
  rescheduled: number;
  exhausted: number;
  skipped: number;
}> {
  const limit = Math.max(1, Math.floor(batchSize));
  const concurrency = Math.max(
    1,
    Math.min(limit, Math.floor(options?.concurrency ?? DEFAULT_RETRY_CONCURRENCY)),
  );

  await recoverStaleRunningSchedules();

  let claimedCount = 0;
  let processed = 0;
  let succeeded = 0;
  let rescheduled = 0;
  let exhausted = 0;
  let skipped = 0;
  let drained = false;
  let hasError = false;
  let firstError: unknown = null;

  const worker = async () => {
    while (!drained && !hasError) {
      if (claimedCount >= limit) return;
      claimedCount += 1;

      let schedule: ReplaySchedule | null;
      try {
        schedule = await claimNextDueSchedule();
      } catch (error) {
        claimedCount -= 1;
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        return;
      }

      if (!schedule) {
        claimedCount -= 1;
        drained = true;
        return;
      }

      try {
        const result = await executeScheduleAttempt(schedule, "scheduled_retry", false);
        processed += 1;
        if (!result.committed) skipped += 1;
        else if (result.schedule.status === "succeeded") succeeded += 1;
        else if (result.schedule.status === "pending") rescheduled += 1;
        else if (result.schedule.status === "exhausted") exhausted += 1;
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (hasError) throw firstError;

  return { processed, succeeded, rescheduled, exhausted, skipped };
}

export async function recoverStaleRunningSchedules(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_RUNNING_MS);
  const stale = await prisma.replaySchedule.findMany({
    where: { status: "running", updatedAt: { lt: cutoff } },
    take: 50,
  });
  let recovered = 0;
  for (const item of stale) {
    const exhausted = item.attemptCount >= item.maxAttempts;
    const recoveredAt = nextLockTimestamp(item.updatedAt);
    const updated = await prisma.replaySchedule.updateMany({
      where: { id: item.id, status: "running", updatedAt: item.updatedAt },
      data: exhausted
        ? { status: "exhausted", nextRunAt: null, completedAt: recoveredAt, updatedAt: recoveredAt }
        : { status: "pending", nextRunAt: recoveredAt, updatedAt: recoveredAt },
    });
    recovered += updated.count;
  }
  return recovered;
}

async function executeScheduleAttempt(
  schedule: ReplaySchedule,
  source: "replay" | "scheduled_retry",
  keepStoppedOnFailure: boolean,
): Promise<{ committed: boolean; schedule: ReplayScheduleView; replay: ReplayView | null }> {
  const headers = asPairs(schedule.requestHeaders);
  const body = Buffer.from(schedule.requestBody);

  let currentLockAt = schedule.updatedAt;
  let renewInFlight: Promise<void> | null = null;
  let stoppedRenewing = false;
  let lockLost = false;

  const renewLease = () => {
    if (stoppedRenewing || lockLost || renewInFlight) return;
    const expectedLockAt = currentLockAt;
    const nextLockAt = nextLockTimestamp(expectedLockAt);
    renewInFlight = prisma.replaySchedule
      .updateMany({
        where: { id: schedule.id, status: "running", updatedAt: expectedLockAt },
        data: { updatedAt: nextLockAt },
      })
      .then((res) => {
        if (res.count === 1) {
          currentLockAt = nextLockAt;
        } else {
          lockLost = true;
          stoppedRenewing = true;
        }
      })
      .catch(() => {
        // Retry on the next interval; the final CAS update protects correctness.
      })
      .finally(() => {
        renewInFlight = null;
      });
  };

  const leaseTimer = setInterval(renewLease, LEASE_RENEW_INTERVAL_MS);
  leaseTimer.unref?.();

  let outcome: ReplayOutcome;
  try {
    await assertReplayTarget(schedule.targetUrl);
    outcome = await performReplay({
      url: schedule.targetUrl,
      method: schedule.method,
      headers,
      body,
    });
  } catch (error) {
    outcome = {
      responseStatus: null,
      responseHeaders: [],
      responseBody: Buffer.alloc(0),
      responseTruncated: false,
      latencyMs: 0,
      error: error instanceof Error ? error.message : "Replay failed.",
    };
  } finally {
    stoppedRenewing = true;
    clearInterval(leaseTimer);
    if (renewInFlight) {
      await renewInFlight;
    }
  }

  const nextAttempt = schedule.attemptCount + 1;
  const replayId = generateId("rpl", 12);
  const failed = isReplayFailure(outcome);
  const strategy: BackoffStrategy = schedule.backoffStrategy === "fixed" ? "fixed" : "exponential";
  const lastError = failed
    ? (outcome.error || `The target returned HTTP ${outcome.responseStatus}.`).slice(0, 500)
    : null;

  const now = new Date();
  let nextStatus: ReplayScheduleView["status"];
  let nextRunAt: Date | null = null;
  let completedAt: Date | null = null;

  if (!failed) {
    nextStatus = "succeeded";
    completedAt = now;
  } else if (keepStoppedOnFailure) {
    nextStatus = "stopped";
  } else if (nextAttempt >= schedule.maxAttempts) {
    nextStatus = "exhausted";
    completedAt = now;
  } else {
    nextStatus = "pending";
    const delaySeconds = computeBackoffDelaySeconds({
      strategy,
      initialDelaySeconds: schedule.initialDelaySeconds,
      maxDelaySeconds: schedule.maxDelaySeconds,
      failedAttempts: nextAttempt,
    });
    nextRunAt = new Date(now.getTime() + delaySeconds * 1000);
  }

  // Only transition out of 'running' when we still hold this attempt's lock timestamp,
  // so a concurrent Stop or stale-attempt recovery/reclaim is never overwritten.
  const finishAt = nextLockTimestamp(currentLockAt);
  const commit = await prisma.$transaction(async (tx) => {
    const updated = lockLost
      ? { count: 0 }
      : await tx.replaySchedule.updateMany({
          where: { id: schedule.id, status: "running", updatedAt: currentLockAt },
          data: {
            attemptCount: nextAttempt,
            status: nextStatus,
            lastReplayId: replayId,
            lastError,
            lastStatus: outcome.responseStatus,
            nextRunAt,
            completedAt,
            updatedAt: finishAt,
          },
        });
    const committed = updated.count === 1;
    let replay: Replay | null = null;
    if (committed || source === "replay") {
      replay = await tx.replay.create({
        data: {
          id: replayId,
          eventId: schedule.eventId,
          scheduleId: schedule.id,
          attemptNumber: nextAttempt,
          targetUrl: schedule.targetUrl,
          method: schedule.method,
          requestHeaders: headers as Prisma.InputJsonValue,
          requestBody: new Uint8Array(body),
          responseStatus: outcome.responseStatus,
          responseHeaders: outcome.responseHeaders as Prisma.InputJsonValue,
          responseBody: new Uint8Array(outcome.responseBody),
          responseTruncated: outcome.responseTruncated,
          latencyMs: outcome.latencyMs,
          error: outcome.error,
          source,
        },
      });
    }
    const latest = await tx.replaySchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    return { committed, replay, latest };
  });

  if (commit.committed && failed) {
    try {
      await createAlert({
        endpointId: schedule.endpointId,
        eventId: schedule.eventId,
        type: "replay_failure",
        title: source === "scheduled_retry" ? `Scheduled retry #${nextAttempt} failed` : "Webhook replay failed",
        message: lastError ?? "Replay failed.",
      });
    } catch (error) {
      console.error(error instanceof Error ? `alert creation failed: ${error.message}` : "alert creation failed");
    }
  }

  if (commit.committed) {
    publish(schedule.endpointId, { type: "refresh" });
  }

  return {
    committed: commit.committed,
    schedule: toReplaySchedule(commit.latest),
    replay: commit.replay ? toReplay(commit.replay) : null,
  };
}

export function startRetryScheduler(): void {
  if (globalRetries.__hooktraceRetries) return;
  const run = () => {
    void processDueRetries().catch((error: unknown) => {
      console.error(error instanceof Error ? `retry scheduler failed: ${error.message}` : "retry scheduler failed");
    });
  };
  const kick = setTimeout(run, 10_000);
  const timer = setInterval(run, 15_000);
  kick.unref();
  timer.unref();
  globalRetries.__hooktraceRetries = timer;
}

import type { Replay, ReplaySchedule } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

let schedules: ReplaySchedule[] = [];
let replays: Replay[] = [];
let alerts: Array<{ endpointId: string; eventId: string | null; title: string }> = [];
let published: string[] = [];
let claimCalls = 0;
let claimErrorOnCall: number | null = null;
let performReplayImpl: (input: { url: string; method: string }) => Promise<{
  responseStatus: number | null;
  responseHeaders: Array<{ name: string; value: string }>;
  responseBody: Buffer;
  responseTruncated: boolean;
  latencyMs: number;
  error: string | null;
}>;

function matchesWhere(
  row: ReplaySchedule,
  where: { id?: string; endpointId?: string; status?: string; updatedAt?: Date | { lt: Date } },
): boolean {
  if (where.id !== undefined && row.id !== where.id) return false;
  if (where.endpointId !== undefined && row.endpointId !== where.endpointId) return false;
  if (where.status !== undefined && row.status !== where.status) return false;
  if (where.updatedAt instanceof Date) {
    if (row.updatedAt.getTime() !== where.updatedAt.getTime()) return false;
  } else if (where.updatedAt && "lt" in where.updatedAt) {
    if (!(row.updatedAt.getTime() < where.updatedAt.lt.getTime())) return false;
  }
  return true;
}

const mockReplaySchedule = {
  findFirst: async (args: { where: { id?: string; endpointId?: string } }) => {
    const found = schedules.find((row) => matchesWhere(row, args.where));
    return found ? { ...found } : null;
  },
  findUniqueOrThrow: async (args: { where: { id: string } }) => {
    const found = schedules.find((row) => row.id === args.where.id);
    if (!found) throw new Error(`Missing schedule ${args.where.id}`);
    return { ...found };
  },
  findMany: async (args: { where: { status?: string; updatedAt?: { lt: Date } }; take?: number }) => {
    return schedules
      .filter((row) => matchesWhere(row, args.where))
      .slice(0, args.take ?? schedules.length)
      .map((row) => ({ ...row }));
  },
  updateMany: async (args: {
    where: { id?: string; status?: string; updatedAt?: Date };
    data: Partial<ReplaySchedule>;
  }) => {
    let count = 0;
    for (const row of schedules) {
      if (!matchesWhere(row, args.where)) continue;
      Object.assign(row, args.data);
      if (!args.data.updatedAt) row.updatedAt = new Date();
      count += 1;
    }
    return { count };
  },
};

const mockReplay = {
  create: async (args: { data: Omit<Replay, "createdAt"> }) => {
    const created: Replay = { ...args.data, createdAt: new Date() };
    replays.push(created);
    return created;
  },
};

const mockPrisma = {
  replaySchedule: mockReplaySchedule,
  replay: mockReplay,
  $queryRaw: async () => {
    claimCalls += 1;
    if (claimErrorOnCall !== null && claimCalls === claimErrorOnCall) {
      throw new Error("simulated claim failure");
    }
    const now = Date.now();
    const candidate = schedules
      .filter((row) => row.status === "pending" && row.nextRunAt && row.nextRunAt.getTime() <= now)
      .sort((a, b) => a.nextRunAt!.getTime() - b.nextRunAt!.getTime() || (a.id < b.id ? -1 : 1))[0];
    if (!candidate) return [];
    candidate.status = "running";
    candidate.updatedAt = new Date(Math.max(now, candidate.updatedAt.getTime() + 1));
    return [{ ...candidate }];
  },
  $transaction: async <T>(fn: (tx: { replaySchedule: typeof mockReplaySchedule; replay: typeof mockReplay }) => Promise<T>) => {
    return fn({ replaySchedule: mockReplaySchedule, replay: mockReplay });
  },
};

vi.mock("../../src/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("../../src/lib/outbound", () => ({
  performReplay: async (input: { url: string; method: string }) => performReplayImpl(input),
}));
vi.mock("../../src/lib/ssrf", () => ({
  assertReplayTarget: async (url: string) => new URL(url),
}));
vi.mock("../../src/lib/alerts", () => ({
  createAlert: async (input: { endpointId: string; eventId: string | null; title: string }) => {
    alerts.push(input);
  },
}));
vi.mock("../../src/lib/bus", () => ({
  publish: (endpointId: string) => {
    published.push(endpointId);
  },
}));

const {
  LEASE_RENEW_INTERVAL_MS,
  STALE_RUNNING_MS,
  processDueRetries,
  recoverStaleRunningSchedules,
  retryScheduleNow,
} = await import("../../src/lib/retries");

function makeSchedule(index: number, overrides: Partial<ReplaySchedule> = {}): ReplaySchedule {
  const past = new Date(Date.now() - 10_000 - (100 - index) * 100);
  return {
    id: `sch_${String(index).padStart(3, "0")}`,
    endpointId: "ep_test",
    eventId: `evt_${String(index).padStart(3, "0")}`,
    targetUrl: `https://example.com/hook/${index}`,
    method: "POST",
    requestHeaders: [],
    requestBody: new Uint8Array(),
    backoffStrategy: "fixed",
    initialDelaySeconds: 10,
    maxDelaySeconds: 60,
    maxAttempts: 3,
    attemptCount: 1,
    status: "pending",
    lastReplayId: null,
    lastError: null,
    lastStatus: 500,
    nextRunAt: past,
    stoppedAt: null,
    completedAt: null,
    createdAt: past,
    updatedAt: past,
    ...overrides,
  };
}

describe("retry bounded concurrency and per-attempt locking", () => {
  beforeEach(() => {
    schedules = [];
    replays = [];
    alerts = [];
    published = [];
    claimCalls = 0;
    claimErrorOnCall = null;
    performReplayImpl = async () => ({
      responseStatus: 200,
      responseHeaders: [],
      responseBody: Buffer.from("ok"),
      responseTruncated: false,
      latencyMs: 5,
      error: null,
    });
  });

  it("claims one schedule per worker slot and respects bounded concurrency and batchSize", async () => {
    schedules = Array.from({ length: 10 }, (_, i) => makeSchedule(i));

    let inFlight = 0;
    let maxInFlight = 0;
    let maxRunningAtOnce = 0;

    performReplayImpl = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const runningCount = schedules.filter((row) => row.status === "running").length;
      maxRunningAtOnce = Math.max(maxRunningAtOnce, runningCount);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return {
        responseStatus: 200,
        responseHeaders: [],
        responseBody: Buffer.from("ok"),
        responseTruncated: false,
        latencyMs: 15,
        error: null,
      };
    };

    const result = await processDueRetries(7, { concurrency: 3 });

    expect(result).toEqual({ processed: 7, succeeded: 7, rescheduled: 0, exhausted: 0, skipped: 0 });
    expect(maxInFlight).toBe(3);
    expect(maxRunningAtOnce).toBe(3);
    expect(schedules.filter((row) => row.status === "succeeded")).toHaveLength(7);
    expect(schedules.filter((row) => row.status === "pending")).toHaveLength(3);
    expect(replays).toHaveLength(7);
  });

  it("refuses to commit or emit alerts when a slow attempt loses its per-attempt lock", async () => {
    schedules = [makeSchedule(1)];
    const target = schedules[0]!;
    let otherWorkerLock: Date | null = null;

    performReplayImpl = async () => {
      // Simulate stale recovery + another worker reclaiming the schedule while this request is slow.
      target.updatedAt = new Date(target.updatedAt.getTime() + 5_000);
      otherWorkerLock = new Date(target.updatedAt.getTime());
      target.attemptCount = 2;
      return {
        responseStatus: 500,
        responseHeaders: [],
        responseBody: Buffer.from("fail"),
        responseTruncated: false,
        latencyMs: 25,
        error: null,
      };
    };

    const result = await processDueRetries(5, { concurrency: 2 });

    expect(result).toEqual({ processed: 1, succeeded: 0, rescheduled: 0, exhausted: 0, skipped: 1 });
    expect(target.status).toBe("running");
    expect(target.attemptCount).toBe(2);
    expect(target.updatedAt.getTime()).toBe(otherWorkerLock!.getTime());
    expect(replays).toHaveLength(0);
    expect(alerts).toHaveLength(0);
    expect(published).toHaveLength(0);
  });

  it("renews the lock lease during slow attempts so recovery does not reclaim active work", async () => {
    vi.useFakeTimers();
    try {
      schedules = [makeSchedule(1)];
      const target = schedules[0]!;
      let resolveReplay!: () => void;
      const replayPromise = new Promise<void>((resolve) => {
        resolveReplay = resolve;
      });

      performReplayImpl = async () => {
        await replayPromise;
        return {
          responseStatus: 200,
          responseHeaders: [],
          responseBody: Buffer.from("ok"),
          responseTruncated: false,
          latencyMs: 1000,
          error: null,
        };
      };

      const runPromise = processDueRetries(1, { concurrency: 1 });
      await vi.advanceTimersByTimeAsync(0);
      const initialLock = target.updatedAt.getTime();

      // Advance past the stale cutoff while the request is still running; heartbeat should keep it fresh.
      await vi.advanceTimersByTimeAsync(LEASE_RENEW_INTERVAL_MS * 2);
      expect(target.updatedAt.getTime()).toBeGreaterThan(initialLock);

      // Recovery must not reset the actively leased row.
      const recovered = await recoverStaleRunningSchedules();
      expect(recovered).toBe(0);
      expect(target.status).toBe("running");

      resolveReplay();
      const result = await runPromise;
      expect(result).toEqual({ processed: 1, succeeded: 1, rescheduled: 0, exhausted: 0, skipped: 0 });
      expect(target.status).toBe("succeeded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses updatedAt compare-and-swap during stale recovery", async () => {
    const staleAt = new Date(Date.now() - STALE_RUNNING_MS - 10_000);
    schedules = [makeSchedule(1, { status: "running", updatedAt: staleAt })];
    const target = schedules[0]!;

    const origUpdateMany = mockReplaySchedule.updateMany;
    let firstAttempt = true;
    mockReplaySchedule.updateMany = async (args) => {
      if (firstAttempt) {
        firstAttempt = false;
        // Simulate a concurrent lease renewal right before recovery attempts CAS.
        target.updatedAt = new Date();
      }
      return origUpdateMany(args);
    };

    try {
      const recovered = await recoverStaleRunningSchedules();
      expect(recovered).toBe(0);
      expect(target.status).toBe("running");
    } finally {
      mockReplaySchedule.updateMany = origUpdateMany;
    }
  });

  it("fences manual retries with updatedAt and preserves stopped status if stopped mid-flight", async () => {
    schedules = [makeSchedule(1, { status: "exhausted", attemptCount: 3 })];
    const target = schedules[0]!;

    performReplayImpl = async () => {
      // Simulate concurrent Stop during the manual retry request.
      target.status = "stopped";
      target.nextRunAt = null;
      target.updatedAt = new Date(target.updatedAt.getTime() + 1000);
      return {
        responseStatus: 200,
        responseHeaders: [],
        responseBody: Buffer.from("ok"),
        responseTruncated: false,
        latencyMs: 10,
        error: null,
      };
    };

    const result = await retryScheduleNow("ep_test", target.id);
    expect(result.schedule.status).toBe("stopped");
    expect(result.replay.responseStatus).toBe(200);
    expect(replays).toHaveLength(1);
    expect(published).toHaveLength(0);
  });

  it("stops claiming additional schedules and propagates error when a claim fails", async () => {
    schedules = Array.from({ length: 5 }, (_, i) => makeSchedule(i));
    claimErrorOnCall = 2;

    await expect(processDueRetries(5, { concurrency: 2 })).rejects.toThrow("simulated claim failure");
    expect(claimCalls).toBe(2);
  });
});

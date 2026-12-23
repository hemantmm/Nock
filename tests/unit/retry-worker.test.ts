import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_RETRY_WORKER_INTERVAL_MS,
  MIN_RETRY_WORKER_INTERVAL_MS,
  parseRetryWorkerConfig,
  runRetryWorkerLoop,
} from "../../src/lib/retry-worker";

describe("dedicated retry worker", () => {
  it("parses defaults, clamps invalid values, and caps concurrency to batchSize", () => {
    expect(parseRetryWorkerConfig({}, [])).toEqual({
      intervalMs: DEFAULT_RETRY_WORKER_INTERVAL_MS,
      batchSize: 20,
      concurrency: 5,
      runOnce: false,
    });

    expect(
      parseRetryWorkerConfig(
        {
          RETRY_WORKER_INTERVAL_MS: "250",
          RETRY_WORKER_BATCH_SIZE: "3",
          RETRY_WORKER_CONCURRENCY: "10",
        },
        ["--once"],
      ),
    ).toEqual({
      intervalMs: MIN_RETRY_WORKER_INTERVAL_MS,
      batchSize: 3,
      concurrency: 3,
      runOnce: true,
    });

    expect(
      parseRetryWorkerConfig(
        {
          RETRY_WORKER_INTERVAL_MS: "not-a-number",
          RETRY_WORKER_BATCH_SIZE: "0",
          RETRY_WORKER_CONCURRENCY: "-2",
        },
        [],
      ),
    ).toEqual({
      intervalMs: DEFAULT_RETRY_WORKER_INTERVAL_MS,
      batchSize: 1,
      concurrency: 1,
      runOnce: false,
    });
  });

  it("drains full batches immediately without sleeping and sleeps when idle", async () => {
    const controller = new AbortController();
    const sleeps: number[] = [];
    const results = [
      { processed: 2, succeeded: 2, rescheduled: 0, exhausted: 0, skipped: 0 },
      { processed: 1, succeeded: 1, rescheduled: 0, exhausted: 0, skipped: 0 },
    ];
    let callIndex = 0;

    const summary = await runRetryWorkerLoop({
      config: { intervalMs: 5_000, batchSize: 2, concurrency: 2, runOnce: false },
      signal: controller.signal,
      processTick: async () => results[callIndex++]!,
      sleep: async (ms) => {
        sleeps.push(ms);
        controller.abort();
      },
    });

    expect(summary).toEqual({ ticks: 2, processed: 3 });
    expect(sleeps).toEqual([5_000]);
  });

  it("backs off to intervalMs on tick errors and continues running", async () => {
    const controller = new AbortController();
    const errors: unknown[] = [];
    const sleeps: number[] = [];
    let attempt = 0;

    const summary = await runRetryWorkerLoop({
      config: { intervalMs: 2_000, batchSize: 5, concurrency: 2, runOnce: false },
      signal: controller.signal,
      processTick: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error("db timeout");
        return { processed: 1, succeeded: 1, rescheduled: 0, exhausted: 0, skipped: 0 };
      },
      onError: (err) => errors.push(err),
      sleep: async (ms) => {
        sleeps.push(ms);
        if (sleeps.length === 2) controller.abort();
      },
    });

    expect(errors).toHaveLength(1);
    expect(sleeps).toEqual([2_000, 2_000]);
    expect(summary).toEqual({ ticks: 2, processed: 1 });
  });

  it("executes a single tick and exits when runOnce is true", async () => {
    const controller = new AbortController();
    const sleep = vi.fn(async () => undefined);
    const summary = await runRetryWorkerLoop({
      config: { intervalMs: 5_000, batchSize: 10, concurrency: 3, runOnce: true },
      signal: controller.signal,
      processTick: async () => ({ processed: 10, succeeded: 10, rescheduled: 0, exhausted: 0, skipped: 0 }),
      sleep,
    });

    expect(summary).toEqual({ ticks: 1, processed: 10 });
    expect(sleep).not.toHaveBeenCalled();
  });
});

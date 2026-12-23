import {
  DEFAULT_RETRY_BATCH_SIZE,
  DEFAULT_RETRY_CONCURRENCY,
  processDueRetries,
} from "./retries";

export const DEFAULT_RETRY_WORKER_INTERVAL_MS = 5_000;
export const MIN_RETRY_WORKER_INTERVAL_MS = 1_000;

export type RetryWorkerConfig = {
  intervalMs: number;
  batchSize: number;
  concurrency: number;
  runOnce: boolean;
};

export type RetryTickResult = Awaited<ReturnType<typeof processDueRetries>>;

function parsePositiveInt(raw: string | undefined, fallback: number, min: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.floor(parsed));
}

export function parseRetryWorkerConfig(
  env: Record<string, string | undefined> = process.env,
  argv: string[] = [],
): RetryWorkerConfig {
  const intervalMs = parsePositiveInt(
    env.RETRY_WORKER_INTERVAL_MS,
    DEFAULT_RETRY_WORKER_INTERVAL_MS,
    MIN_RETRY_WORKER_INTERVAL_MS,
  );
  const batchSize = parsePositiveInt(env.RETRY_WORKER_BATCH_SIZE, DEFAULT_RETRY_BATCH_SIZE, 1);
  const rawConcurrency = parsePositiveInt(
    env.RETRY_WORKER_CONCURRENCY,
    DEFAULT_RETRY_CONCURRENCY,
    1,
  );
  const concurrency = Math.min(rawConcurrency, batchSize);
  const runOnce = argv.includes("--once");
  return { intervalMs, batchSize, concurrency, runOnce };
}

export async function runRetryWorkerLoop(options: {
  config: RetryWorkerConfig;
  signal: AbortSignal;
  processTick?: (batchSize: number, opts: { concurrency: number }) => Promise<RetryTickResult>;
  onTick?: (result: RetryTickResult) => void;
  onError?: (error: unknown) => void;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<{ ticks: number; processed: number }> {
  const processTick =
    options.processTick ?? ((batchSize, opts) => processDueRetries(batchSize, opts));
  const wait = options.sleep ?? sleepWithAbort;
  let ticks = 0;
  let processed = 0;

  while (!options.signal.aborted) {
    let tickProcessed = 0;
    let failed = false;
    try {
      const result = await processTick(options.config.batchSize, {
        concurrency: options.config.concurrency,
      });
      ticks += 1;
      tickProcessed = result.processed;
      processed += result.processed;
      options.onTick?.(result);
    } catch (error) {
      failed = true;
      ticks += 1;
      options.onError?.(error);
    }

    if (options.config.runOnce || options.signal.aborted) break;

    // Immediately drain another batch when the previous batch was full.
    if (!failed && tickProcessed >= options.config.batchSize) {
      continue;
    }
    await wait(options.config.intervalMs, options.signal);
  }

  return { ticks, processed };
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

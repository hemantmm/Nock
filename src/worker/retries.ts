import { prisma } from "../lib/db";
import { parseRetryWorkerConfig, runRetryWorkerLoop } from "../lib/retry-worker";

async function main() {
  const config = parseRetryWorkerConfig(process.env, process.argv.slice(2));
  const controller = new AbortController();

  const shutdown = (signalName: string) => {
    if (controller.signal.aborted) return;
    console.log(`[retry-worker] received ${signalName}, shutting down after current tick…`);
    controller.abort();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  console.log(
    `[retry-worker] started (interval=${config.intervalMs}ms, batchSize=${config.batchSize}, concurrency=${config.concurrency}, runOnce=${config.runOnce})`,
  );

  try {
    const summary = await runRetryWorkerLoop({
      config,
      signal: controller.signal,
      onTick: (result) => {
        if (result.processed > 0) {
          console.log(
            `[retry-worker] processed=${result.processed} succeeded=${result.succeeded} rescheduled=${result.rescheduled} exhausted=${result.exhausted} skipped=${result.skipped}`,
          );
        }
      },
      onError: (error) => {
        console.error(
          error instanceof Error
            ? `[retry-worker] tick failed: ${error.message}`
            : "[retry-worker] tick failed",
        );
      },
    });
    if (config.runOnce) {
      console.log(`[retry-worker] completed (ticks=${summary.ticks}, processed=${summary.processed})`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? `[retry-worker] fatal: ${error.message}` : "[retry-worker] fatal error");
  process.exitCode = 1;
});

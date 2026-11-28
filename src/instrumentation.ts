export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startCleanupScheduler } = await import("./lib/cleanup");
    const { startRetryScheduler } = await import("./lib/retries");
    startCleanupScheduler();
    startRetryScheduler();
  }
}

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startCleanupScheduler } = await import("./lib/cleanup");
    startCleanupScheduler();
    if (process.env.HOOKTRACE_DISABLE_INLINE_RETRIES !== "true") {
      const { startRetryScheduler } = await import("./lib/retries");
      startRetryScheduler();
    }
  }
}

import { prisma } from "./db";
import type { AnalyticsBucket, AnalyticsWindow, EndpointAnalytics } from "./types";

export function parseAnalyticsWindow(raw: string | null): AnalyticsWindow {
  if (raw === "24h" || raw === "7d" || raw === "30d") return raw;
  return "7d";
}

export async function getEndpointAnalytics(
  endpointId: string,
  window: AnalyticsWindow,
  now = new Date(),
): Promise<EndpointAnalytics> {
  const bucketMs = window === "24h" ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const bucketCount = window === "24h" ? 24 : window === "7d" ? 7 : 30;
  const alignedEnd = alignToBucket(now, bucketMs);
  const since = new Date(alignedEnd.getTime() - (bucketCount - 1) * bucketMs);

  const [events, replays, schedules, alerts] = await Promise.all([
    prisma.event.findMany({
      where: { endpointId, createdAt: { gte: since } },
      select: {
        method: true,
        responseStatus: true,
        verificationStatus: true,
        bodySize: true,
        bodyTruncated: true,
        createdAt: true,
      },
    }),
    prisma.replay.findMany({
      where: { event: { endpointId }, createdAt: { gte: since } },
      select: {
        responseStatus: true,
        latencyMs: true,
        error: true,
        source: true,
        createdAt: true,
      },
    }),
    prisma.replaySchedule.groupBy({
      by: ["status"],
      where: { endpointId, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.alert.findMany({
      where: { endpointId, createdAt: { gte: since } },
      select: { type: true, acknowledgedAt: true },
    }),
  ]);

  const buckets: AnalyticsBucket[] = [];
  const bucketMap = new Map<number, AnalyticsBucket>();
  for (let i = 0; i < bucketCount; i += 1) {
    const start = new Date(since.getTime() + i * bucketMs);
    const bucket: AnalyticsBucket = {
      start: start.toISOString(),
      label: formatBucketLabel(start, window),
      total: 0,
      valid: 0,
      invalid: 0,
      replaysSucceeded: 0,
      replaysFailed: 0,
    };
    buckets.push(bucket);
    bucketMap.set(start.getTime(), bucket);
  }

  let valid = 0;
  let invalid = 0;
  let unchecked = 0;
  let bodySizeSum = 0;
  let truncatedCount = 0;
  const methodCounts = new Map<string, number>();
  const statusCounts = new Map<number, number>();

  for (const ev of events) {
    if (ev.verificationStatus === "valid") valid += 1;
    else if (ev.verificationStatus === "invalid") invalid += 1;
    else unchecked += 1;

    bodySizeSum += ev.bodySize;
    if (ev.bodyTruncated) truncatedCount += 1;
    methodCounts.set(ev.method, (methodCounts.get(ev.method) ?? 0) + 1);
    statusCounts.set(ev.responseStatus, (statusCounts.get(ev.responseStatus) ?? 0) + 1);

    const key = alignToBucket(ev.createdAt, bucketMs).getTime();
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.total += 1;
      if (ev.verificationStatus === "valid") bucket.valid += 1;
      else if (ev.verificationStatus === "invalid") bucket.invalid += 1;
    }
  }

  let replaysSucceeded = 0;
  let replaysFailed = 0;
  let latencySum = 0;
  let latencyCount = 0;
  const bySource = { replay: 0, forward: 0, scheduled_retry: 0 };

  for (const r of replays) {
    const failed = r.error !== null || r.responseStatus === null || r.responseStatus >= 400;
    if (failed) replaysFailed += 1;
    else replaysSucceeded += 1;

    if (r.latencyMs !== null && r.latencyMs >= 0) {
      latencySum += r.latencyMs;
      latencyCount += 1;
    }
    if (r.source === "forward") bySource.forward += 1;
    else if (r.source === "scheduled_retry") bySource.scheduled_retry += 1;
    else bySource.replay += 1;

    const key = alignToBucket(r.createdAt, bucketMs).getTime();
    const bucket = bucketMap.get(key);
    if (bucket) {
      if (failed) bucket.replaysFailed += 1;
      else bucket.replaysSucceeded += 1;
    }
  }

  const scheduleSummary = { active: 0, succeeded: 0, exhausted: 0, stopped: 0 };
  for (const row of schedules) {
    if (row.status === "pending" || row.status === "running") scheduleSummary.active += row._count._all;
    else if (row.status === "succeeded") scheduleSummary.succeeded += row._count._all;
    else if (row.status === "exhausted") scheduleSummary.exhausted += row._count._all;
    else if (row.status === "stopped") scheduleSummary.stopped += row._count._all;
  }

  const alertByType = { signature_failure: 0, traffic_burst: 0, replay_failure: 0, test: 0 };
  let unacknowledged = 0;
  for (const alert of alerts) {
    if (!alert.acknowledgedAt) unacknowledged += 1;
    if (alert.type in alertByType) {
      alertByType[alert.type as keyof typeof alertByType] += 1;
    }
  }

  const checked = valid + invalid;
  const totalReplays = replaysSucceeded + replaysFailed;

  return {
    window,
    since: since.toISOString(),
    events: {
      total: events.length,
      valid,
      invalid,
      unchecked,
      verificationPassRate: checked > 0 ? Math.round((valid / checked) * 100) : null,
      avgBodySize: events.length > 0 ? Math.round(bodySizeSum / events.length) : 0,
      truncatedCount,
      methods: [...methodCounts.entries()]
        .map(([method, count]) => ({ method, count }))
        .sort((a, b) => b.count - a.count),
      responseStatuses: [...statusCounts.entries()]
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count),
    },
    replays: {
      total: totalReplays,
      succeeded: replaysSucceeded,
      failed: replaysFailed,
      successRate: totalReplays > 0 ? Math.round((replaysSucceeded / totalReplays) * 100) : null,
      avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
      bySource,
    },
    schedules: scheduleSummary,
    alerts: {
      total: alerts.length,
      unacknowledged,
      byType: alertByType,
    },
    buckets,
  };
}

function alignToBucket(date: Date, bucketMs: number): Date {
  return new Date(Math.floor(date.getTime() / bucketMs) * bucketMs);
}

function formatBucketLabel(date: Date, window: AnalyticsWindow): string {
  if (window === "24h") {
    return `${String(date.getUTCHours()).padStart(2, "0")}:00`;
  }
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return `${month}/${day}`;
}

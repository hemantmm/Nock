"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/client/api";
import { formatAnalyticsBucketLabel, formatAnalyticsBucketTooltip, formatBytes } from "@/lib/format";
import type { AnalyticsWindow, EndpointAnalytics } from "@/lib/types";

export function AnalyticsDialog({
  open,
  onOpenChange,
  endpointId,
  token,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpointId: string;
  token: string | null;
}) {
  const [windowRange, setWindowRange] = useState<AnalyticsWindow>("7d");
  const [data, setData] = useState<EndpointAnalytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api<EndpointAnalytics>(
        `/api/endpoints/${endpointId}/analytics?window=${windowRange}`,
        token,
      );
      setData(res);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load analytics.");
    } finally {
      setLoading(false);
    }
  }, [endpointId, token, windowRange]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const maxTraffic = Math.max(1, ...(data?.buckets.map((b) => b.total) ?? [1]));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BarChart3 className="size-4" /> Endpoint analytics
          </DialogTitle>
          <DialogDescription>
            Traffic volume, signature verification pass rate, and replay/forward success metrics.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(["24h", "7d", "30d"] as const).map((w) => (
              <Button
                key={w}
                type="button"
                size="sm"
                variant={windowRange === w ? "default" : "outline"}
                onClick={() => setWindowRange(w)}
              >
                {w === "24h" ? "Last 24h" : w === "7d" ? "Last 7 days" : "Last 30 days"}
              </Button>
            ))}
          </div>
          {loading && <span className="text-xs text-muted-foreground">Refreshing…</span>}
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {data && (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MetricCard label="Captured events" value={String(data.events.total)} sub={`Avg ${formatBytes(data.events.avgBodySize)}`} />
              <MetricCard
                label="Signature pass"
                value={data.events.verificationPassRate === null ? "—" : `${data.events.verificationPassRate}%`}
                sub={`${data.events.valid} valid · ${data.events.invalid} invalid`}
              />
              <MetricCard
                label="Replay success"
                value={data.replays.successRate === null ? "—" : `${data.replays.successRate}%`}
                sub={`${data.replays.succeeded} ok · ${data.replays.failed} failed`}
              />
              <MetricCard
                label="Avg replay latency"
                value={data.replays.avgLatencyMs === null ? "—" : `${data.replays.avgLatencyMs}ms`}
                sub={`${data.alerts.unacknowledged} open alerts`}
              />
            </div>

            <section className="rounded-xl border bg-background/40 p-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Incoming traffic ({data.window === "24h" ? "hourly" : "daily"}, local time)</span>
                <span className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block size-2 rounded-xs bg-primary" /> Valid / total
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block size-2 rounded-xs bg-destructive" /> Invalid sig
                  </span>
                </span>
              </div>
              <div className="mt-3 flex h-28 items-end gap-1">
                {data.buckets.map((bucket) => {
                  const totalPct = Math.round((bucket.total / maxTraffic) * 100);
                  const invalidPct = bucket.total > 0 ? Math.round((bucket.invalid / bucket.total) * 100) : 0;
                  return (
                    <div
                      key={bucket.start}
                      className="group relative flex h-full flex-1 flex-col justify-end"
                      title={`${formatAnalyticsBucketTooltip(bucket.start, bucket.label)}: ${bucket.total} total, ${bucket.valid} valid, ${bucket.invalid} invalid`}
                    >
                      <div
                        className="w-full overflow-hidden rounded-t-xs bg-primary/80 transition-all"
                        style={{ height: `${bucket.total === 0 ? 2 : Math.max(6, totalPct)}%`, opacity: bucket.total === 0 ? 0.25 : 1 }}
                      >
                        {bucket.invalid > 0 && (
                          <div className="w-full bg-destructive" style={{ height: `${Math.max(15, invalidPct)}%` }} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground">
                {[data.buckets[0], data.buckets[Math.floor(data.buckets.length / 2)], data.buckets.at(-1)].map(
                  (bucket, idx) => (
                    <span key={`${bucket?.start ?? "empty"}-${idx}`}>
                      {bucket ? formatAnalyticsBucketLabel(bucket.start, data.window, bucket.label) : ""}
                    </span>
                  ),
                )}
              </div>
            </section>

            <div className="grid gap-3 sm:grid-cols-2">
              <section className="rounded-xl border p-3 text-xs">
                <p className="font-medium text-sm">Methods & verification</p>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <p>
                    Valid: <span className="font-mono text-good">{data.events.valid}</span> · Invalid:{" "}
                    <span className="font-mono text-destructive">{data.events.invalid}</span> · Unchecked:{" "}
                    <span className="font-mono text-foreground">{data.events.unchecked}</span>
                  </p>
                  <p>Truncated payloads: <span className="font-mono text-foreground">{data.events.truncatedCount}</span></p>
                  {data.events.methods.length > 0 && (
                    <p className="pt-1">
                      Methods:{" "}
                      {data.events.methods.map((m) => `${m.method} (${m.count})`).join(", ")}
                    </p>
                  )}
                </div>
              </section>

              <section className="rounded-xl border p-3 text-xs">
                <p className="font-medium text-sm">Replays & retry queue</p>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <p>
                    Manual: <span className="font-mono text-foreground">{data.replays.bySource.replay}</span> · CLI
                    forward: <span className="font-mono text-foreground">{data.replays.bySource.forward}</span> · Auto
                    retry: <span className="font-mono text-foreground">{data.replays.bySource.scheduled_retry}</span>
                  </p>
                  <p>
                    Schedules — Active: <span className="font-mono text-warn">{data.schedules.active}</span> · Succeeded:{" "}
                    <span className="font-mono text-good">{data.schedules.succeeded}</span> · Exhausted:{" "}
                    <span className="font-mono text-destructive">{data.schedules.exhausted}</span>
                  </p>
                </div>
              </section>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MetricCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border bg-background/50 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl">{value}</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Bell, Check, CheckCheck, CircleAlert, Send } from "lucide-react";
import { RelativeTime } from "@/components/relative-time";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/client/api";
import type { AlertView } from "@/lib/types";

type AlertResponse = { alerts: AlertView[]; unreadCount: number; unacknowledgedCount: number };

type TestAlertResponse = {
  alert: AlertView;
  webhookDelivery: {
    targetUrl: string;
    delivered: boolean;
    status: number | null;
    latencyMs: number;
    error: string | null;
  } | null;
};

export function AlertsDialog({
  open,
  onOpenChange,
  endpointId,
  token,
  canOperate = true,
  onUnreadCount,
  onSelectEvent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpointId: string;
  token: string | null;
  canOperate?: boolean;
  onUnreadCount: (count: number) => void;
  onSelectEvent: (eventId: string) => void;
}) {
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [filter, setFilter] = useState<"all" | "unacknowledged">("all");
  const [error, setError] = useState("");
  const [testNote, setTestNote] = useState("");
  const [pending, setPending] = useState(false);
  const [testing, setTesting] = useState(false);

  async function load() {
    try {
      const response = await api<AlertResponse>(`/api/endpoints/${endpointId}/alerts`, token);
      setAlerts(response.alerts);
      onUnreadCount(response.unacknowledgedCount);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load alerts.");
    }
  }

  useEffect(() => {
    if (open) {
      setTestNote("");
      void load();
    }
    // load only when the dialog opens or the selected endpoint changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, endpointId, token]);

  async function acknowledge(alertIds?: string[]) {
    setPending(true);
    try {
      const response = await api<AlertResponse & { updated: number }>(
        `/api/endpoints/${endpointId}/alerts/acknowledge`,
        token,
        {
          method: "POST",
          body: JSON.stringify(alertIds ? { alertIds } : { all: true }),
        },
      );
      setAlerts(response.alerts);
      onUnreadCount(response.unacknowledgedCount);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not acknowledge alerts.");
    } finally {
      setPending(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    setError("");
    setTestNote("");
    try {
      const res = await api<TestAlertResponse>(`/api/endpoints/${endpointId}/alerts/test`, token, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await load();
      if (!res.webhookDelivery) {
        setTestNote("Test alert created in-app. Configure an alert webhook URL in settings to test outbound delivery.");
      } else if (res.webhookDelivery.delivered) {
        setTestNote(
          `Test alert created and delivered to ${res.webhookDelivery.targetUrl} (HTTP ${res.webhookDelivery.status} in ${res.webhookDelivery.latencyMs}ms).`,
        );
      } else {
        setError(
          `In-app test alert created, but webhook delivery failed: ${res.webhookDelivery.error ?? "Unknown error"}`,
        );
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send test alert.");
    } finally {
      setTesting(false);
    }
  }

  const shown = filter === "unacknowledged" ? alerts.filter((alert) => !alert.acknowledgedAt) : alerts;
  const hasUnacknowledged = alerts.some((alert) => !alert.acknowledgedAt);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="size-4" /> Alerts
          </DialogTitle>
          <DialogDescription>
            Signature failures, traffic bursts, replay failures, and test alerts for this endpoint.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={filter === "all" ? "secondary" : "ghost"}
              onClick={() => setFilter("all")}
            >
              All ({alerts.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={filter === "unacknowledged" ? "secondary" : "ghost"}
              onClick={() => setFilter("unacknowledged")}
            >
              Unacknowledged ({alerts.filter((a) => !a.acknowledgedAt).length})
            </Button>
          </div>
          {canOperate && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" disabled={testing} onClick={() => void sendTest()}>
                <Send /> {testing ? "Testing…" : "Send test alert"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending || !hasUnacknowledged}
                onClick={() => void acknowledge()}
              >
                <CheckCheck /> Acknowledge all
              </Button>
            </div>
          )}
        </div>

        {testNote && <p className="text-sm text-good">{testNote}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}

        {shown.length === 0 && !error ? (
          <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
            {filter === "unacknowledged" ? "All alerts are acknowledged." : "No alerts yet."}
          </div>
        ) : (
          <div className="grid max-h-[55dvh] gap-2 overflow-auto">
            {shown.map((alert) => (
              <div
                key={alert.id}
                className={`rounded-lg border p-3 ${alert.acknowledgedAt ? "opacity-80" : "bg-muted/50"}`}
              >
                <div className="flex items-start gap-3">
                  <CircleAlert
                    className={`mt-0.5 size-4 shrink-0 ${
                      alert.type === "signature_failure"
                        ? "text-destructive"
                        : alert.type === "test"
                          ? "text-primary"
                          : "text-warn"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">{alert.title}</p>
                        {alert.acknowledgedAt && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-0.5 text-[11px] text-good">
                            <Check className="size-3" /> Acknowledged
                          </span>
                        )}
                      </div>
                      <time className="shrink-0 text-xs text-muted-foreground" title={alert.createdAt}>
                        <RelativeTime iso={alert.createdAt} />
                      </time>
                    </div>
                    <p className="mt-1 break-words text-sm text-muted-foreground">{alert.message}</p>
                    {alert.acknowledgedAt && alert.acknowledgedByEmail && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Acknowledged by {alert.acknowledgedByEmail}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {alert.eventId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            if (canOperate && !alert.acknowledgedAt) void acknowledge([alert.id]);
                            onOpenChange(false);
                            onSelectEvent(alert.eventId!);
                          }}
                        >
                          View request
                        </Button>
                      )}
                      {canOperate && !alert.acknowledgedAt && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => void acknowledge([alert.id])}
                        >
                          Acknowledge
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

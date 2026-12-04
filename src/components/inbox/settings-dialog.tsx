"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CopyButton } from "@/components/copy-button";
import { TransferEndpointDialog } from "@/components/transfer-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";
import { forgetEndpoint, saveEndpoint } from "@/lib/client/storage";
import { getProviderDemo } from "@/lib/providers";
import type { BackoffStrategy, EndpointView, ProviderId, SigningEncoding } from "@/lib/types";

export function SettingsDialog({
  open,
  onOpenChange,
  endpointId,
  token,
  endpoint,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpointId: string;
  token: string | null;
  endpoint: EndpointView;
  onSaved: (endpoint: EndpointView) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(endpoint.name);
  const [status, setStatus] = useState(String(endpoint.responseStatus));
  const [contentType, setContentType] = useState(endpoint.responseContentType);
  const [responseBody, setResponseBody] = useState(endpoint.responseBody);
  const [provider, setProvider] = useState<string>(endpoint.signingProvider ?? "none");
  const [secret, setSecret] = useState("");
  const [headerName, setHeaderName] = useState(endpoint.signingHeader ?? "X-Signature-256");
  const [encoding, setEncoding] = useState<SigningEncoding>(endpoint.signingEncoding);
  const [timestampHeader, setTimestampHeader] = useState(endpoint.timestampHeader ?? "");
  const [tolerance, setTolerance] = useState(String(endpoint.toleranceSeconds));
  const [retention, setRetention] = useState(String(endpoint.retentionDays));
  const [burstThreshold, setBurstThreshold] = useState(String(endpoint.burstThreshold));
  const [alertWebhookUrl, setAlertWebhookUrl] = useState(endpoint.alertWebhookUrl ?? "");
  const [alertWebhookSecret, setAlertWebhookSecret] = useState("");
  const [retryMaxAttempts, setRetryMaxAttempts] = useState(String(endpoint.retryMaxAttempts));
  const [retryBackoffStrategy, setRetryBackoffStrategy] = useState<BackoffStrategy>(endpoint.retryBackoffStrategy);
  const [retryInitialDelaySeconds, setRetryInitialDelaySeconds] = useState(String(endpoint.retryInitialDelaySeconds));
  const [retryMaxDelaySeconds, setRetryMaxDelaySeconds] = useState(String(endpoint.retryMaxDelaySeconds));
  const [error, setError] = useState("");
  const [testMessage, setTestMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  const canManage = endpoint.role === "owner" || endpoint.role === "admin";
  const canOperate = canManage || endpoint.role === "member";
  const isOwner = endpoint.role === "owner";
  const providerDemo = getProviderDemo(provider);
  const needsSecret =
    provider !== "none" &&
    !secret.trim() &&
    (!endpoint.hasSigningSecret || provider !== (endpoint.signingProvider ?? "none"));

  useEffect(() => {
    if (!open) return;
    setName(endpoint.name);
    setStatus(String(endpoint.responseStatus));
    setContentType(endpoint.responseContentType);
    setResponseBody(endpoint.responseBody);
    setProvider(endpoint.signingProvider ?? "none");
    setSecret("");
    setHeaderName(endpoint.signingHeader ?? "X-Signature-256");
    setEncoding(endpoint.signingEncoding);
    setTimestampHeader(endpoint.timestampHeader ?? "");
    setTolerance(String(endpoint.toleranceSeconds));
    setRetention(String(endpoint.retentionDays));
    setBurstThreshold(String(endpoint.burstThreshold));
    setAlertWebhookUrl(endpoint.alertWebhookUrl ?? "");
    setAlertWebhookSecret("");
    setRetryMaxAttempts(String(endpoint.retryMaxAttempts));
    setRetryBackoffStrategy(endpoint.retryBackoffStrategy);
    setRetryInitialDelaySeconds(String(endpoint.retryInitialDelaySeconds));
    setRetryMaxDelaySeconds(String(endpoint.retryMaxDelaySeconds));
    setError("");
    setTestMessage("");
  }, [open, endpoint]);

  async function save(clearSecret = false, clearAlertSecret = false) {
    setPending(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        name,
        responseStatus: Number(status),
        responseContentType: contentType,
        responseBody,
        signingProvider: provider === "none" ? null : (provider as ProviderId),
        signingHeader: headerName.trim() || null,
        signingEncoding: encoding,
        timestampHeader: timestampHeader.trim() || null,
        toleranceSeconds: Number(tolerance),
        retentionDays: Number(retention),
        burstThreshold: Number(burstThreshold),
        alertWebhookUrl: alertWebhookUrl.trim() || null,
        retryMaxAttempts: Number(retryMaxAttempts),
        retryBackoffStrategy,
        retryInitialDelaySeconds: Number(retryInitialDelaySeconds),
        retryMaxDelaySeconds: Number(retryMaxDelaySeconds),
      };
      if (clearSecret) payload.signingSecret = null;
      else if (secret.trim()) payload.signingSecret = secret;
      if (clearAlertSecret) payload.alertWebhookSecret = null;
      else if (alertWebhookSecret.trim()) payload.alertWebhookSecret = alertWebhookSecret;
      const saved = await api<EndpointView>(`/api/endpoints/${endpointId}`, token, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      onSaved(saved);
      onOpenChange(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save settings.");
    } finally {
      setPending(false);
    }
  }

  async function sendTestAlert() {
    setTestingAlert(true);
    setError("");
    setTestMessage("");
    try {
      const res = await api<{
        webhookDelivery: {
          delivered: boolean;
          status: number | null;
          latencyMs: number;
          error: string | null;
        } | null;
      }>(`/api/endpoints/${endpointId}/alerts/test`, token, {
        method: "POST",
        body: JSON.stringify({
          ...(alertWebhookUrl.trim() ? { webhookUrl: alertWebhookUrl.trim() } : {}),
          ...(alertWebhookSecret.trim() ? { webhookSecret: alertWebhookSecret } : {}),
        }),
      });
      if (!res.webhookDelivery) {
        setTestMessage("Created an in-app test alert.");
      } else if (res.webhookDelivery.delivered) {
        setTestMessage(
          `Test alert delivered (${res.webhookDelivery.status} in ${res.webhookDelivery.latencyMs}ms).`,
        );
      } else {
        setError(`Test alert delivery failed: ${res.webhookDelivery.error ?? "Unknown error"}`);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send test alert.");
    } finally {
      setTestingAlert(false);
    }
  }

  async function clearHistory() {
    if (!window.confirm("Delete every captured request for this endpoint?")) return;
    await api(`/api/endpoints/${endpointId}/events`, token, { method: "DELETE" });
    onOpenChange(false);
    window.location.reload();
  }

  async function exportEvents(format: "json" | "csv") {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(`/api/endpoints/${endpointId}/events/export?format=${format}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        cache: "no-store",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Could not export events.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `hooktrace-${endpointId}-events.${format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not export events.");
    } finally {
      setExporting(false);
    }
  }

  async function destroy() {
    if (!window.confirm("Delete this endpoint and its captured requests?")) return;
    await api(`/api/endpoints/${endpointId}`, token, { method: "DELETE" });
    forgetEndpoint(endpointId);
    router.push("/");
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Endpoint settings</DialogTitle>
            <DialogDescription>
              The response below is what HookTrace returns to the sender. Signing and alert secrets are encrypted at
              rest.
            </DialogDescription>
          </DialogHeader>
          {endpoint.workspaceName && (
            <div className="rounded-lg border bg-background px-3 py-2 text-xs text-muted-foreground">
              Workspace: <span className="font-medium text-foreground">{endpoint.workspaceName}</span> · Role:{" "}
              <span className="font-medium text-foreground capitalize">{endpoint.role}</span>
            </div>
          )}
          {token && (
            <div className="rounded-lg border bg-background px-3 py-2">
              <p className="text-xs text-muted-foreground">Owner token for this endpoint</p>
              <p className="mt-1 font-mono text-xs break-all">{token}</p>
              <CopyButton className="mt-2" value={token} label="Copy token" />
            </div>
          )}
          <div className="grid gap-3">
            <Field label="Name">
              <Input value={name} maxLength={80} disabled={!canManage} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Response status">
                <Input
                  value={status}
                  inputMode="numeric"
                  disabled={!canManage}
                  onChange={(e) => setStatus(e.target.value)}
                />
              </Field>
              <Field label="Keep events (days)">
                <Input
                  value={retention}
                  inputMode="numeric"
                  disabled={!canManage}
                  onChange={(e) => setRetention(e.target.value)}
                />
              </Field>
            </div>
            <Field label="Traffic alert threshold (requests per 60 seconds; 0 disables)">
              <Input
                value={burstThreshold}
                inputMode="numeric"
                min={0}
                max={100000}
                disabled={!canManage}
                onChange={(e) => setBurstThreshold(e.target.value)}
              />
            </Field>

            <div className="grid gap-2 rounded-lg border bg-background/40 p-3">
              <p className="text-xs font-medium">Outbound alert webhook (optional)</p>
              <Field label="Alert webhook URL">
                <Input
                  value={alertWebhookUrl}
                  placeholder="https://example.com/hooktrace-alerts"
                  disabled={!canManage}
                  onChange={(e) => setAlertWebhookUrl(e.target.value)}
                />
              </Field>
              <Field
                label={
                  endpoint.hasAlertWebhookSecret
                    ? `Alert signing secret (${endpoint.alertWebhookSecretPreview})`
                    : "Alert signing secret (optional)"
                }
              >
                <Input
                  type="password"
                  value={alertWebhookSecret}
                  autoComplete="new-password"
                  disabled={!canManage}
                  placeholder={
                    endpoint.hasAlertWebhookSecret
                      ? "Leave blank to keep the saved secret"
                      : "Signs X-HookTrace-Signature"
                  }
                  onChange={(e) => setAlertWebhookSecret(e.target.value)}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                {canOperate && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={testingAlert}
                    onClick={() => void sendTestAlert()}
                  >
                    {testingAlert ? "Testing…" : "Send test alert"}
                  </Button>
                )}
                {canManage && endpoint.hasAlertWebhookSecret && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => void save(false, true)}
                  >
                    Remove alert secret
                  </Button>
                )}
              </div>
              {testMessage && <p className="text-xs text-good">{testMessage}</p>}
            </div>

            <div className="grid gap-2 rounded-lg border bg-background/40 p-3">
              <p className="text-xs font-medium">Default replay retry policy</p>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Max attempts (1 = off)">
                  <Input
                    value={retryMaxAttempts}
                    inputMode="numeric"
                    min={1}
                    max={10}
                    disabled={!canManage}
                    onChange={(e) => setRetryMaxAttempts(e.target.value)}
                  />
                </Field>
                <Field label="Backoff strategy">
                  <Select
                    value={retryBackoffStrategy}
                    disabled={!canManage}
                    onValueChange={(value) => setRetryBackoffStrategy((value as BackoffStrategy) ?? "exponential")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="exponential">Exponential</SelectItem>
                      <SelectItem value="fixed">Fixed</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Initial delay (s)">
                  <Input
                    value={retryInitialDelaySeconds}
                    inputMode="numeric"
                    min={5}
                    max={3600}
                    disabled={!canManage}
                    onChange={(e) => setRetryInitialDelaySeconds(e.target.value)}
                  />
                </Field>
                <Field label="Max delay (s)">
                  <Input
                    value={retryMaxDelaySeconds}
                    inputMode="numeric"
                    min={5}
                    max={86400}
                    disabled={!canManage}
                    onChange={(e) => setRetryMaxDelaySeconds(e.target.value)}
                  />
                </Field>
              </div>
            </div>
            <Field label="Response content type">
              <Input value={contentType} disabled={!canManage} onChange={(e) => setContentType(e.target.value)} />
            </Field>
            <Field label="Response body">
              <Textarea
                value={responseBody}
                disabled={!canManage}
                onChange={(e) => setResponseBody(e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
            <Field label="Signature provider">
              <Select
                value={provider}
                disabled={!canManage}
                onValueChange={(value) => setProvider(value ?? "none")}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="stripe">Stripe</SelectItem>
                  <SelectItem value="github">GitHub</SelectItem>
                  <SelectItem value="razorpay">Razorpay</SelectItem>
                  <SelectItem value="shopify">Shopify</SelectItem>
                  <SelectItem value="slack">Slack</SelectItem>
                  <SelectItem value="svix">Svix / Standard Webhooks</SelectItem>
                  <SelectItem value="hmac_sha256">Generic HMAC-SHA256</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {provider !== "none" && (
              <div className="grid gap-2">
                <Field
                  label={
                    endpoint.hasSigningSecret && provider === (endpoint.signingProvider ?? "none")
                      ? `Signing secret (${endpoint.signingSecretPreview})`
                      : "Signing secret"
                  }
                >
                  <Input
                    type="password"
                    value={secret}
                    autoComplete="new-password"
                    disabled={!canManage}
                    placeholder={
                      endpoint.hasSigningSecret && provider === (endpoint.signingProvider ?? "none")
                        ? "Leave blank to keep the saved secret"
                        : providerDemo
                          ? providerDemo.testSecret
                          : "Webhook signing secret"
                    }
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </Field>
                {providerDemo && (
                  <div className="rounded-lg border bg-background/40 px-3 py-2 text-xs text-muted-foreground">
                    <p>{providerDemo.schemeSummary}</p>
                    {canManage && !secret.trim() && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-foreground">
                          Test secret: {providerDemo.testSecret}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => setSecret(providerDemo.testSecret)}
                        >
                          Use demo test secret
                        </Button>
                      </div>
                    )}
                    {secret === providerDemo.testSecret && (
                      <p className="mt-1.5 text-good">
                        Demo test secret filled. Replace it with your real {providerDemo.label} secret before live traffic.
                      </p>
                    )}
                  </div>
                )}
                {needsSecret && (
                  <p className="text-xs text-warn">
                    No signing secret is entered yet. Verification will fail until a secret is saved.
                  </p>
                )}
              </div>
            )}
            {["stripe", "slack", "svix"].includes(provider) && (
              <Field label="Tolerance (seconds)">
                <Input
                  value={tolerance}
                  inputMode="numeric"
                  disabled={!canManage}
                  onChange={(e) => setTolerance(e.target.value)}
                />
              </Field>
            )}
            {provider === "hmac_sha256" && (
              <>
                <Field label="Signature header">
                  <Input value={headerName} disabled={!canManage} onChange={(e) => setHeaderName(e.target.value)} />
                </Field>
                <Field label="Encoding">
                  <Select
                    value={encoding}
                    disabled={!canManage}
                    onValueChange={(value) => setEncoding((value as SigningEncoding) ?? "hex")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hex">Bare hex</SelectItem>
                      <SelectItem value="prefixed_hex">sha256=hex</SelectItem>
                      <SelectItem value="base64">Base64</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Timestamp header (optional)">
                  <Input
                    value={timestampHeader}
                    disabled={!canManage}
                    placeholder="Blank signs the raw body"
                    onChange={(e) => setTimestampHeader(e.target.value)}
                  />
                </Field>
                <Field label="Tolerance (seconds)">
                  <Input
                    value={tolerance}
                    inputMode="numeric"
                    disabled={!canManage}
                    onChange={(e) => setTolerance(e.target.value)}
                  />
                </Field>
              </>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={pending} onClick={() => void save(false)}>
                  {pending ? "Saving…" : "Save"}
                </Button>
                {endpoint.hasSigningSecret && (
                  <Button type="button" variant="outline" disabled={pending} onClick={() => void save(true)}>
                    Remove secret
                  </Button>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-2 border-t pt-3">
              <Button type="button" variant="outline" disabled={exporting} onClick={() => void exportEvents("json")}>
                {exporting ? "Exporting…" : "Export JSON"}
              </Button>
              <Button type="button" variant="outline" disabled={exporting} onClick={() => void exportEvents("csv")}>
                Export CSV
              </Button>
              {canManage && (
                <Button type="button" variant="outline" onClick={() => void clearHistory()}>
                  Clear captured requests
                </Button>
              )}
              {isOwner && (
                <>
                  <Button type="button" variant="outline" onClick={() => setTransferOpen(true)}>
                    Transfer ownership
                  </Button>
                  <Button type="button" variant="destructive" onClick={() => void destroy()}>
                    Delete endpoint
                  </Button>
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <TransferEndpointDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        endpoint={endpoint}
        token={token}
        onTransferred={(updated, nextToken) => {
          if (nextToken) saveEndpoint({ id: updated.id, token: nextToken, name: updated.name, createdAt: updated.createdAt });
          onSaved(updated);
          onOpenChange(false);
        }}
      />
    </>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

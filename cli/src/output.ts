import pc from "picocolors";
import type { CliEndpointItem } from "./api.js";

export type PrintedEvent = {
  time: string;
  method: string;
  path: string;
  provider: string | null;
  verification: "valid" | "invalid" | "unchecked";
  reason: string | null;
  summary: string | null;
  localStatus: number | null;
  latencyMs: number;
  target: string;
  error: string | null;
};

export type TailedEvent = {
  id: string;
  time: string;
  method: string;
  path: string;
  bodySize: number;
  provider: string | null;
  verification: "valid" | "invalid" | "unchecked";
  reason: string | null;
  summary: string | null;
};

export function formatEvent(event: PrintedEvent, json: boolean): string {
  if (json) return JSON.stringify(event);
  const time = pc.dim(event.time.slice(11, 19));
  const method = pc.bold(event.method.padEnd(6));
  const provider = event.provider ? pc.cyan(providerName(event.provider)) : pc.dim("unchecked");
  let verdict = pc.dim("no signature");
  if (event.verification === "valid") verdict = pc.green("valid");
  if (event.verification === "invalid") verdict = pc.red(`invalid  ${event.summary ?? event.reason ?? ""}`.trim());
  const status =
    event.localStatus === null
      ? pc.red(event.error ?? "failed")
      : event.localStatus >= 200 && event.localStatus < 300
        ? pc.green(String(event.localStatus))
        : pc.yellow(String(event.localStatus));
  return `${time}  ${method} ${event.path}  ${provider}  ${verdict}  → ${status}  ${pc.dim(`${event.latencyMs}ms`)}`;
}

export function formatTailedEvent(event: TailedEvent, json: boolean): string {
  if (json) return JSON.stringify(event);
  const time = pc.dim(event.time.slice(11, 19));
  const method = pc.bold(event.method.padEnd(6));
  const provider = event.provider ? pc.cyan(providerName(event.provider)) : pc.dim("unchecked");
  let verdict = pc.dim("no signature");
  if (event.verification === "valid") verdict = pc.green("valid");
  if (event.verification === "invalid") verdict = pc.red(`invalid  ${event.summary ?? event.reason ?? ""}`.trim());
  return `${time}  ${method} ${event.path}  ${provider}  ${verdict}  ${pc.dim(`${event.bodySize}B`)}  ${pc.dim(event.id)}`;
}

export function formatEndpointsList(endpoints: CliEndpointItem[], json: boolean): string {
  if (json) return JSON.stringify({ endpoints });
  if (endpoints.length === 0) return "No endpoints found.";
  return endpoints
    .map((ep) => {
      const scope = ep.workspaceName ? `${ep.workspaceName} (${ep.role})` : "personal";
      const count = ep.stats ? `${ep.stats.eventCount} events` : "";
      const alerts = ep.stats && ep.stats.unacknowledgedAlertCount > 0
        ? pc.red(`${ep.stats.unacknowledgedAlertCount} alerts`)
        : "";
      return [pc.bold(ep.id), ep.name, pc.dim(scope), count, alerts].filter(Boolean).join("  ");
    })
    .join("\n");
}

export function providerName(provider: string): string {
  if (provider === "github") return "GitHub";
  if (provider === "razorpay") return "Razorpay";
  if (provider === "hmac_sha256") return "HMAC";
  if (provider === "stripe") return "Stripe";
  return provider;
}

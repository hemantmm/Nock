import { createHmac } from "node:crypto";
import { Prisma, type Alert, type Endpoint } from "@prisma/client";
import { publish } from "./bus";
import { generateId } from "./crypto";
import { prisma } from "./db";
import { alertWebhookSecretOf } from "./endpoints";
import { HttpError } from "./http";
import { performReplay } from "./outbound";
import type { AlertType, AlertView, HeaderPair } from "./types";

export type AlertWebhookDeliveryResult = {
  targetUrl: string;
  delivered: boolean;
  status: number | null;
  latencyMs: number;
  error: string | null;
};

export async function createAlert(input: {
  endpointId: string;
  eventId?: string;
  type: AlertType;
  title: string;
  message: string;
  dedupeKey?: string;
  skipWebhook?: boolean;
}): Promise<AlertView | null> {
  try {
    const created = await prisma.alert.create({
      data: {
        id: generateId("alt", 12),
        endpointId: input.endpointId,
        eventId: input.eventId,
        type: input.type,
        title: input.title,
        message: input.message,
        dedupeKey: input.dedupeKey,
      },
      include: {
        endpoint: { select: { name: true, alertWebhookUrl: true, alertWebhookSecretEnc: true } },
      },
    });
    publish(input.endpointId, { type: "refresh" });
    const view = presentAlert(created, created.endpoint.name);
    if (!input.skipWebhook && created.endpoint.alertWebhookUrl) {
      const secret = alertWebhookSecretOf(created.endpoint as unknown as Endpoint);
      void deliverAlertWebhook({
        url: created.endpoint.alertWebhookUrl,
        secret,
        alert: view,
        endpointName: created.endpoint.name,
        test: false,
      }).catch((error: unknown) => {
        console.error(error instanceof Error ? `alert webhook failed: ${error.message}` : "alert webhook failed");
      });
    }
    return view;
  } catch (error) {
    if (input.dedupeKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return null;
    }
    throw error;
  }
}

export async function deliverAlertWebhook(input: {
  url: string;
  secret?: string | null;
  alert: AlertView;
  endpointName: string;
  test?: boolean;
}): Promise<AlertWebhookDeliveryResult> {
  const payload = JSON.stringify({
    event: input.test ? "alert.test" : "alert.created",
    test: Boolean(input.test),
    endpoint: {
      id: input.alert.endpointId,
      name: input.endpointName,
    },
    alert: input.alert,
    sentAt: new Date().toISOString(),
  });
  const body = Buffer.from(payload, "utf8");
  const headers: HeaderPair[] = [
    { name: "content-type", value: "application/json; charset=utf-8" },
    { name: "user-agent", value: "HookTrace-Alerts/1.0" },
    { name: "x-hooktrace-alert-id", value: input.alert.id },
    { name: "x-hooktrace-alert-type", value: input.alert.type },
  ];
  if (input.secret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", input.secret).update(`${timestamp}.${payload}`).digest("hex");
    headers.push({ name: "x-hooktrace-signature", value: `t=${timestamp},v1=${sig}` });
  }

  try {
    const outcome = await performReplay({
      url: input.url,
      method: "POST",
      headers,
      body,
    });
    const delivered = outcome.error === null && outcome.responseStatus !== null && outcome.responseStatus < 400;
    const error = outcome.error ?? (delivered ? null : `The target returned HTTP ${outcome.responseStatus}.`);
    return {
      targetUrl: input.url,
      delivered,
      status: outcome.responseStatus,
      latencyMs: outcome.latencyMs,
      error,
    };
  } catch (error) {
    return {
      targetUrl: input.url,
      delivered: false,
      status: null,
      latencyMs: 0,
      error: error instanceof Error ? error.message : "Alert webhook delivery failed.",
    };
  }
}

export async function sendTestAlert(input: {
  endpoint: Endpoint;
  webhookUrl?: string;
  webhookSecret?: string;
  message?: string;
}): Promise<{ alert: AlertView; webhookDelivery: AlertWebhookDeliveryResult | null }> {
  const created = await createAlert({
    endpointId: input.endpoint.id,
    type: "test",
    title: "Test alert",
    message: input.message?.trim() || "Manual test alert triggered from HookTrace.",
    skipWebhook: true,
  });
  if (!created) {
    throw new HttpError(500, "Could not create test alert.");
  }

  const targetUrl = input.webhookUrl?.trim() || input.endpoint.alertWebhookUrl;
  let webhookDelivery: AlertWebhookDeliveryResult | null = null;
  if (targetUrl) {
    const secret =
      input.webhookSecret !== undefined
        ? input.webhookSecret || null
        : alertWebhookSecretOf(input.endpoint);
    webhookDelivery = await deliverAlertWebhook({
      url: targetUrl,
      secret,
      alert: created,
      endpointName: input.endpoint.name,
      test: true,
    });
  }

  return { alert: created, webhookDelivery };
}

export async function listAlerts(
  endpointId: string,
): Promise<{ alerts: AlertView[]; unreadCount: number; unacknowledgedCount: number }> {
  const [rows, unreadCount, unacknowledgedCount] = await Promise.all([
    prisma.alert.findMany({
      where: { endpointId },
      include: {
        endpoint: { select: { name: true } },
        acknowledgedBy: { select: { email: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    }),
    prisma.alert.count({ where: { endpointId, readAt: null } }),
    prisma.alert.count({ where: { endpointId, acknowledgedAt: null } }),
  ]);
  return {
    alerts: rows.map((alert) => presentAlert(alert, alert.endpoint.name, alert.acknowledgedBy?.email ?? null)),
    unreadCount,
    unacknowledgedCount,
  };
}

export async function acknowledgeEndpointAlerts(input: {
  endpointId: string;
  userId: string | null;
  alertIds?: string[];
  all?: boolean;
  type?: AlertType;
}): Promise<{ updated: number; alerts: AlertView[]; unreadCount: number; unacknowledgedCount: number }> {
  if (!input.all && (!input.alertIds || input.alertIds.length === 0) && !input.type) {
    throw new HttpError(400, "Specify alertIds, type, or all: true to acknowledge alerts.");
  }

  const where: Prisma.AlertWhereInput = {
    endpointId: input.endpointId,
    acknowledgedAt: null,
    ...(input.alertIds?.length ? { id: { in: input.alertIds } } : {}),
    ...(input.type ? { type: input.type } : {}),
  };

  const now = new Date();
  const [acked] = await prisma.$transaction([
    prisma.alert.updateMany({
      where,
      data: {
        acknowledgedAt: now,
        acknowledgedById: input.userId,
      },
    }),
    prisma.alert.updateMany({
      where: {
        endpointId: input.endpointId,
        readAt: null,
        ...(input.alertIds?.length ? { id: { in: input.alertIds } } : {}),
        ...(input.type ? { type: input.type } : {}),
      },
      data: { readAt: now },
    }),
  ]);

  publish(input.endpointId, { type: "refresh" });
  return { updated: acked.count, ...(await listAlerts(input.endpointId)) };
}

export async function listUserAlerts(
  userId: string,
  options?: { unacknowledgedOnly?: boolean; limit?: number },
): Promise<{ alerts: AlertView[]; unreadCount: number; unacknowledgedCount: number }> {
  const endpointIds = await accessibleEndpointIds(userId, false);
  if (endpointIds.length === 0) {
    return { alerts: [], unreadCount: 0, unacknowledgedCount: 0 };
  }
  const where: Prisma.AlertWhereInput = {
    endpointId: { in: endpointIds },
    ...(options?.unacknowledgedOnly ? { acknowledgedAt: null } : {}),
  };
  const [rows, unreadCount, unacknowledgedCount] = await Promise.all([
    prisma.alert.findMany({
      where,
      include: {
        endpoint: { select: { name: true } },
        acknowledgedBy: { select: { email: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: options?.limit ?? 100,
    }),
    prisma.alert.count({ where: { endpointId: { in: endpointIds }, readAt: null } }),
    prisma.alert.count({ where: { endpointId: { in: endpointIds }, acknowledgedAt: null } }),
  ]);

  return {
    alerts: rows.map((alert) => presentAlert(alert, alert.endpoint.name, alert.acknowledgedBy?.email ?? null)),
    unreadCount,
    unacknowledgedCount,
  };
}

export async function acknowledgeGlobalAlerts(input: {
  userId: string;
  endpointId?: string;
  alertIds?: string[];
  all?: boolean;
  type?: AlertType;
}): Promise<{ updated: number; unreadCount: number; unacknowledgedCount: number }> {
  if (!input.all && (!input.alertIds || input.alertIds.length === 0) && !input.endpointId && !input.type) {
    throw new HttpError(400, "Specify endpointId, alertIds, type, or all: true to acknowledge alerts.");
  }

  const operableIds = await accessibleEndpointIds(input.userId, true);
  if (input.endpointId) {
    if (!operableIds.includes(input.endpointId)) {
      const readableIds = await accessibleEndpointIds(input.userId, false);
      if (readableIds.includes(input.endpointId)) {
        throw new HttpError(403, "You do not have permission to acknowledge alerts for this endpoint.");
      }
      throw new HttpError(404, "Endpoint not found.");
    }
  }

  const targetEndpointIds = input.endpointId ? [input.endpointId] : operableIds;
  if (targetEndpointIds.length === 0) {
    return { updated: 0, unreadCount: 0, unacknowledgedCount: 0 };
  }

  const filter: Prisma.AlertWhereInput = {
    endpointId: { in: targetEndpointIds },
    ...(input.alertIds?.length ? { id: { in: input.alertIds } } : {}),
    ...(input.type ? { type: input.type } : {}),
  };

  const now = new Date();
  const [acked] = await prisma.$transaction([
    prisma.alert.updateMany({
      where: { ...filter, acknowledgedAt: null },
      data: { acknowledgedAt: now, acknowledgedById: input.userId },
    }),
    prisma.alert.updateMany({
      where: { ...filter, readAt: null },
      data: { readAt: now },
    }),
  ]);

  for (const endpointId of targetEndpointIds) {
    publish(endpointId, { type: "refresh" });
  }

  const allReadableIds = await accessibleEndpointIds(input.userId, false);
  const [unreadCount, unacknowledgedCount] = await Promise.all([
    prisma.alert.count({ where: { endpointId: { in: allReadableIds }, readAt: null } }),
    prisma.alert.count({ where: { endpointId: { in: allReadableIds }, acknowledgedAt: null } }),
  ]);

  return { updated: acked.count, unreadCount, unacknowledgedCount };
}

async function accessibleEndpointIds(userId: string, requireOperate: boolean): Promise<string[]> {
  const roles = requireOperate ? ["owner", "admin", "member"] : ["owner", "admin", "member", "viewer"];
  const [personal, memberships] = await Promise.all([
    prisma.endpoint.findMany({
      where: { userId, workspaceId: null },
      select: { id: true },
    }),
    prisma.workspaceMember.findMany({
      where: { userId, role: { in: roles } },
      include: { workspace: { select: { endpoints: { select: { id: true } } } } },
    }),
  ]);
  const ids = new Set<string>(personal.map((e) => e.id));
  for (const m of memberships) {
    for (const ep of m.workspace.endpoints) ids.add(ep.id);
  }
  return [...ids];
}

function presentAlert(
  alert: Alert,
  endpointName?: string,
  acknowledgedByEmail?: string | null,
): AlertView {
  return {
    id: alert.id,
    endpointId: alert.endpointId,
    ...(endpointName ? { endpointName } : {}),
    eventId: alert.eventId,
    type: alert.type as AlertType,
    title: alert.title,
    message: alert.message,
    readAt: alert.readAt?.toISOString() ?? null,
    acknowledgedAt: alert.acknowledgedAt?.toISOString() ?? null,
    acknowledgedById: alert.acknowledgedById ?? null,
    ...(acknowledgedByEmail !== undefined ? { acknowledgedByEmail } : {}),
    createdAt: alert.createdAt.toISOString(),
  };
}

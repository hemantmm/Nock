import { Prisma, type Endpoint, type Event, type Replay } from "@prisma/client";
import { assertCsrf, normalizeEmail, sessionFromRequest, userFromApiToken } from "./auth";
import { defaultRetentionDays } from "./constants";
import { generateId, generateToken, hashToken, timingSafeEqualString } from "./crypto";
import { prisma } from "./db";
import { HttpError } from "./http";
import { isProvider, isSigningEncoding } from "./providers";
import { decryptSecret, encryptSecret, secretPreview } from "./secrets";
import type { BackoffStrategy, EndpointStats, EndpointView, ProviderId, SigningEncoding, WorkspaceRole } from "./types";
import { hasWorkspacePermission, normalizeWorkspaceRole, requireWorkspaceMember } from "./workspaces";

export type EndpointPermission = "read" | "operate" | "manage" | "owner";

const PERMISSION_MIN_ROLE: Record<EndpointPermission, WorkspaceRole> = {
  read: "viewer",
  operate: "member",
  manage: "admin",
  owner: "owner",
};

export type EndpointUpdate = {
  name?: string;
  responseStatus?: number;
  responseBody?: string;
  responseContentType?: string;
  signingProvider?: ProviderId | null;
  signingSecret?: string | null;
  signingHeader?: string | null;
  signingEncoding?: SigningEncoding;
  timestampHeader?: string | null;
  toleranceSeconds?: number;
  retentionDays?: number;
  burstThreshold?: number;
  alertWebhookUrl?: string | null;
  alertWebhookSecret?: string | null;
  retryMaxAttempts?: number;
  retryBackoffStrategy?: BackoffStrategy;
  retryInitialDelaySeconds?: number;
  retryMaxDelaySeconds?: number;
};

export async function createEndpoint(
  name?: string,
  userId?: string | null,
  workspaceId?: string | null,
): Promise<{ endpoint: Endpoint; token: string; workspaceName?: string | null; role?: WorkspaceRole }> {
  let resolvedWorkspaceId: string | null = null;
  let workspaceName: string | null = null;
  let role: WorkspaceRole = "owner";

  if (workspaceId) {
    if (!userId) throw new HttpError(401, "Sign in required to create a workspace endpoint.");
    const access = await requireWorkspaceMember(userId, workspaceId, "member");
    if (!access) throw new HttpError(404, "Workspace not found.");
    resolvedWorkspaceId = access.workspace.id;
    workspaceName = access.workspace.name;
    role = access.role;
  }

  const token = generateToken();
  const endpoint = await prisma.endpoint.create({
    data: {
      id: generateId("ep"),
      ownerTokenHash: hashToken(token),
      userId: resolvedWorkspaceId ? null : (userId ?? null),
      workspaceId: resolvedWorkspaceId,
      name: name?.trim() || "Untitled endpoint",
      retentionDays: defaultRetentionDays(),
    },
  });
  return { endpoint, token, workspaceName, role };
}

export async function endpointFromToken(id: string, token: string | null): Promise<Endpoint | null> {
  if (!token || !isEndpointId(id)) return null;
  const endpoint = await prisma.endpoint.findUnique({ where: { id } });
  if (!endpoint) return null;
  if (!timingSafeEqualString(hashToken(token), endpoint.ownerTokenHash)) return null;
  return endpoint;
}

export function readOwnerToken(req: Request): string | null {
  const authorization = req.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice(7).trim();
    return token || null;
  }
  const header = req.headers.get("x-owner-token")?.trim();
  return header || null;
}

export async function requireEndpoint(
  req: Request,
  id: string,
  permission: EndpointPermission = "read",
): Promise<Endpoint | null> {
  const result = await requireEndpointWithRole(req, id, permission);
  return result?.endpoint ?? null;
}

export async function requireEndpointWithRole(
  req: Request,
  id: string,
  permission: EndpointPermission = "read",
): Promise<{ endpoint: Endpoint; role: WorkspaceRole; workspaceName: string | null; actorUserId: string | null } | null> {
  if (!isEndpointId(id)) return null;
  const endpoint = await prisma.endpoint.findUnique({
    where: { id },
    include: { workspace: { select: { name: true } } },
  });
  if (!endpoint) return null;
  const auth = await authorizeEndpointWithRole(req, endpoint, permission);
  if (!auth) return null;
  return {
    endpoint,
    role: auth.role,
    workspaceName: endpoint.workspace?.name ?? null,
    actorUserId: auth.actorUserId,
  };
}

export async function authorizeEndpoint(
  req: Request,
  endpoint: Endpoint,
  permission: EndpointPermission = "read",
): Promise<Endpoint | null> {
  const auth = await authorizeEndpointWithRole(req, endpoint, permission);
  return auth?.endpoint ?? null;
}

export async function authorizeEndpointWithRole(
  req: Request,
  endpoint: Endpoint,
  permission: EndpointPermission = "read",
): Promise<{ endpoint: Endpoint; role: WorkspaceRole; actorUserId: string | null } | null> {
  const bearer = readOwnerToken(req);
  let actorUserId: string | null = null;

  if (bearer?.startsWith("ht_")) {
    const user = await userFromApiToken(bearer);
    if (user) actorUserId = user.id;
  }
  if (!actorUserId && bearer && timingSafeEqualString(hashToken(bearer), endpoint.ownerTokenHash)) {
    return { endpoint, role: "owner", actorUserId: null };
  }
  if (!actorUserId) {
    const session = await sessionFromRequest(req);
    if (session) {
      if (req.method !== "GET" && req.method !== "HEAD") assertCsrf(req, session);
      actorUserId = session.userId;
    }
  }

  if (!actorUserId) return null;
  if (endpoint.userId && endpoint.userId === actorUserId) {
    return { endpoint, role: "owner", actorUserId };
  }
  if (endpoint.workspaceId) {
    const membership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: endpoint.workspaceId, userId: actorUserId } },
    });
    if (!membership) return null;
    const role = normalizeWorkspaceRole(membership.role);
    const minRole = PERMISSION_MIN_ROLE[permission];
    if (!hasWorkspacePermission(role, minRole)) {
      throw new HttpError(403, "You do not have permission for this action in this workspace.");
    }
    return { endpoint, role, actorUserId };
  }
  return null;
}

export async function listOwnedEndpoints(
  userId: string,
  workspaceId?: string | null,
): Promise<Array<{ endpoint: Endpoint; workspaceName: string | null; role: WorkspaceRole; stats: EndpointStats }>> {
  let items: Array<{ endpoint: Endpoint; workspaceName: string | null; role: WorkspaceRole }>;
  if (workspaceId) {
    const access = await requireWorkspaceMember(userId, workspaceId, "viewer");
    if (!access) throw new HttpError(404, "Workspace not found.");
    const rows = await prisma.endpoint.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
    });
    items = rows.map((endpoint) => ({
      endpoint,
      workspaceName: access.workspace.name,
      role: access.role,
    }));
  } else {
    const [personal, memberships] = await Promise.all([
      prisma.endpoint.findMany({
        where: { userId, workspaceId: null },
        orderBy: { createdAt: "desc" },
      }),
      prisma.workspaceMember.findMany({
        where: { userId },
        include: {
          workspace: {
            include: {
              endpoints: { orderBy: { createdAt: "desc" } },
            },
          },
        },
      }),
    ]);

    items = personal.map((endpoint) => ({ endpoint, workspaceName: null, role: "owner" as WorkspaceRole }));
    for (const membership of memberships) {
      const role = normalizeWorkspaceRole(membership.role);
      for (const endpoint of membership.workspace.endpoints) {
        items.push({
          endpoint,
          workspaceName: membership.workspace.name,
          role,
        });
      }
    }
    items.sort((a, b) => b.endpoint.createdAt.getTime() - a.endpoint.createdAt.getTime());
  }

  const endpointIds = items.map((item) => item.endpoint.id);
  const statsMap = await loadEndpointStats(endpointIds);
  return items.map((item) => ({
    ...item,
    stats: statsMap.get(item.endpoint.id) ?? emptyStats(),
  }));
}

function emptyStats(): EndpointStats {
  return {
    eventCount: 0,
    lastEventAt: null,
    unacknowledgedAlertCount: 0,
    activeRetryCount: 0,
    failedVerificationCount: 0,
  };
}

async function loadEndpointStats(endpointIds: string[]): Promise<Map<string, EndpointStats>> {
  const map = new Map<string, EndpointStats>();
  if (endpointIds.length === 0) return map;

  const [eventAgg, invalidAgg, alertAgg, retryAgg] = await Promise.all([
    prisma.event.groupBy({
      by: ["endpointId"],
      where: { endpointId: { in: endpointIds } },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.event.groupBy({
      by: ["endpointId"],
      where: { endpointId: { in: endpointIds }, verificationStatus: "invalid" },
      _count: { _all: true },
    }),
    prisma.alert.groupBy({
      by: ["endpointId"],
      where: { endpointId: { in: endpointIds }, acknowledgedAt: null },
      _count: { _all: true },
    }),
    prisma.replaySchedule.groupBy({
      by: ["endpointId"],
      where: { endpointId: { in: endpointIds }, status: { in: ["pending", "running"] } },
      _count: { _all: true },
    }),
  ]);

  const ensure = (id: string) => {
    let existing = map.get(id);
    if (!existing) {
      existing = emptyStats();
      map.set(id, existing);
    }
    return existing;
  };

  for (const row of eventAgg) {
    const entry = ensure(row.endpointId);
    entry.eventCount = row._count._all;
    entry.lastEventAt = row._max.createdAt?.toISOString() ?? null;
  }
  for (const row of invalidAgg) {
    ensure(row.endpointId).failedVerificationCount = row._count._all;
  }
  for (const row of alertAgg) {
    ensure(row.endpointId).unacknowledgedAlertCount = row._count._all;
  }
  for (const row of retryAgg) {
    ensure(row.endpointId).activeRetryCount = row._count._all;
  }
  return map;
}

export async function claimEndpoint(userId: string, endpointId: string, ownerToken: string): Promise<Endpoint> {
  if (!isEndpointId(endpointId)) throw new HttpError(404, "Endpoint not found.");
  const endpoint = await prisma.endpoint.findUnique({ where: { id: endpointId } });
  if (!endpoint || !timingSafeEqualString(hashToken(ownerToken), endpoint.ownerTokenHash)) {
    throw new HttpError(404, "Endpoint not found.");
  }
  if (endpoint.workspaceId) throw new HttpError(404, "Endpoint not found.");
  if (endpoint.userId && endpoint.userId !== userId) throw new HttpError(404, "Endpoint not found.");
  if (endpoint.userId === userId) return endpoint;
  return prisma.endpoint.update({ where: { id: endpoint.id }, data: { userId } });
}

export async function transferEndpoint(input: {
  endpoint: Endpoint;
  actorUserId: string;
  targetWorkspaceId?: string | null;
  targetEmail?: string;
  rotateOwnerToken?: boolean;
}): Promise<{ endpoint: Endpoint; workspaceName: string | null; role: WorkspaceRole; ownerToken?: string }> {
  let nextUserId: string | null = input.endpoint.userId;
  let nextWorkspaceId: string | null = input.endpoint.workspaceId;
  let nextWorkspaceName: string | null = null;
  let nextRole: WorkspaceRole = "owner";

  if (input.targetEmail) {
    const email = normalizeEmail(input.targetEmail);
    const targetUser = await prisma.user.findUnique({ where: { email } });
    if (!targetUser) {
      throw new HttpError(404, "No HookTrace account exists with that email.");
    }
    nextUserId = targetUser.id;
    nextWorkspaceId = null;
    nextWorkspaceName = null;
    nextRole = targetUser.id === input.actorUserId ? "owner" : "viewer";
  } else if (input.targetWorkspaceId) {
    const targetAccess = await requireWorkspaceMember(input.actorUserId, input.targetWorkspaceId, "admin");
    if (!targetAccess) {
      throw new HttpError(404, "Target workspace not found.");
    }
    nextUserId = null;
    nextWorkspaceId = targetAccess.workspace.id;
    nextWorkspaceName = targetAccess.workspace.name;
    nextRole = targetAccess.role;
  } else if (input.targetWorkspaceId === null) {
    nextUserId = input.actorUserId;
    nextWorkspaceId = null;
    nextWorkspaceName = null;
    nextRole = "owner";
  } else {
    throw new HttpError(400, "Choose a target workspace or user email.");
  }

  let ownerToken: string | undefined;
  const data: Prisma.EndpointUpdateInput = {
    user: nextUserId ? { connect: { id: nextUserId } } : { disconnect: true },
    workspace: nextWorkspaceId ? { connect: { id: nextWorkspaceId } } : { disconnect: true },
  };
  if (input.rotateOwnerToken) {
    ownerToken = generateToken();
    data.ownerTokenHash = hashToken(ownerToken);
  }

  const updated = await prisma.endpoint.update({
    where: { id: input.endpoint.id },
    data,
  });

  return {
    endpoint: updated,
    workspaceName: nextWorkspaceName,
    role: nextRole,
    ...(ownerToken ? { ownerToken } : {}),
  };
}

export function isEndpointId(id: string): boolean {
  return /^ep_[A-Za-z0-9_-]{16,64}$/.test(id);
}

export async function updateEndpoint(endpoint: Endpoint, update: EndpointUpdate): Promise<Endpoint> {
  const data: Prisma.EndpointUpdateInput = {};
  if (update.name !== undefined) data.name = update.name.trim() || "Untitled endpoint";
  if (update.responseStatus !== undefined) data.responseStatus = update.responseStatus;
  if (update.responseBody !== undefined) data.responseBody = update.responseBody;
  if (update.responseContentType !== undefined) data.responseContentType = update.responseContentType;
  if (update.toleranceSeconds !== undefined) data.toleranceSeconds = update.toleranceSeconds;
  if (update.retentionDays !== undefined) data.retentionDays = update.retentionDays;
  if (update.burstThreshold !== undefined) data.burstThreshold = update.burstThreshold;
  if (update.retryMaxAttempts !== undefined) data.retryMaxAttempts = update.retryMaxAttempts;
  if (update.retryBackoffStrategy !== undefined) data.retryBackoffStrategy = update.retryBackoffStrategy;
  if (update.retryInitialDelaySeconds !== undefined) data.retryInitialDelaySeconds = update.retryInitialDelaySeconds;
  if (update.retryMaxDelaySeconds !== undefined) data.retryMaxDelaySeconds = update.retryMaxDelaySeconds;
  if (update.signingHeader !== undefined) data.signingHeader = update.signingHeader?.trim() || null;
  if (update.signingEncoding !== undefined) data.signingEncoding = update.signingEncoding;
  if (update.timestampHeader !== undefined) data.timestampHeader = update.timestampHeader?.trim() || null;

  if (update.alertWebhookUrl !== undefined) {
    const trimmed = update.alertWebhookUrl?.trim() || null;
    if (trimmed) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new HttpError(400, "Enter a valid alert webhook URL.");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new HttpError(400, "Alert webhook URL must start with http:// or https://.");
      }
    }
    data.alertWebhookUrl = trimmed;
    if (!trimmed) data.alertWebhookSecretEnc = null;
  }
  if (update.alertWebhookSecret !== undefined) {
    data.alertWebhookSecretEnc = update.alertWebhookSecret ? encryptSecret(update.alertWebhookSecret) : null;
  }

  if (update.signingProvider !== undefined) {
    data.signingProvider = update.signingProvider;
    if (update.signingProvider === null) data.signingSecretEnc = null;
  }
  if (update.signingSecret !== undefined) {
    data.signingSecretEnc = update.signingSecret ? encryptSecret(update.signingSecret) : null;
  }

  return prisma.endpoint.update({ where: { id: endpoint.id }, data });
}

export function signingSettingsChanged(update: EndpointUpdate): boolean {
  return (
    update.signingProvider !== undefined ||
    update.signingSecret !== undefined ||
    update.signingHeader !== undefined ||
    update.signingEncoding !== undefined ||
    update.timestampHeader !== undefined ||
    update.toleranceSeconds !== undefined
  );
}

export function presentEndpoint(
  endpoint: Endpoint,
  options?: { includeSecret?: boolean; workspaceName?: string | null; role?: WorkspaceRole; stats?: EndpointStats },
): EndpointView & {
  signingSecret?: string | null;
} {
  const role = options?.role ?? "owner";
  const includeSecret = Boolean(options?.includeSecret && hasWorkspacePermission(role, "admin"));
  let preview: string | null = null;
  let signingSecret: string | null = null;
  if (endpoint.signingSecretEnc) {
    try {
      const plain = decryptSecret(endpoint.signingSecretEnc);
      preview = secretPreview(plain);
      if (includeSecret) signingSecret = plain;
    } catch {
      preview = "unavailable";
    }
  }
  let alertWebhookSecretPreview: string | null = null;
  if (endpoint.alertWebhookSecretEnc) {
    try {
      alertWebhookSecretPreview = secretPreview(decryptSecret(endpoint.alertWebhookSecretEnc));
    } catch {
      alertWebhookSecretPreview = "unavailable";
    }
  }
  const provider = isProvider(endpoint.signingProvider) ? endpoint.signingProvider : null;
  return {
    id: endpoint.id,
    name: endpoint.name,
    hookPath: `/h/${endpoint.id}`,
    workspaceId: endpoint.workspaceId ?? null,
    workspaceName: options?.workspaceName ?? null,
    role,
    responseStatus: endpoint.responseStatus,
    responseBody: endpoint.responseBody,
    responseContentType: endpoint.responseContentType,
    signingProvider: provider,
    hasSigningSecret: Boolean(endpoint.signingSecretEnc) && preview !== "unavailable",
    signingSecretPreview: preview,
    signingHeader: endpoint.signingHeader,
    signingEncoding: isSigningEncoding(endpoint.signingEncoding) ? endpoint.signingEncoding : "hex",
    timestampHeader: endpoint.timestampHeader,
    toleranceSeconds: endpoint.toleranceSeconds,
    retentionDays: endpoint.retentionDays,
    burstThreshold: endpoint.burstThreshold,
    alertWebhookUrl: endpoint.alertWebhookUrl ?? null,
    hasAlertWebhookSecret: Boolean(endpoint.alertWebhookSecretEnc) && alertWebhookSecretPreview !== "unavailable",
    alertWebhookSecretPreview,
    retryMaxAttempts: endpoint.retryMaxAttempts,
    retryBackoffStrategy: endpoint.retryBackoffStrategy === "fixed" ? "fixed" : "exponential",
    retryInitialDelaySeconds: endpoint.retryInitialDelaySeconds,
    retryMaxDelaySeconds: endpoint.retryMaxDelaySeconds,
    createdAt: endpoint.createdAt.toISOString(),
    ...(options?.stats ? { stats: options.stats } : {}),
    ...(includeSecret ? { signingSecret } : {}),
  };
}

export function signingSecretOf(endpoint: Endpoint): { secret: string | null; error?: string } {
  if (!endpoint.signingSecretEnc) return { secret: null };
  try {
    return { secret: decryptSecret(endpoint.signingSecretEnc) };
  } catch {
    return { secret: null, error: "decrypt" };
  }
}

export function alertWebhookSecretOf(endpoint: Endpoint): string | null {
  if (!endpoint.alertWebhookSecretEnc) return null;
  try {
    return decryptSecret(endpoint.alertWebhookSecretEnc);
  } catch {
    return null;
  }
}

export type { Event, Replay };

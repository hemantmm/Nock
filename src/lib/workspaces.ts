import type { User, Workspace, WorkspaceInvite, WorkspaceMember } from "@prisma/client";
import { normalizeEmail } from "./auth";
import { generateId, generateToken, hashToken } from "./crypto";
import { prisma } from "./db";
import { HttpError } from "./http";
import type {
  WorkspaceInviteView,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceSummaryView,
} from "./types";

const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function isWorkspaceId(id: string): boolean {
  return /^ws_[A-Za-z0-9_-]{12,64}$/.test(id);
}

export function normalizeWorkspaceRole(role: string | null | undefined): WorkspaceRole {
  if (role === "owner" || role === "admin" || role === "member" || role === "viewer") {
    return role;
  }
  return "viewer";
}

export function hasWorkspacePermission(role: WorkspaceRole, minRole: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

export async function createWorkspace(userId: string, name: string): Promise<WorkspaceSummaryView> {
  const cleanName = name.trim();
  if (!cleanName) throw new HttpError(400, "Workspace name is required.");
  const workspace = await prisma.$transaction(async (tx) => {
    const created = await tx.workspace.create({
      data: {
        id: generateId("ws", 12),
        name: cleanName,
      },
    });
    await tx.workspaceMember.create({
      data: {
        id: generateId("wsm", 12),
        workspaceId: created.id,
        userId,
        role: "owner",
      },
    });
    return created;
  });
  return {
    id: workspace.id,
    name: workspace.name,
    role: "owner",
    memberCount: 1,
    endpointCount: 0,
    createdAt: workspace.createdAt.toISOString(),
  };
}

export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummaryView[]> {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId },
    include: {
      workspace: {
        include: {
          _count: {
            select: { members: true, endpoints: true },
          },
        },
      },
    },
    orderBy: { workspace: { createdAt: "desc" } },
  });
  return rows.map((row) => ({
    id: row.workspace.id,
    name: row.workspace.name,
    role: normalizeWorkspaceRole(row.role),
    memberCount: row.workspace._count.members,
    endpointCount: row.workspace._count.endpoints,
    createdAt: row.workspace.createdAt.toISOString(),
  }));
}

export async function requireWorkspaceMember(
  userId: string,
  workspaceId: string,
  minRole: WorkspaceRole = "viewer",
): Promise<{ workspace: Workspace; member: WorkspaceMember; role: WorkspaceRole } | null> {
  if (!isWorkspaceId(workspaceId)) return null;
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    include: { workspace: true },
  });
  if (!member) return null;
  const role = normalizeWorkspaceRole(member.role);
  if (!hasWorkspacePermission(role, minRole)) {
    throw new HttpError(403, "You do not have permission for this action in this workspace.");
  }
  return { workspace: member.workspace, member, role };
}

export async function getWorkspaceMembersAndInvites(
  userId: string,
  workspaceId: string,
): Promise<{
  workspace: { id: string; name: string; role: WorkspaceRole; createdAt: string };
  members: WorkspaceMemberView[];
  invites: WorkspaceInviteView[];
} | null> {
  const access = await requireWorkspaceMember(userId, workspaceId, "viewer");
  if (!access) return null;

  const [members, invites] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { id: true, email: true, name: true } } },
      orderBy: { createdAt: "asc" },
    }),
    hasWorkspacePermission(access.role, "admin")
      ? prisma.workspaceInvite.findMany({
          where: { workspaceId, status: "pending", expiresAt: { gt: new Date() } },
          include: {
            workspace: { select: { name: true } },
            invitedBy: { select: { email: true } },
          },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);

  return {
    workspace: {
      id: access.workspace.id,
      name: access.workspace.name,
      role: access.role,
      createdAt: access.workspace.createdAt.toISOString(),
    },
    members: members.map((member) => ({
      id: member.id,
      userId: member.userId,
      email: member.user.email,
      name: member.user.name,
      role: normalizeWorkspaceRole(member.role),
      createdAt: member.createdAt.toISOString(),
    })),
    invites: invites.map(presentInvite),
  };
}

export async function createWorkspaceInvite(input: {
  workspaceId: string;
  invitedById: string;
  email?: string;
  role: Exclude<WorkspaceRole, "owner">;
  expiresInDays?: number;
}): Promise<{ invite: WorkspaceInviteView; token: string }> {
  const access = await requireWorkspaceMember(input.invitedById, input.workspaceId, "admin");
  if (!access) throw new HttpError(404, "Workspace not found.");

  const email = input.email ? normalizeEmail(input.email) : null;
  if (email) {
    const existingUser = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existingUser) {
      const existingMember = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: existingUser.id } },
      });
      if (existingMember) {
        throw new HttpError(409, "That user is already a member of this workspace.");
      }
    }
    await prisma.workspaceInvite.updateMany({
      where: { workspaceId: input.workspaceId, email, status: "pending" },
      data: { status: "revoked" },
    });
  }

  const token = generateToken(24);
  const days = input.expiresInDays ?? 7;
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const created = await prisma.workspaceInvite.create({
    data: {
      id: generateId("wsi", 12),
      workspaceId: input.workspaceId,
      invitedById: input.invitedById,
      email,
      role: input.role,
      tokenHash: hashToken(token),
      status: "pending",
      expiresAt,
    },
    include: {
      workspace: { select: { name: true } },
      invitedBy: { select: { email: true } },
    },
  });

  return { invite: presentInvite(created), token };
}

export async function previewInviteByToken(token: string): Promise<WorkspaceInviteView | null> {
  if (!token) return null;
  const invite = await prisma.workspaceInvite.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      workspace: { select: { name: true } },
      invitedBy: { select: { email: true } },
    },
  });
  if (!invite) return null;
  return presentInvite(invite);
}

export async function acceptInviteByToken(
  user: User,
  token: string,
): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }> {
  const invite = await prisma.workspaceInvite.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { workspace: true },
  });
  if (!invite) throw new HttpError(404, "Invite not found.");
  return acceptInviteRecord(user, invite);
}

export async function listPendingInvitesForEmail(email: string): Promise<WorkspaceInviteView[]> {
  const normalized = normalizeEmail(email);
  const rows = await prisma.workspaceInvite.findMany({
    where: {
      email: normalized,
      status: "pending",
      expiresAt: { gt: new Date() },
    },
    include: {
      workspace: { select: { name: true } },
      invitedBy: { select: { email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(presentInvite);
}

export async function acceptPendingInviteById(
  user: User,
  inviteId: string,
): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }> {
  const invite = await prisma.workspaceInvite.findUnique({
    where: { id: inviteId },
    include: { workspace: true },
  });
  if (!invite || !invite.email || normalizeEmail(invite.email) !== normalizeEmail(user.email)) {
    throw new HttpError(404, "Invite not found.");
  }
  return acceptInviteRecord(user, invite);
}

export async function declinePendingInviteById(user: User, inviteId: string): Promise<{ declined: true }> {
  const invite = await prisma.workspaceInvite.findUnique({ where: { id: inviteId } });
  if (!invite || !invite.email || normalizeEmail(invite.email) !== normalizeEmail(user.email)) {
    throw new HttpError(404, "Invite not found.");
  }
  if (invite.status !== "pending") {
    throw new HttpError(409, "This invite is no longer pending.");
  }
  await prisma.workspaceInvite.update({
    where: { id: invite.id },
    data: { status: "declined" },
  });
  return { declined: true };
}

export async function revokeWorkspaceInvite(
  actorUserId: string,
  workspaceId: string,
  inviteId: string,
): Promise<{ revoked: true }> {
  const access = await requireWorkspaceMember(actorUserId, workspaceId, "admin");
  if (!access) throw new HttpError(404, "Workspace not found.");
  const invite = await prisma.workspaceInvite.findFirst({
    where: { id: inviteId, workspaceId },
  });
  if (!invite) throw new HttpError(404, "Invite not found.");
  if (invite.status === "pending") {
    await prisma.workspaceInvite.update({
      where: { id: invite.id },
      data: { status: "revoked" },
    });
  }
  return { revoked: true };
}

export async function updateWorkspaceMemberRole(
  actorUserId: string,
  workspaceId: string,
  targetUserId: string,
  nextRole: WorkspaceRole,
): Promise<WorkspaceMemberView> {
  const access = await requireWorkspaceMember(actorUserId, workspaceId, "admin");
  if (!access) throw new HttpError(404, "Workspace not found.");

  const target = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  if (!target) throw new HttpError(404, "Workspace member not found.");

  const currentRole = normalizeWorkspaceRole(target.role);
  if (access.role !== "owner") {
    if (nextRole === "owner" || currentRole === "owner" || currentRole === "admin") {
      throw new HttpError(403, "Only workspace owners can manage owner or admin roles.");
    }
  }

  if (currentRole === "owner" && nextRole !== "owner") {
    const ownerCount = await prisma.workspaceMember.count({
      where: { workspaceId, role: "owner" },
    });
    if (ownerCount <= 1) {
      throw new HttpError(409, "Workspace must have at least one owner.");
    }
  }

  const updated = await prisma.workspaceMember.update({
    where: { id: target.id },
    data: { role: nextRole },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  return {
    id: updated.id,
    userId: updated.userId,
    email: updated.user.email,
    name: updated.user.name,
    role: normalizeWorkspaceRole(updated.role),
    createdAt: updated.createdAt.toISOString(),
  };
}

export async function removeWorkspaceMember(
  actorUserId: string,
  workspaceId: string,
  targetUserId: string,
): Promise<{ removed: true }> {
  const isSelf = actorUserId === targetUserId;
  const access = await requireWorkspaceMember(actorUserId, workspaceId, isSelf ? "viewer" : "admin");
  if (!access) throw new HttpError(404, "Workspace not found.");

  const target = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
  });
  if (!target) throw new HttpError(404, "Workspace member not found.");

  const targetRole = normalizeWorkspaceRole(target.role);
  if (!isSelf && access.role !== "owner" && (targetRole === "owner" || targetRole === "admin")) {
    throw new HttpError(403, "Only workspace owners can remove owners or admins.");
  }

  if (targetRole === "owner") {
    const ownerCount = await prisma.workspaceMember.count({
      where: { workspaceId, role: "owner" },
    });
    if (ownerCount <= 1) {
      throw new HttpError(409, "Workspace must have at least one owner.");
    }
  }

  await prisma.workspaceMember.delete({ where: { id: target.id } });
  return { removed: true };
}

async function acceptInviteRecord(
  user: User,
  invite: WorkspaceInvite & { workspace: Workspace },
): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }> {
  if (invite.status !== "pending") {
    throw new HttpError(409, `This invite has already been ${invite.status}.`);
  }
  if (invite.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(410, "This invite has expired.");
  }
  if (invite.email && normalizeEmail(invite.email) !== normalizeEmail(user.email)) {
    throw new HttpError(403, "This invite was issued for a different email address.");
  }

  const inviteRole = normalizeWorkspaceRole(invite.role);
  const finalRole = await prisma.$transaction(async (tx) => {
    const existing = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId: user.id } },
    });
    let assignedRole: WorkspaceRole = inviteRole;
    if (existing) {
      const existingRole = normalizeWorkspaceRole(existing.role);
      assignedRole = ROLE_RANK[existingRole] >= ROLE_RANK[inviteRole] ? existingRole : inviteRole;
      if (assignedRole !== existingRole) {
        await tx.workspaceMember.update({
          where: { id: existing.id },
          data: { role: assignedRole },
        });
      }
    } else {
      await tx.workspaceMember.create({
        data: {
          id: generateId("wsm", 12),
          workspaceId: invite.workspaceId,
          userId: user.id,
          role: inviteRole,
        },
      });
    }
    await tx.workspaceInvite.update({
      where: { id: invite.id },
      data: {
        status: "accepted",
        acceptedById: user.id,
        acceptedAt: new Date(),
      },
    });
    return assignedRole;
  });

  return {
    workspaceId: invite.workspaceId,
    workspaceName: invite.workspace.name,
    role: finalRole,
  };
}

function presentInvite(
  invite: WorkspaceInvite & {
    workspace: { name: string };
    invitedBy: { email: string } | null;
  },
): WorkspaceInviteView {
  const expired = invite.status === "pending" && invite.expiresAt.getTime() <= Date.now();
  const status = (expired ? "expired" : invite.status) as WorkspaceInviteView["status"];
  const role =
    invite.role === "admin" || invite.role === "member" || invite.role === "viewer"
      ? invite.role
      : "member";
  return {
    id: invite.id,
    workspaceId: invite.workspaceId,
    workspaceName: invite.workspace.name,
    email: invite.email,
    role,
    status,
    invitedByEmail: invite.invitedBy?.email ?? null,
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
  };
}

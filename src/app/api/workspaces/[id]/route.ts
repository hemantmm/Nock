import { requireRequestUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { errorResponse, json, readJson } from "@/lib/http";
import { parseSchema, updateWorkspaceSchema } from "@/lib/validation";
import { getWorkspaceMembersAndInvites, requireWorkspaceMember } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const detail = await getWorkspaceMembersAndInvites(user.id, id);
    if (!detail) return json({ error: "Workspace not found." }, 404);
    return json(detail);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const access = await requireWorkspaceMember(user.id, id, "admin");
    if (!access) return json({ error: "Workspace not found." }, 404);
    const body = parseSchema(updateWorkspaceSchema, await readJson(req));
    const updated = await prisma.workspace.update({
      where: { id: access.workspace.id },
      data: { name: body.name.trim() },
    });
    return json({
      workspace: {
        id: updated.id,
        name: updated.name,
        role: access.role,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const access = await requireWorkspaceMember(user.id, id, "owner");
    if (!access) return json({ error: "Workspace not found." }, 404);
    await prisma.workspace.delete({ where: { id: access.workspace.id } });
    return json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}

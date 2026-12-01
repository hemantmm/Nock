import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json, readJson } from "@/lib/http";
import { createInviteSchema, parseSchema } from "@/lib/validation";
import { createWorkspaceInvite, getWorkspaceMembersAndInvites } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const detail = await getWorkspaceMembersAndInvites(user.id, id);
    if (!detail) return json({ error: "Workspace not found." }, 404);
    return json({ invites: detail.invites });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const body = parseSchema(createInviteSchema, await readJson(req));
    const created = await createWorkspaceInvite({
      workspaceId: id,
      invitedById: user.id,
      email: body.email,
      role: body.role,
      expiresInDays: body.expiresInDays,
    });
    const invitePath = `/invite/${encodeURIComponent(created.token)}`;
    return json({ invite: created.invite, token: created.token, invitePath }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { revokeWorkspaceInvite } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; inviteId: string }> };

export async function DELETE(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id, inviteId } = await context.params;
    const result = await revokeWorkspaceInvite(user.id, id, inviteId);
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

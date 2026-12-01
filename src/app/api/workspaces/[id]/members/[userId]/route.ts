import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json, readJson } from "@/lib/http";
import { parseSchema, updateMemberRoleSchema } from "@/lib/validation";
import { removeWorkspaceMember, updateWorkspaceMemberRole } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; userId: string }> };

export async function PATCH(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id, userId } = await context.params;
    const body = parseSchema(updateMemberRoleSchema, await readJson(req));
    const member = await updateWorkspaceMemberRole(user.id, id, userId, body.role);
    return json({ member });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { id, userId } = await context.params;
    const result = await removeWorkspaceMember(user.id, id, userId);
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

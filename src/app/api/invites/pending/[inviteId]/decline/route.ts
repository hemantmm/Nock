import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { declinePendingInviteById } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ inviteId: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { inviteId } = await context.params;
    const result = await declinePendingInviteById(user, inviteId);
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

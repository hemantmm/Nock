import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { acceptPendingInviteById } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ inviteId: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { inviteId } = await context.params;
    const joined = await acceptPendingInviteById(user, inviteId);
    return json(joined);
  } catch (error) {
    return errorResponse(error);
  }
}

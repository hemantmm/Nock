import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { acceptInviteByToken, previewInviteByToken } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ token: string }> };

export async function GET(_req: Request, context: RouteContext): Promise<Response> {
  try {
    const { token } = await context.params;
    const invite = await previewInviteByToken(decodeURIComponent(token));
    if (!invite) return json({ error: "Invite not found." }, 404);
    return json({ invite });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const { token } = await context.params;
    const joined = await acceptInviteByToken(user, decodeURIComponent(token));
    return json(joined);
  } catch (error) {
    return errorResponse(error);
  }
}

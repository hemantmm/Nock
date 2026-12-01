import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json, readJson } from "@/lib/http";
import { createWorkspaceSchema, parseSchema } from "@/lib/validation";
import { createWorkspace, listPendingInvitesForEmail, listUserWorkspaces } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const [workspaces, pendingInvites] = await Promise.all([
      listUserWorkspaces(user.id),
      listPendingInvitesForEmail(user.email),
    ]);
    return json({ workspaces, pendingInvites });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const body = parseSchema(createWorkspaceSchema, await readJson(req));
    const workspace = await createWorkspace(user.id, body.name);
    return json({ workspace }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

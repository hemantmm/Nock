import { presentEndpoint, requireEndpointWithRole, transferEndpoint } from "@/lib/endpoints";
import { HttpError, errorResponse, json, readJson } from "@/lib/http";
import { parseSchema, transferEndpointSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const access = await requireEndpointWithRole(req, id, "owner");
    if (!access) return json({ error: "Endpoint not found." }, 404);

    const body = parseSchema(transferEndpointSchema, await readJson(req));
    if (!body.targetEmail && body.targetWorkspaceId === undefined) {
      throw new HttpError(400, "Choose a target workspace or user email.");
    }
    if (body.targetWorkspaceId !== undefined && !access.actorUserId) {
      throw new HttpError(401, "Sign in required to transfer an endpoint to or from a workspace.");
    }

    const result = await transferEndpoint({
      endpoint: access.endpoint,
      actorUserId: access.actorUserId ?? "",
      targetWorkspaceId: body.targetWorkspaceId,
      targetEmail: body.targetEmail,
      rotateOwnerToken: body.rotateOwnerToken,
    });

    return json({
      endpoint: presentEndpoint(result.endpoint, {
        workspaceName: result.workspaceName,
        role: result.role,
      }),
      ...(result.ownerToken ? { token: result.ownerToken } : {}),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

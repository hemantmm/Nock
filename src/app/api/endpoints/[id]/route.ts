import {
  presentEndpoint,
  requireEndpoint,
  requireEndpointWithRole,
  signingSettingsChanged,
  updateEndpoint,
} from "@/lib/endpoints";
import { reverifyRecentEvents } from "@/lib/capture";
import { prisma } from "@/lib/db";
import { errorResponse, json, readJson } from "@/lib/http";
import { parseSchema, updateEndpointSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    const includeSecret = url.searchParams.get("includeSecret") === "1";
    const access = await requireEndpointWithRole(req, id, includeSecret ? "manage" : "read");
    if (!access) return json({ error: "Endpoint not found." }, 404);
    return json(
      presentEndpoint(access.endpoint, {
        includeSecret,
        workspaceName: access.workspaceName,
        role: access.role,
      }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const access = await requireEndpointWithRole(req, id, "manage");
    if (!access) return json({ error: "Endpoint not found." }, 404);
    const update = parseSchema(updateEndpointSchema, await readJson(req));
    if (update.signingSecret === "") update.signingSecret = null;
    if (update.alertWebhookUrl === "") update.alertWebhookUrl = null;
    if (update.alertWebhookSecret === "") update.alertWebhookSecret = null;
    const saved = await updateEndpoint(access.endpoint, update);
    if (signingSettingsChanged(update)) await reverifyRecentEvents(saved);
    return json(
      presentEndpoint(saved, {
        workspaceName: access.workspaceName,
        role: access.role,
      }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const endpoint = await requireEndpoint(req, id, "owner");
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);
    await prisma.endpoint.delete({ where: { id: endpoint.id } });
    return json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}

import { acknowledgeEndpointAlerts } from "@/lib/alerts";
import { requireEndpointWithRole } from "@/lib/endpoints";
import { errorResponse, json, readJson } from "@/lib/http";
import { acknowledgeEndpointAlertsSchema, parseSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const access = await requireEndpointWithRole(req, id, "operate");
    if (!access) return json({ error: "Endpoint not found." }, 404);

    const body = parseSchema(acknowledgeEndpointAlertsSchema, await readJson(req));
    const result = await acknowledgeEndpointAlerts({
      endpointId: access.endpoint.id,
      userId: access.actorUserId,
      alertIds: body.alertIds,
      all: body.all,
      type: body.type,
    });
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

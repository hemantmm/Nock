import { acknowledgeGlobalAlerts } from "@/lib/alerts";
import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json, readJson } from "@/lib/http";
import { acknowledgeGlobalAlertsSchema, parseSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const body = parseSchema(acknowledgeGlobalAlertsSchema, await readJson(req));
    const result = await acknowledgeGlobalAlerts({
      userId: user.id,
      endpointId: body.endpointId,
      alertIds: body.alertIds,
      all: body.all,
      type: body.type,
    });
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

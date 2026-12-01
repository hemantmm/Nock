import { getEvent } from "@/lib/capture";
import { requireEndpoint } from "@/lib/endpoints";
import { errorResponse, json, readJson } from "@/lib/http";
import { replayCapturedEvent } from "@/lib/replay";
import { parseSchema, replaySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; eventId: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id, eventId } = await context.params;
    const endpoint = await requireEndpoint(req, id, "operate");
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);
    const event = await getEvent(endpoint.id, eventId);
    if (!event) return json({ error: "Request not found." }, 404);
    const body = parseSchema(replaySchema, await readJson(req, 2_000_000));
    const result = await replayCapturedEvent({
      event,
      targetUrl: body.targetUrl,
      method: body.method,
      headers: body.headers,
      body: body.body,
      includeSensitive: body.includeSensitive,
      retry: body.retry,
    });
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

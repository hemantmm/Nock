import { sendTestAlert } from "@/lib/alerts";
import { requireEndpoint } from "@/lib/endpoints";
import { errorResponse, json, readJson } from "@/lib/http";
import { consumeRate } from "@/lib/rate-limit";
import { parseSchema, testAlertSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const endpoint = await requireEndpoint(req, id, "operate");
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);

    const limit = await consumeRate(`alert-test:${endpoint.id}`, 20, 60_000);
    if (!limit.ok) {
      return json({ error: "Too many test alerts. Wait a minute." }, 429, {
        "retry-after": String(limit.retryAfterSec),
      });
    }

    const body = parseSchema(testAlertSchema, await readJson(req));
    const result = await sendTestAlert({
      endpoint,
      webhookUrl: body.webhookUrl,
      webhookSecret: body.webhookSecret,
      message: body.message,
    });
    return json(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

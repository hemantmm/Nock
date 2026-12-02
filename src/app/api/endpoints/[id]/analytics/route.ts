import { getEndpointAnalytics, parseAnalyticsWindow } from "@/lib/analytics";
import { requireEndpoint } from "@/lib/endpoints";
import { errorResponse, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const endpoint = await requireEndpoint(req, id, "read");
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);
    const window = parseAnalyticsWindow(new URL(req.url).searchParams.get("window"));
    const analytics = await getEndpointAnalytics(endpoint.id, window);
    return json(analytics);
  } catch (error) {
    return errorResponse(error);
  }
}

import { requireEndpoint } from "@/lib/endpoints";
import { errorResponse, json } from "@/lib/http";
import { listEndpointSchedules } from "@/lib/retries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    const endpoint = await requireEndpoint(req, id);
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);
    const statusParam = new URL(req.url).searchParams.get("status");
    const status = statusParam === "active" ? "active" : "all";
    const schedules = await listEndpointSchedules(endpoint.id, status);
    return json({ schedules });
  } catch (error) {
    return errorResponse(error);
  }
}

import { requireEndpoint } from "@/lib/endpoints";
import { errorResponse, json } from "@/lib/http";
import { stopReplaySchedule } from "@/lib/retries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; scheduleId: string }> };

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  try {
    const { id, scheduleId } = await context.params;
    const endpoint = await requireEndpoint(req, id, "operate");
    if (!endpoint) return json({ error: "Endpoint not found." }, 404);
    const schedule = await stopReplaySchedule(endpoint.id, scheduleId);
    return json({ schedule });
  } catch (error) {
    return errorResponse(error);
  }
}

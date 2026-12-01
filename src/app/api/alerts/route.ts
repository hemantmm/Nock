import { listUserAlerts } from "@/lib/alerts";
import { requireRequestUser } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const user = await requireRequestUser(req);
    const unacknowledgedOnly = new URL(req.url).searchParams.get("unacknowledged") === "1";
    const result = await listUserAlerts(user.id, { unacknowledgedOnly });
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

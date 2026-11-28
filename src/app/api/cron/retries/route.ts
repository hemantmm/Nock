import { timingSafeEqualString } from "@/lib/crypto";
import { errorResponse, json } from "@/lib/http";
import { processDueRetries } from "@/lib/retries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function runRetries(req: Request): Promise<Response> {
  try {
    const secret = process.env.CRON_SECRET;
    const header = req.headers.get("authorization") ?? "";
    const provided = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    if (!secret || !provided || !timingSafeEqualString(provided, secret)) {
      return json({ error: "Unauthorized." }, 401);
    }
    const result = await processDueRetries();
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = runRetries;
export const POST = runRetries;

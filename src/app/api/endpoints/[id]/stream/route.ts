import { latestEventId, paginateEventsAfter, toSummary } from "@/lib/capture";
import { subscribe } from "@/lib/bus";
import { requireEndpoint } from "@/lib/endpoints";
import { json } from "@/lib/http";
import type { LiveMessage } from "@/lib/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  const endpoint = await requireEndpoint(req, id);
  if (!endpoint) return json({ error: "Endpoint not found." }, 404);

  const lastEventId = req.headers.get("last-event-id");
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  const cleanup = () => {
    closed = true;
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = undefined;
    unsubscribe();
  };
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (idLine: string | null, message: LiveMessage) => {
        if (closed || req.signal.aborted) return;
        const prefix = idLine ? `id: ${idLine}\n` : "";
        try {
          controller.enqueue(encoder.encode(`${prefix}data: ${JSON.stringify(message)}\n\n`));
        } catch {
          cleanup();
        }
      };

      const onAbort = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };
      req.signal.addEventListener("abort", onAbort, { once: true });

      let replaying = true;
      const queued: LiveMessage[] = [];
      unsubscribe = subscribe(endpoint.id, (message) => {
        if (closed || req.signal.aborted) return;
        if (replaying) queued.push(message);
        else send(message.type === "event" ? message.event.id : null, message);
      });

      try {
        const latest = await latestEventId(endpoint.id);
        send(null, { type: "hello", endpointId: endpoint.id, latestEventId: latest });
        const seen = new Set<string>();
        if (lastEventId) {
          for await (const batch of paginateEventsAfter(endpoint.id, lastEventId, { signal: req.signal })) {
            if (closed || req.signal.aborted) break;
            for (const event of batch) {
              if (closed || req.signal.aborted) break;
              seen.add(event.id);
              send(event.id, { type: "event", event: toSummary(event) });
            }
          }
        }
        if (closed || req.signal.aborted) {
          cleanup();
          queued.length = 0;
          return;
        }
        replaying = false;
        for (const message of queued.splice(0)) {
          if (message.type === "event" && seen.has(message.event.id)) continue;
          send(message.type === "event" ? message.event.id : null, message);
        }
      } catch {
        replaying = false;
        queued.length = 0;
        const wasClosed = closed || req.signal.aborted;
        cleanup();
        if (!wasClosed) {
          try {
            controller.close();
          } catch {
            // Already closed.
          }
        }
        return;
      }

      if (closed || req.signal.aborted) {
        cleanup();
        return;
      }
      heartbeat = setInterval(() => {
        if (closed || req.signal.aborted) {
          cleanup();
          return;
        }
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          cleanup();
        }
      }, 15_000);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

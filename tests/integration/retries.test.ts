import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as cronRetriesRoute } from "../../src/app/api/cron/retries/route";
import { POST as createEndpointRoute } from "../../src/app/api/endpoints/route";
import { PATCH as updateEndpointRoute } from "../../src/app/api/endpoints/[id]/route";
import { POST as replayRoute } from "../../src/app/api/endpoints/[id]/events/[eventId]/replay/route";
import { GET as listSchedulesRoute } from "../../src/app/api/endpoints/[id]/schedules/route";
import { POST as retryScheduleRoute } from "../../src/app/api/endpoints/[id]/schedules/[scheduleId]/retry/route";
import { POST as stopScheduleRoute } from "../../src/app/api/endpoints/[id]/schedules/[scheduleId]/stop/route";
import { POST as ingest } from "../../src/app/h/[endpointId]/[[...path]]/route";
import { prisma } from "../../src/lib/db";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { processDueRetries } from "../../src/lib/retries";

function authed(url: string, token: string, init?: RequestInit): Request {
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return new Request(url, { ...init, headers });
}

describe("scheduled retries", () => {
  beforeAll(async () => {
    await prisma.endpoint.deleteMany({ where: { name: { startsWith: "test-retry-" } } });
  });

  beforeEach(async () => {
    await resetRateLimits();
  });

  afterAll(async () => {
    await prisma.endpoint.deleteMany({ where: { name: { startsWith: "test-retry-" } } });
    await prisma.$disconnect();
  });

  it("retries failed replays with exponential backoff up to maxAttempts, and supports manual stop & retry", async () => {
    let nextStatus = 503;
    let hits = 0;
    const server = http.createServer((_req, res) => {
      hits += 1;
      res.writeHead(nextStatus, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: nextStatus < 400 }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const targetUrl = `http://127.0.0.1:${port}/webhook`;

    process.env.HOOKTRACE_ALLOW_PRIVATE_TARGETS = "true";
    try {
      const epRes = await createEndpointRoute(
        new Request("http://localhost/api/endpoints", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.50" },
          body: JSON.stringify({ name: "test-retry-ep" }),
        }),
      );
      const endpoint = (await epRes.json()) as { id: string; token: string };

      const ingested = await ingest(
        new Request(`http://localhost/h/${endpoint.id}`, { method: "POST", body: '{"event":"fail"}' }),
        { params: Promise.resolve({ endpointId: endpoint.id }) },
      );
      const eventId = ingested.headers.get("x-hooktrace-event")!;

      // Initial replay fails with 503 and creates schedule (maxAttempts = 3, exponential 10s -> 20s)
      const r1 = await replayRoute(
        authed(`http://localhost/api/endpoints/${endpoint.id}/events/${eventId}/replay`, endpoint.token, {
          method: "POST",
          body: JSON.stringify({
            targetUrl,
            retry: {
              maxAttempts: 3,
              backoffStrategy: "exponential",
              initialDelaySeconds: 10,
              maxDelaySeconds: 60,
            },
          }),
        }),
        { params: Promise.resolve({ id: endpoint.id, eventId }) },
      );
      expect(r1.status).toBe(200);
      const r1Body = (await r1.json()) as {
        replay: { responseStatus: number };
        schedule: { id: string; status: string; attemptCount: number; maxAttempts: number };
      };
      expect(r1Body.replay.responseStatus).toBe(503);
      expect(r1Body.schedule.status).toBe("pending");
      expect(r1Body.schedule.attemptCount).toBe(1);
      const scheduleId = r1Body.schedule.id;

      // Force nextRunAt into the past and process due retries (attempt #2 -> fails -> still pending)
      await prisma.replaySchedule.update({ where: { id: scheduleId }, data: { nextRunAt: new Date(Date.now() - 1000) } });
      const run2 = await processDueRetries();
      expect(run2.rescheduled).toBeGreaterThanOrEqual(1);

      const after2 = await prisma.replaySchedule.findUniqueOrThrow({ where: { id: scheduleId } });
      expect(after2.attemptCount).toBe(2);
      expect(after2.status).toBe("pending");
      // Backoff after 2nd failure should be 20s
      const delayMs = after2.nextRunAt!.getTime() - after2.updatedAt.getTime();
      expect(delayMs).toBeGreaterThanOrEqual(15_000);
      expect(delayMs).toBeLessThanOrEqual(25_000);

      // Force attempt #3 -> fails -> exhausted
      await prisma.replaySchedule.update({ where: { id: scheduleId }, data: { nextRunAt: new Date(Date.now() - 1000) } });
      const run3 = await processDueRetries();
      expect(run3.exhausted).toBeGreaterThanOrEqual(1);
      const after3 = await prisma.replaySchedule.findUniqueOrThrow({ where: { id: scheduleId } });
      expect(after3.attemptCount).toBe(3);
      expect(after3.status).toBe("exhausted");
      expect(after3.nextRunAt).toBeNull();
      expect(hits).toBe(3);

      // Target recovers; manual retry on exhausted schedule succeeds!
      nextStatus = 200;
      const manualOk = await retryScheduleRoute(
        authed(`http://localhost/api/endpoints/${endpoint.id}/schedules/${scheduleId}/retry`, endpoint.token, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: endpoint.id, scheduleId }) },
      );
      expect(manualOk.status).toBe(200);
      const manualBody = (await manualOk.json()) as {
        schedule: { status: string; attemptCount: number };
        replay: { responseStatus: number };
      };
      expect(manualBody.replay.responseStatus).toBe(200);
      expect(manualBody.schedule.status).toBe("succeeded");
      expect(manualBody.schedule.attemptCount).toBe(4);

      // Endpoint default retry policy + Stop test
      nextStatus = 502;
      await updateEndpointRoute(
        authed(`http://localhost/api/endpoints/${endpoint.id}`, endpoint.token, {
          method: "PATCH",
          body: JSON.stringify({
            retryMaxAttempts: 3,
            retryBackoffStrategy: "fixed",
            retryInitialDelaySeconds: 15,
            retryMaxDelaySeconds: 60,
          }),
        }),
        { params: Promise.resolve({ id: endpoint.id }) },
      );

      const r2 = await replayRoute(
        authed(`http://localhost/api/endpoints/${endpoint.id}/events/${eventId}/replay`, endpoint.token, {
          method: "POST",
          body: JSON.stringify({ targetUrl }),
        }),
        { params: Promise.resolve({ id: endpoint.id, eventId }) },
      );
      const r2Body = (await r2.json()) as { schedule: { id: string; status: string } };
      expect(r2Body.schedule.status).toBe("pending");

      const stopped = await stopScheduleRoute(
        authed(`http://localhost/api/endpoints/${endpoint.id}/schedules/${r2Body.schedule.id}/stop`, endpoint.token, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: endpoint.id, scheduleId: r2Body.schedule.id }) },
      );
      expect(stopped.status).toBe(200);
      const stoppedBody = (await stopped.json()) as { schedule: { status: string; nextRunAt: string | null } };
      expect(stoppedBody.schedule.status).toBe("stopped");
      expect(stoppedBody.schedule.nextRunAt).toBeNull();

      // List schedules
      const listed = await listSchedulesRoute(
        authed(`http://localhost/api/endpoints/${endpoint.id}/schedules`, endpoint.token),
        { params: Promise.resolve({ id: endpoint.id }) },
      );
      expect(listed.status).toBe(200);
      const listBody = (await listed.json()) as { schedules: { id: string }[] };
      expect(listBody.schedules).toHaveLength(2);

      // Cron auth check
      const previousCron = process.env.CRON_SECRET;
      process.env.CRON_SECRET = "cron-secret-test";
      try {
        const unauthCron = await cronRetriesRoute(new Request("http://localhost/api/cron/retries", { method: "POST" }));
        expect(unauthCron.status).toBe(401);
        const okCron = await cronRetriesRoute(
          new Request("http://localhost/api/cron/retries", {
            method: "POST",
            headers: { authorization: "Bearer cron-secret-test" },
          }),
        );
        expect(okCron.status).toBe(200);
      } finally {
        if (previousCron === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = previousCron;
      }
    } finally {
      process.env.HOOKTRACE_ALLOW_PRIVATE_TARGETS = "false";
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});

import http from "node:http";
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signup } from "../../src/app/api/auth/signup/route";
import { GET as listEndpointsRoute, POST as createEndpointRoute } from "../../src/app/api/endpoints/route";
import { PATCH as updateEndpointRoute } from "../../src/app/api/endpoints/[id]/route";
import { GET as analyticsRoute } from "../../src/app/api/endpoints/[id]/analytics/route";
import { POST as replayRoute } from "../../src/app/api/endpoints/[id]/events/[eventId]/replay/route";
import { POST as ingest } from "../../src/app/h/[endpointId]/[[...path]]/route";
import { prisma } from "../../src/lib/db";
import { resetRateLimits } from "../../src/lib/rate-limit";

async function signUp(email: string) {
  const response = await signup(
    new Request("http://localhost/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": email },
      body: JSON.stringify({ email, password: "correct-horse-battery", name: "metrics" }),
    }),
  );
  expect(response.status).toBe(201);
  const body = (await response.json()) as { csrfToken: string };
  const cookie = response.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  return { cookie, csrf: body.csrfToken };
}

function authed(url: string, auth: { cookie: string; csrf: string }, init?: RequestInit): Request {
  const headers = new Headers(init?.headers);
  headers.set("cookie", auth.cookie);
  headers.set("x-csrf-token", auth.csrf);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return new Request(url, { ...init, headers });
}

describe("endpoint analytics and dashboard stats", () => {
  beforeEach(async () => {
    await resetRateLimits();
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { endsWith: "@analytics.hooktrace.test" } } });
    await prisma.$disconnect();
  });

  it("computes traffic buckets, verification pass rate, replay success rate, and endpoint list stats", async () => {
    const auth = await signUp("owner@analytics.hooktrace.test");
    const created = await createEndpointRoute(
      authed("http://localhost/api/endpoints", auth, {
        method: "POST",
        body: JSON.stringify({ name: "Analytics Endpoint" }),
      }),
    );
    expect(created.status).toBe(201);
    const ep = (await created.json()) as { id: string };

    const secret = "whsec_analytics";
    await updateEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}`, auth, {
        method: "PATCH",
        body: JSON.stringify({ signingProvider: "stripe", signingSecret: secret }),
      }),
      { params: Promise.resolve({ id: ep.id }) },
    );

    const ts = Math.floor(Date.now() / 1000);
    const payload = '{"ok":true}';
    const validSig = createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex");

    const okIngest = await ingest(
      new Request(`http://localhost/h/${ep.id}`, {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=${validSig}` },
        body: payload,
      }),
      { params: Promise.resolve({ endpointId: ep.id }) },
    );
    const okEventId = okIngest.headers.get("x-hooktrace-event")!;

    await ingest(
      new Request(`http://localhost/h/${ep.id}`, {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": `t=${ts},v1=deadbeef` },
        body: payload,
      }),
      { params: Promise.resolve({ endpointId: ep.id }) },
    );

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    process.env.HOOKTRACE_ALLOW_PRIVATE_TARGETS = "true";

    try {
      await replayRoute(
        authed(`http://localhost/api/endpoints/${ep.id}/events/${okEventId}/replay`, auth, {
          method: "POST",
          body: JSON.stringify({ targetUrl: `http://127.0.0.1:${port}/hook` }),
        }),
        { params: Promise.resolve({ id: ep.id, eventId: okEventId }) },
      );
    } finally {
      process.env.HOOKTRACE_ALLOW_PRIVATE_TARGETS = "false";
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }

    const analyticsRes = await analyticsRoute(
      authed(`http://localhost/api/endpoints/${ep.id}/analytics?window=24h`, auth),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(analyticsRes.status).toBe(200);
    const analytics = (await analyticsRes.json()) as {
      window: string;
      events: { total: number; valid: number; invalid: number; verificationPassRate: number | null };
      replays: { total: number; succeeded: number; failed: number; successRate: number | null };
      alerts: { unacknowledged: number };
      buckets: Array<{ total: number }>;
    };
    expect(analytics.window).toBe("24h");
    expect(analytics.events.total).toBe(2);
    expect(analytics.events.valid).toBe(1);
    expect(analytics.events.invalid).toBe(1);
    expect(analytics.events.verificationPassRate).toBe(50);
    expect(analytics.replays.total).toBe(1);
    expect(analytics.replays.succeeded).toBe(1);
    expect(analytics.replays.successRate).toBe(100);
    expect(analytics.alerts.unacknowledged).toBe(1);
    expect(analytics.buckets).toHaveLength(24);
    expect(analytics.buckets.reduce((sum, b) => sum + b.total, 0)).toBe(2);

    const listRes = await listEndpointsRoute(authed("http://localhost/api/endpoints", auth));
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as {
      endpoints: Array<{
        id: string;
        stats?: {
          eventCount: number;
          lastEventAt: string | null;
          unacknowledgedAlertCount: number;
          failedVerificationCount: number;
        };
      }>;
    };
    const item = listed.endpoints.find((e) => e.id === ep.id);
    expect(item?.stats?.eventCount).toBe(2);
    expect(item?.stats?.failedVerificationCount).toBe(1);
    expect(item?.stats?.unacknowledgedAlertCount).toBe(1);
    expect(item?.stats?.lastEventAt).toBeTruthy();
  });
});

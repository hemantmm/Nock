import http from "node:http";
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signup } from "../../src/app/api/auth/signup/route";
import { GET as listGlobalAlerts } from "../../src/app/api/alerts/route";
import { POST as acknowledgeGlobalAlertsRoute } from "../../src/app/api/alerts/acknowledge/route";
import { POST as createEndpointRoute, GET as listEndpointsRoute } from "../../src/app/api/endpoints/route";
import { DELETE as deleteEndpointRoute, GET as getEndpointRoute, PATCH as updateEndpointRoute } from "../../src/app/api/endpoints/[id]/route";
import { GET as listEndpointAlertsRoute } from "../../src/app/api/endpoints/[id]/alerts/route";
import { POST as acknowledgeEndpointAlertsRoute } from "../../src/app/api/endpoints/[id]/alerts/acknowledge/route";
import { POST as testAlertRoute } from "../../src/app/api/endpoints/[id]/alerts/test/route";
import { POST as transferEndpointRoute } from "../../src/app/api/endpoints/[id]/transfer/route";
import { POST as sendSampleRoute } from "../../src/app/api/endpoints/[id]/sample/route";
import { GET as previewInviteRoute, POST as acceptInviteTokenRoute } from "../../src/app/api/invites/[token]/accept/route";
import { POST as acceptPendingInviteRoute } from "../../src/app/api/invites/pending/[inviteId]/accept/route";
import { POST as declinePendingInviteRoute } from "../../src/app/api/invites/pending/[inviteId]/decline/route";
import { GET as listWorkspacesRoute, POST as createWorkspaceRoute } from "../../src/app/api/workspaces/route";
import { DELETE as deleteWorkspaceRoute, GET as getWorkspaceRoute } from "../../src/app/api/workspaces/[id]/route";
import { POST as createInviteRoute } from "../../src/app/api/workspaces/[id]/invites/route";
import { DELETE as revokeInviteRoute } from "../../src/app/api/workspaces/[id]/invites/[inviteId]/route";
import { DELETE as removeMemberRoute, PATCH as updateMemberRoleRoute } from "../../src/app/api/workspaces/[id]/members/[userId]/route";
import { prisma } from "../../src/lib/db";
import { resetRateLimits } from "../../src/lib/rate-limit";

type Auth = { userId: string; cookie: string; csrf: string };

async function signUp(email: string): Promise<Auth> {
  const response = await signup(
    new Request("http://localhost/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": email },
      body: JSON.stringify({ email, password: "correct-horse-battery", name: email.split("@")[0] }),
    }),
  );
  expect(response.status).toBe(201);
  const body = (await response.json()) as { user: { id: string }; csrfToken: string };
  const cookies = response.headers.getSetCookie().map((item) => item.split(";")[0]);
  return { userId: body.user.id, cookie: cookies.join("; "), csrf: body.csrfToken };
}

function authed(url: string, auth: Auth, init?: RequestInit): Request {
  const headers = new Headers(init?.headers);
  headers.set("cookie", auth.cookie);
  headers.set("x-csrf-token", auth.csrf);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return new Request(url, { ...init, headers });
}

describe("workspaces, invites, endpoint transfer, and alerts", () => {
  beforeEach(async () => {
    await resetRateLimits();
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { endsWith: "@ws.hooktrace.test" } } });
    await prisma.workspace.deleteMany({ where: { name: { startsWith: "TestWS" } } });
    await prisma.$disconnect();
  });

  it("supports workspace creation, link/email invites, RBAC roles, transfer, and alert test/acknowledge", async () => {
    const owner = await signUp("owner@ws.hooktrace.test");
    const viewer = await signUp("viewer@ws.hooktrace.test");
    const outsider = await signUp("outsider@ws.hooktrace.test");

    // 1. Create workspace
    const wsRes = await createWorkspaceRoute(
      authed("http://localhost/api/workspaces", owner, {
        method: "POST",
        body: JSON.stringify({ name: "TestWS Payments" }),
      }),
    );
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as { workspace: { id: string; role: string } };
    expect(workspace.role).toBe("owner");

    // 2. Invite viewer by email and decline + re-invite via link
    const inv1Res = await createInviteRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/invites`, owner, {
        method: "POST",
        body: JSON.stringify({ email: "viewer@ws.hooktrace.test", role: "viewer" }),
      }),
      { params: Promise.resolve({ id: workspace.id }) },
    );
    expect(inv1Res.status).toBe(201);
    const inv1 = (await inv1Res.json()) as { invite: { id: string }; token: string };

    // Viewer sees pending invite in GET /api/workspaces and declines it
    const viewerWsBefore = await listWorkspacesRoute(authed("http://localhost/api/workspaces", viewer));
    const viewerWsData = (await viewerWsBefore.json()) as { pendingInvites: { id: string }[] };
    expect(viewerWsData.pendingInvites.map((i) => i.id)).toContain(inv1.invite.id);

    const declined = await declinePendingInviteRoute(
      authed(`http://localhost/api/invites/pending/${inv1.invite.id}/decline`, viewer, { method: "POST" }),
      { params: Promise.resolve({ inviteId: inv1.invite.id }) },
    );
    expect(declined.status).toBe(200);

    // Create a second email invite and a link invite (then revoke the link invite)
    const inv2Res = await createInviteRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/invites`, owner, {
        method: "POST",
        body: JSON.stringify({ email: "viewer@ws.hooktrace.test", role: "viewer" }),
      }),
      { params: Promise.resolve({ id: workspace.id }) },
    );
    const inv2 = (await inv2Res.json()) as { invite: { id: string }; token: string };

    const linkInvRes = await createInviteRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/invites`, owner, {
        method: "POST",
        body: JSON.stringify({ role: "member" }),
      }),
      { params: Promise.resolve({ id: workspace.id }) },
    );
    const linkInv = (await linkInvRes.json()) as { invite: { id: string }; token: string };

    const preview = await previewInviteRoute(
      new Request(`http://localhost/api/invites/${linkInv.token}/accept`),
      { params: Promise.resolve({ token: linkInv.token }) },
    );
    expect(preview.status).toBe(200);

    const revoked = await revokeInviteRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/invites/${linkInv.invite.id}`, owner, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: workspace.id, inviteId: linkInv.invite.id }) },
    );
    expect(revoked.status).toBe(200);

    // Outsider cannot accept revoked invite
    const acceptRevoked = await acceptInviteTokenRoute(
      authed(`http://localhost/api/invites/${linkInv.token}/accept`, outsider, { method: "POST" }),
      { params: Promise.resolve({ token: linkInv.token }) },
    );
    expect(acceptRevoked.status).toBe(409);

    // Outsider cannot accept invite addressed to viewer@ws.hooktrace.test
    const wrongEmail = await acceptInviteTokenRoute(
      authed(`http://localhost/api/invites/${inv2.token}/accept`, outsider, { method: "POST" }),
      { params: Promise.resolve({ token: inv2.token }) },
    );
    expect(wrongEmail.status).toBe(403);

    // Viewer accepts pending invite by ID
    const accepted = await acceptPendingInviteRoute(
      authed(`http://localhost/api/invites/pending/${inv2.invite.id}/accept`, viewer, { method: "POST" }),
      { params: Promise.resolve({ inviteId: inv2.invite.id }) },
    );
    expect(accepted.status).toBe(200);

    // 3. Owner creates a personal endpoint and transfers it to the workspace
    const epRes = await createEndpointRoute(
      authed("http://localhost/api/endpoints", owner, {
        method: "POST",
        body: JSON.stringify({ name: "Transferable Stripe" }),
      }),
    );
    expect(epRes.status).toBe(201);
    const ep = (await epRes.json()) as { id: string; token: string };

    const transferRes = await transferEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}/transfer`, owner, {
        method: "POST",
        body: JSON.stringify({ targetWorkspaceId: workspace.id, rotateOwnerToken: true }),
      }),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(transferRes.status).toBe(200);
    const transferred = (await transferRes.json()) as {
      endpoint: { workspaceId: string; role: string };
      token: string;
    };
    expect(transferred.endpoint.workspaceId).toBe(workspace.id);
    expect(transferred.token).not.toBe(ep.token);

    // 4. RBAC checks: viewer can read endpoint & list alerts, cannot send sample/edit/delete
    const viewerRead = await getEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}`, viewer),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(viewerRead.status).toBe(200);

    const viewerSample = await sendSampleRoute(
      authed(`http://localhost/api/endpoints/${ep.id}/sample`, viewer, {
        method: "POST",
        body: JSON.stringify({ provider: "stripe" }),
      }),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(viewerSample.status).toBe(403);

    // Outsider gets 404 (not 403)
    const outsiderRead = await getEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}`, outsider),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(outsiderRead.status).toBe(404);

    // Promote viewer -> member: can now run alert test & acknowledge, still cannot delete endpoint or manage settings
    const promoted = await updateMemberRoleRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/members/${viewer.userId}`, owner, {
        method: "PATCH",
        body: JSON.stringify({ role: "member" }),
      }),
      { params: Promise.resolve({ id: workspace.id, userId: viewer.userId }) },
    );
    expect(promoted.status).toBe(200);

    const memberManage = await updateEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}`, viewer, {
        method: "PATCH",
        body: JSON.stringify({ name: "Nope" }),
      }),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(memberManage.status).toBe(403);

    // 5. Configure outbound alert webhook + test alert + signed delivery + bulk acknowledge
    const receivedAlerts: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        receivedAlerts.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    process.env.HOOKTRACE_ALLOW_PRIVATE_TARGETS = "true";

    try {
      const webhookSecret = "alert_sec_12345";
      const patchRes = await updateEndpointRoute(
        authed(`http://localhost/api/endpoints/${ep.id}`, owner, {
          method: "PATCH",
          body: JSON.stringify({
            alertWebhookUrl: `http://127.0.0.1:${port}/alerts`,
            alertWebhookSecret: webhookSecret,
          }),
        }),
        { params: Promise.resolve({ id: ep.id }) },
      );
      expect(patchRes.status).toBe(200);

      const testRes = await testAlertRoute(
        authed(`http://localhost/api/endpoints/${ep.id}/alerts/test`, viewer, {
          method: "POST",
          body: JSON.stringify({ message: "Verify alert pipeline" }),
        }),
        { params: Promise.resolve({ id: ep.id }) },
      );
      expect(testRes.status).toBe(201);
      const testBody = (await testRes.json()) as {
        alert: { id: string; type: string };
        webhookDelivery: { delivered: boolean; status: number };
      };
      expect(testBody.alert.type).toBe("test");
      expect(testBody.webhookDelivery.delivered).toBe(true);
      expect(testBody.webhookDelivery.status).toBe(200);
      expect(receivedAlerts).toHaveLength(1);

      const sigHeader = String(receivedAlerts[0]?.headers["x-hooktrace-signature"] ?? "");
      const [tPart, v1Part] = sigHeader.split(",");
      const ts = tPart?.replace("t=", "") ?? "";
      const expectedSig = createHmac("sha256", webhookSecret)
        .update(`${ts}.${receivedAlerts[0]?.body ?? ""}`)
        .digest("hex");
      expect(v1Part).toBe(`v1=${expectedSig}`);

      // Trigger a second test alert so we test endpoint-level & global acknowledgement
      const testRes2 = await testAlertRoute(
        authed(`http://localhost/api/endpoints/${ep.id}/alerts/test`, owner, {
          method: "POST",
          body: JSON.stringify({}),
        }),
        { params: Promise.resolve({ id: ep.id }) },
      );
      const testBody2 = (await testRes2.json()) as { alert: { id: string } };

      const epAck = await acknowledgeEndpointAlertsRoute(
        authed(`http://localhost/api/endpoints/${ep.id}/alerts/acknowledge`, viewer, {
          method: "POST",
          body: JSON.stringify({ alertIds: [testBody.alert.id] }),
        }),
        { params: Promise.resolve({ id: ep.id }) },
      );
      expect(epAck.status).toBe(200);
      const epAckBody = (await epAck.json()) as { updated: number; unacknowledgedCount: number };
      expect(epAckBody.updated).toBe(1);
      expect(epAckBody.unacknowledgedCount).toBe(1);

      // Global alerts list & global bulk acknowledge
      const globalList = await listGlobalAlerts(authed("http://localhost/api/alerts?unacknowledged=1", owner));
      expect(globalList.status).toBe(200);
      const globalData = (await globalList.json()) as { alerts: { id: string }[]; unacknowledgedCount: number };
      expect(globalData.alerts.map((a) => a.id)).toContain(testBody2.alert.id);

      const globalAck = await acknowledgeGlobalAlertsRoute(
        authed("http://localhost/api/alerts/acknowledge", owner, {
          method: "POST",
          body: JSON.stringify({ all: true }),
        }),
      );
      expect(globalAck.status).toBe(200);
      const globalAckBody = (await globalAck.json()) as { updated: number; unacknowledgedCount: number };
      expect(globalAckBody.updated).toBeGreaterThanOrEqual(1);

      const afterAck = await listEndpointAlertsRoute(
        authed(`http://localhost/api/endpoints/${ep.id}/alerts`, viewer),
        { params: Promise.resolve({ id: ep.id }) },
      );
      const afterAckBody = (await afterAck.json()) as { unacknowledgedCount: number };
      expect(afterAckBody.unacknowledgedCount).toBe(0);
    } finally {
      process.env.HOOKTRACE_ALLOW_PRIVATE_TARGETS = "false";
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }

    // 6. Member cannot delete endpoint or demote last owner; member can leave workspace
    const memberDeleteEp = await deleteEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}`, viewer, { method: "DELETE" }),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(memberDeleteEp.status).toBe(403);

    const demoteLastOwner = await updateMemberRoleRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/members/${owner.userId}`, owner, {
        method: "PATCH",
        body: JSON.stringify({ role: "admin" }),
      }),
      { params: Promise.resolve({ id: workspace.id, userId: owner.userId }) },
    );
    expect(demoteLastOwner.status).toBe(409);

    const leave = await removeMemberRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}/members/${viewer.userId}`, viewer, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: workspace.id, userId: viewer.userId }) },
    );
    expect(leave.status).toBe(200);

    // Transfer endpoint directly to viewer by email
    const toUser = await transferEndpointRoute(
      authed(`http://localhost/api/endpoints/${ep.id}/transfer`, owner, {
        method: "POST",
        body: JSON.stringify({ targetEmail: "viewer@ws.hooktrace.test" }),
      }),
      { params: Promise.resolve({ id: ep.id }) },
    );
    expect(toUser.status).toBe(200);

    const viewerEndpoints = await listEndpointsRoute(authed("http://localhost/api/endpoints", viewer));
    const viewerEpList = (await viewerEndpoints.json()) as { endpoints: { id: string }[] };
    expect(viewerEpList.endpoints.map((e) => e.id)).toContain(ep.id);

    // Verify workspace detail & delete workspace
    const wsDetail = await getWorkspaceRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}`, owner),
      { params: Promise.resolve({ id: workspace.id }) },
    );
    expect(wsDetail.status).toBe(200);

    const wsDeleted = await deleteWorkspaceRoute(
      authed(`http://localhost/api/workspaces/${workspace.id}`, owner, { method: "DELETE" }),
      { params: Promise.resolve({ id: workspace.id }) },
    );
    expect(wsDeleted.status).toBe(200);
  });
});

import type { Endpoint } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "../../src/lib/secrets";
import type { WorkspaceRole } from "../../src/lib/types";

const PLAIN_SECRET = "whsec_super_secret_value_123";
const ENDPOINT_ID = "ep_secret_access_1234567890";

let activeRole: WorkspaceRole = "viewer";

const mockEndpoint = {
  id: ENDPOINT_ID,
  ownerTokenHash: "owner_hash",
  userId: null,
  workspaceId: "ws_secret_test_123",
  name: "Secret Endpoint",
  responseStatus: 200,
  responseBody: '{"received":true}',
  responseContentType: "application/json; charset=utf-8",
  signingProvider: "stripe",
  signingSecretEnc: encryptSecret(PLAIN_SECRET),
  signingHeader: null,
  signingEncoding: "hex",
  timestampHeader: null,
  toleranceSeconds: 300,
  retentionDays: 7,
  burstThreshold: 20,
  alertWebhookUrl: null,
  alertWebhookSecretEnc: null,
  retryMaxAttempts: 1,
  retryBackoffStrategy: "exponential",
  retryInitialDelaySeconds: 30,
  retryMaxDelaySeconds: 3600,
  createdAt: new Date("2026-12-23T10:00:00.000Z"),
  updatedAt: new Date("2026-12-23T10:00:00.000Z"),
  workspace: { name: "Acme" },
};

const mockPrisma = {
  endpoint: {
    findUnique: async () => mockEndpoint,
  },
  workspaceMember: {
    findUnique: async () => ({
      id: "wsm_1",
      workspaceId: "ws_secret_test_123",
      userId: "usr_1",
      role: activeRole,
    }),
  },
};

vi.mock("../../src/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("../../src/lib/auth", () => ({
  assertCsrf: () => undefined,
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
  sessionFromRequest: async () => ({ userId: "usr_1", csrfToken: "csrf" }),
  userFromApiToken: async () => null,
}));

const { GET } = await import("../../src/app/api/endpoints/[id]/route");
const { presentEndpoint } = await import("../../src/lib/endpoints");

describe("endpoint signing secret access control", () => {
  beforeEach(() => {
    activeRole = "viewer";
  });

  it("denies includeSecret=1 for workspace viewers and members", async () => {
    for (const role of ["viewer", "member"] as const) {
      activeRole = role;
      const response = await GET(
        new Request(`http://localhost/api/endpoints/${ENDPOINT_ID}?includeSecret=1`),
        { params: Promise.resolve({ id: ENDPOINT_ID }) },
      );
      expect(response.status).toBe(403);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.signingSecret).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain(PLAIN_SECRET);
    }
  });

  it("allows workspace viewers to read endpoint metadata without the decrypted secret", async () => {
    activeRole = "viewer";
    const response = await GET(new Request(`http://localhost/api/endpoints/${ENDPOINT_ID}`), {
      params: Promise.resolve({ id: ENDPOINT_ID }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.hasSigningSecret).toBe(true);
    expect(body.signingSecret).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(PLAIN_SECRET);
  });

  it("allows workspace admins and owners to request includeSecret=1", async () => {
    for (const role of ["admin", "owner"] as const) {
      activeRole = role;
      const response = await GET(
        new Request(`http://localhost/api/endpoints/${ENDPOINT_ID}?includeSecret=1`),
        { params: Promise.resolve({ id: ENDPOINT_ID }) },
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.signingSecret).toBe(PLAIN_SECRET);
    }
  });

  it("enforces role checks in presentEndpoint even when includeSecret is requested directly", () => {
    const endpoint = mockEndpoint as unknown as Endpoint;
    expect(presentEndpoint(endpoint, { includeSecret: true, role: "viewer" }).signingSecret).toBeUndefined();
    expect(presentEndpoint(endpoint, { includeSecret: true, role: "member" }).signingSecret).toBeUndefined();
    expect(presentEndpoint(endpoint, { includeSecret: true, role: "admin" }).signingSecret).toBe(PLAIN_SECRET);
    expect(presentEndpoint(endpoint, { includeSecret: true, role: "owner" }).signingSecret).toBe(PLAIN_SECRET);
  });
});

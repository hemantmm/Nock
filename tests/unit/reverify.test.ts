import { createHmac } from "node:crypto";
import type { Endpoint, Event } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "../../src/lib/secrets";
import type { HeaderPair, VerificationResult } from "../../src/lib/types";

let events: Event[] = [];
let updates: Array<{ id: string; verificationStatus: string | null; verification: VerificationResult | null }> = [];
let published = 0;

const mockPrisma = {
  event: {
    findMany: async () => events,
    update: async (args: {
      where: { id: string };
      data: { verificationStatus: string | null; verification: unknown };
    }) => {
      updates.push({
        id: args.where.id,
        verificationStatus: args.data.verificationStatus,
        verification: (args.data.verification ?? null) as VerificationResult | null,
      });
      return args.data;
    },
  },
};

vi.mock("../../src/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("../../src/lib/bus", () => ({
  publish: () => {
    published += 1;
  },
}));

const { reverifyRecentEvents } = await import("../../src/lib/capture");

function makeEvent(id: string, createdAt: Date, body: string, headers: HeaderPair[]): Event {
  return {
    id,
    endpointId: "ep_reverify",
    method: "POST",
    path: "/webhooks",
    query: [],
    headers,
    headersText: "",
    body: new Uint8Array(Buffer.from(body, "utf8")),
    bodyText: body,
    bodyPreview: body.slice(0, 180),
    bodySize: Buffer.byteLength(body),
    bodyTruncated: false,
    contentType: "application/json",
    sourceIp: "127.0.0.1",
    responseStatus: 200,
    verificationStatus: null,
    verification: null,
    createdAt,
  };
}

describe("historical event re-verification", () => {
  beforeEach(() => {
    events = [];
    updates = [];
    published = 0;
  });

  it("evaluates timestamp tolerance against each event's original capture time", async () => {
    const secret = "whsec_historical_test";
    const body = JSON.stringify({ id: "evt_stripe_old" });
    const capturedAt = new Date("2025-01-01T12:00:00.000Z");
    const capturedSec = Math.floor(capturedAt.getTime() / 1000);

    const validDigest = createHmac("sha256", secret).update(`${capturedSec}.${body}`).digest("hex");
    const staleSec = capturedSec - 900;
    const staleDigest = createHmac("sha256", secret).update(`${staleSec}.${body}`).digest("hex");

    events = [
      makeEvent("evt_valid_old", capturedAt, body, [
        { name: "stripe-signature", value: `t=${capturedSec},v1=${validDigest}` },
      ]),
      makeEvent("evt_stale_at_capture", capturedAt, body, [
        { name: "stripe-signature", value: `t=${staleSec},v1=${staleDigest}` },
      ]),
    ];

    const endpoint = {
      id: "ep_reverify",
      signingProvider: "stripe",
      signingSecretEnc: encryptSecret(secret),
      signingHeader: null,
      signingEncoding: "hex",
      timestampHeader: null,
      toleranceSeconds: 300,
    } as Endpoint;

    await reverifyRecentEvents(endpoint);

    expect(updates).toHaveLength(2);
    expect(updates[0]?.id).toBe("evt_valid_old");
    expect(updates[0]?.verificationStatus).toBe("valid");
    expect(updates[1]?.id).toBe("evt_stale_at_capture");
    expect(updates[1]?.verificationStatus).toBe("invalid");
    expect(updates[1]?.verification?.reason).toBe("timestamp_out_of_tolerance");
    expect(published).toBe(1);
  });

  it("preserves validity for historical Slack, Svix, and timestamped HMAC events", async () => {
    const body = JSON.stringify({ ok: true });
    const capturedAt = new Date("2025-02-01T08:00:00.000Z");
    const ts = Math.floor(capturedAt.getTime() / 1000);

    // Slack
    const slackSecret = "slack_secret_test";
    const slackDigest = createHmac("sha256", slackSecret).update(`v0:${ts}:${body}`).digest("hex");
    events = [
      makeEvent("evt_slack", capturedAt, body, [
        { name: "x-slack-request-timestamp", value: String(ts) },
        { name: "x-slack-signature", value: `v0=${slackDigest}` },
      ]),
    ];
    await reverifyRecentEvents({
      id: "ep_reverify",
      signingProvider: "slack",
      signingSecretEnc: encryptSecret(slackSecret),
      signingHeader: null,
      signingEncoding: "hex",
      timestampHeader: null,
      toleranceSeconds: 300,
    } as Endpoint);
    expect(updates.at(-1)?.verificationStatus).toBe("valid");

    // Svix
    const rawKey = Buffer.from("0123456789abcdef0123456789abcdef");
    const svixSecret = `whsec_${rawKey.toString("base64")}`;
    const svixId = "msg_historical";
    const svixDigest = createHmac("sha256", rawKey).update(`${svixId}.${ts}.${body}`).digest("base64");
    events = [
      makeEvent("evt_svix", capturedAt, body, [
        { name: "svix-id", value: svixId },
        { name: "svix-timestamp", value: String(ts) },
        { name: "svix-signature", value: `v1,${svixDigest}` },
      ]),
    ];
    await reverifyRecentEvents({
      id: "ep_reverify",
      signingProvider: "svix",
      signingSecretEnc: encryptSecret(svixSecret),
      signingHeader: null,
      signingEncoding: "hex",
      timestampHeader: null,
      toleranceSeconds: 300,
    } as Endpoint);
    expect(updates.at(-1)?.verificationStatus).toBe("valid");

    // Timestamped HMAC
    const hmacSecret = "hmac_secret_test";
    const hmacDigest = createHmac("sha256", hmacSecret).update(`${ts}.${body}`).digest("hex");
    events = [
      makeEvent("evt_hmac", capturedAt, body, [
        { name: "x-timestamp", value: String(ts) },
        { name: "x-signature-256", value: hmacDigest },
      ]),
    ];
    await reverifyRecentEvents({
      id: "ep_reverify",
      signingProvider: "hmac_sha256",
      signingSecretEnc: encryptSecret(hmacSecret),
      signingHeader: "X-Signature-256",
      signingEncoding: "hex",
      timestampHeader: "X-Timestamp",
      toleranceSeconds: 300,
    } as Endpoint);
    expect(updates.at(-1)?.verificationStatus).toBe("valid");
  });
});

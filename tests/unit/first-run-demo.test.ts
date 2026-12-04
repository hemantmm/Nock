import { createHmac } from "node:crypto";
import type { Endpoint } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { PROVIDER_DEMOS, getFailureScenarios, getProviderDemo, isSignedSampleProvider } from "../../src/lib/providers";
import { encryptSecret } from "../../src/lib/secrets";
import { sampleSchema } from "../../src/lib/validation";
import { verifyRequest } from "../../src/lib/verify";
import type { HeaderPair, SignedSampleProvider } from "../../src/lib/types";

const capturedCalls: Array<{
  endpoint: Endpoint;
  headers: HeaderPair[];
  body: Buffer;
}> = [];

vi.mock("../../src/lib/capture", () => ({
  captureRequest: async (input: { endpoint: Endpoint; headers: HeaderPair[]; body: Buffer }) => {
    capturedCalls.push({ endpoint: input.endpoint, headers: input.headers, body: input.body });
    return {
      id: `evt_mock_${capturedCalls.length}`,
      verificationStatus: null,
    };
  },
}));

const { sendSample } = await import("../../src/lib/sample");

function signForProvider(
  provider: SignedSampleProvider,
  secret: string,
  body: string,
  timestamp: number,
): HeaderPair[] {
  if (provider === "stripe") {
    const digest = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
    return [{ name: "stripe-signature", value: `t=${timestamp},v1=${digest}` }];
  }
  if (provider === "github") {
    const digest = createHmac("sha256", secret).update(body).digest("hex");
    return [{ name: "x-hub-signature-256", value: `sha256=${digest}` }];
  }
  if (provider === "razorpay") {
    const digest = createHmac("sha256", secret).update(body).digest("hex");
    return [{ name: "x-razorpay-signature", value: digest }];
  }
  if (provider === "shopify") {
    const digest = createHmac("sha256", secret).update(body).digest("base64");
    return [{ name: "x-shopify-hmac-sha256", value: digest }];
  }
  if (provider === "slack") {
    const digest = createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex");
    return [
      { name: "x-slack-request-timestamp", value: String(timestamp) },
      { name: "x-slack-signature", value: `v0=${digest}` },
    ];
  }
  const key = Buffer.from(secret.slice(6), "base64");
  const id = "msg_hooktrace_sample";
  const digest = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return [
    { name: "svix-id", value: id },
    { name: "svix-timestamp", value: String(timestamp) },
    { name: "svix-signature", value: `v1,${digest}` },
  ];
}

describe("first-run provider demo catalog", () => {
  it("validates sample schema defaults and failure scenarios", () => {
    expect(sampleSchema.parse({ provider: "stripe" })).toEqual({
      provider: "stripe",
      scenario: "valid",
    });
    expect(sampleSchema.parse({ provider: "github", scenario: "body_modified" })).toEqual({
      provider: "github",
      scenario: "body_modified",
    });
    expect(isSignedSampleProvider("stripe")).toBe(true);
    expect(isSignedSampleProvider("plain")).toBe(false);
    expect(getProviderDemo("none")).toBeNull();
  });

  it("filters timestamp failure scenarios to timestamped providers", () => {
    expect(getFailureScenarios("stripe").map((s) => s.id)).toContain("timestamp_expired");
    expect(getFailureScenarios("slack").map((s) => s.id)).toContain("timestamp_expired");
    expect(getFailureScenarios("svix").map((s) => s.id)).toContain("timestamp_expired");
    expect(getFailureScenarios("github").map((s) => s.id)).not.toContain("timestamp_expired");
    expect(getFailureScenarios("razorpay").map((s) => s.id)).not.toContain("timestamp_expired");
    expect(getFailureScenarios("shopify").map((s) => s.id)).not.toContain("timestamp_expired");
  });

  it("verifies pass and failure scenarios using each provider's test secret", () => {
    const now = new Date(1_700_000_000_000);
    const nowSec = Math.floor(now.getTime() / 1000);
    const compact = JSON.stringify({ id: "evt_demo", ok: true });
    const pretty = JSON.stringify(JSON.parse(compact), null, 2);

    for (const demo of PROVIDER_DEMOS) {
      const validHeaders = signForProvider(demo.id, demo.testSecret, compact, nowSec);
      const passResult = verifyRequest({
        provider: demo.id,
        secret: demo.testSecret,
        body: Buffer.from(compact, "utf8"),
        headers: validHeaders,
        toleranceSeconds: 300,
        now,
      });
      expect(passResult.status).toBe("valid");

      const modifiedResult = verifyRequest({
        provider: demo.id,
        secret: demo.testSecret,
        body: Buffer.from(pretty, "utf8"),
        headers: validHeaders,
        toleranceSeconds: 300,
        now,
      });
      expect(modifiedResult.status).toBe("invalid");
      expect(modifiedResult.reason).toBe("encoding_mismatch");

      if (demo.supportsTimestamp) {
        const staleHeaders = signForProvider(demo.id, demo.testSecret, compact, nowSec - 900);
        const staleResult = verifyRequest({
          provider: demo.id,
          secret: demo.testSecret,
          body: Buffer.from(compact, "utf8"),
          headers: staleHeaders,
          toleranceSeconds: 300,
          now,
        });
        expect(staleResult.status).toBe("invalid");
        expect(staleResult.reason).toBe("timestamp_out_of_tolerance");
      }
    }
  });

  it("generates verifiable valid and failure sample deliveries via sendSample", async () => {
    for (const demo of PROVIDER_DEMOS) {
      const endpoint = {
        id: "ep_demo_test_1234567890",
        signingProvider: demo.id,
        signingSecretEnc: encryptSecret(demo.testSecret),
        toleranceSeconds: 300,
      } as Endpoint;

      capturedCalls.length = 0;
      const validRes = await sendSample(endpoint, demo.id, "valid");
      expect(validRes.signed).toBe(true);
      const validCall = capturedCalls[0]!;
      const validVerdict = verifyRequest({
        provider: demo.id,
        secret: demo.testSecret,
        body: validCall.body,
        headers: validCall.headers,
        toleranceSeconds: 300,
      });
      expect(validVerdict.status).toBe("valid");

      capturedCalls.length = 0;
      const modifiedRes = await sendSample(endpoint, demo.id, "body_modified");
      expect(modifiedRes.signed).toBe(true);
      const modifiedCall = capturedCalls[0]!;
      const modifiedVerdict = verifyRequest({
        provider: demo.id,
        secret: demo.testSecret,
        body: modifiedCall.body,
        headers: modifiedCall.headers,
        toleranceSeconds: 300,
      });
      expect(modifiedVerdict.status).toBe("invalid");
      expect(modifiedVerdict.reason).toBe("encoding_mismatch");

      capturedCalls.length = 0;
      await sendSample(endpoint, demo.id, "wrong_secret");
      const wrongCall = capturedCalls[0]!;
      const wrongVerdict = verifyRequest({
        provider: demo.id,
        secret: demo.testSecret,
        body: wrongCall.body,
        headers: wrongCall.headers,
        toleranceSeconds: 300,
      });
      expect(wrongVerdict.status).toBe("invalid");
      expect(wrongVerdict.reason).toBe("signature_mismatch");

      if (demo.supportsTimestamp) {
        capturedCalls.length = 0;
        await sendSample(endpoint, demo.id, "timestamp_expired");
        const staleCall = capturedCalls[0]!;
        const staleVerdict = verifyRequest({
          provider: demo.id,
          secret: demo.testSecret,
          body: staleCall.body,
          headers: staleCall.headers,
          toleranceSeconds: 300,
        });
        expect(staleVerdict.status).toBe("invalid");
        expect(staleVerdict.reason).toBe("timestamp_out_of_tolerance");
      }
    }
  });
});

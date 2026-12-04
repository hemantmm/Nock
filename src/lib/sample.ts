import { createHmac } from "node:crypto";
import type { Endpoint } from "@prisma/client";
import { captureRequest } from "./capture";
import { signingSecretOf } from "./endpoints";
import type { HeaderPair, SampleProvider, SampleScenario } from "./types";

const STRIPE_BODY = JSON.stringify({
  id: "evt_hooktrace_sample",
  object: "event",
  type: "payment_intent.succeeded",
  data: {
    object: {
      id: "pi_hooktrace_sample",
      object: "payment_intent",
      amount: 2000,
      currency: "usd",
      status: "succeeded",
    },
  },
});

const GITHUB_BODY = JSON.stringify({
  zen: "Design for failure.",
  hook_id: 1,
  repository: { full_name: "hooktrace/sample" },
});

const RAZORPAY_BODY = JSON.stringify({
  entity: "event",
  event: "payment.captured",
  payload: { payment: { entity: { id: "pay_hooktrace_sample", amount: 50000, currency: "INR" } } },
});

function wrongSecretFor(provider: SampleProvider, savedSecret: string): string {
  if (provider === "svix") {
    const candidate = "whsec_d3Jvbmctc2VjcmV0LWZvci1kZW1vLTAx";
    return savedSecret === candidate ? "whsec_YW5vdGhlci13cm9uZy1zZWNyZXQtMDI=" : candidate;
  }
  return savedSecret === "whsec_wrong_demo_secret" ? "whsec_other_wrong_demo_secret" : "whsec_wrong_demo_secret";
}

export async function sendSample(
  endpoint: Endpoint,
  provider: SampleProvider,
  scenario: SampleScenario = "valid",
) {
  const savedSecret = signingSecretOf(endpoint).secret;
  const secret = savedSecret
    ? scenario === "wrong_secret"
      ? wrongSecretFor(provider, savedSecret)
      : savedSecret
    : null;
  const nowSec = Math.floor(Date.now() / 1000);
  const timestampSec =
    scenario === "timestamp_expired" ? nowSec - Math.max(endpoint.toleranceSeconds + 600, 900) : nowSec;

  const headers: HeaderPair[] = [
    { name: "content-type", value: "application/json" },
    { name: "user-agent", value: "HookTrace-Sample" },
  ];
  let body = '{"hello":"hooktrace"}';
  let signed = false;

  if (provider === "stripe") {
    body = STRIPE_BODY;
    if (secret) {
      const digest = createHmac("sha256", secret).update(`${timestampSec}.${body}`).digest("hex");
      headers.push({ name: "stripe-signature", value: `t=${timestampSec},v1=${digest}` });
      signed = true;
    }
  } else if (provider === "github") {
    body = GITHUB_BODY;
    headers.push({ name: "x-github-event", value: "ping" });
    headers.push({ name: "x-github-delivery", value: "hooktrace-sample" });
    if (secret) {
      const digest = createHmac("sha256", secret).update(body).digest("hex");
      headers.push({ name: "x-hub-signature-256", value: `sha256=${digest}` });
      signed = true;
    }
  } else if (provider === "razorpay") {
    body = RAZORPAY_BODY;
    if (secret) {
      const digest = createHmac("sha256", secret).update(body).digest("hex");
      headers.push({ name: "x-razorpay-signature", value: digest });
      signed = true;
    }
  } else if (provider === "shopify") {
    body = JSON.stringify({ id: 820982911946154500, email: "hooktrace@example.com", topic: "orders/create" });
    headers.push({ name: "x-shopify-topic", value: "orders/create" });
    if (secret) {
      headers.push({ name: "x-shopify-hmac-sha256", value: createHmac("sha256", secret).update(body).digest("base64") });
      signed = true;
    }
  } else if (provider === "slack") {
    body = JSON.stringify({ type: "event_callback", event: { type: "message", text: "Hello from HookTrace" } });
    if (secret) {
      const timestamp = String(timestampSec);
      const digest = createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex");
      headers.push({ name: "x-slack-request-timestamp", value: timestamp });
      headers.push({ name: "x-slack-signature", value: `v0=${digest}` });
      signed = true;
    }
  } else if (provider === "svix") {
    body = JSON.stringify({ type: "webhook.sample", data: { message: "Hello from HookTrace" } });
    const keyText = secret?.startsWith("whsec_") ? secret.slice(6) : "";
    const key = Buffer.from(keyText, "base64");
    if (secret?.startsWith("whsec_") && key.length > 0) {
      const id = "msg_hooktrace_sample";
      const timestamp = String(timestampSec);
      const digest = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
      headers.push({ name: "svix-id", value: id });
      headers.push({ name: "svix-timestamp", value: timestamp });
      headers.push({ name: "svix-signature", value: `v1,${digest}` });
      signed = true;
    }
  }

  const deliveredBody =
    scenario === "body_modified" && provider !== "plain" ? JSON.stringify(JSON.parse(body), null, 2) : body;
  const bytes = Buffer.from(deliveredBody, "utf8");
  const event = await captureRequest({
    endpoint,
    method: "POST",
    path: `/h/${endpoint.id}/sample/${provider}`,
    query: [],
    headers,
    body: bytes,
    truncated: false,
    contentType: "application/json",
    sourceIp: "sample",
  });
  return {
    eventId: event.id,
    signed,
    scenario,
    verificationStatus: event.verificationStatus,
  };
}

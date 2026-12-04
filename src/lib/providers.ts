import type { ProviderId, SampleScenario, SignedSampleProvider, SigningEncoding } from "./types";

export type ProviderDemoMeta = {
  id: SignedSampleProvider;
  label: string;
  headerName: string;
  schemeSummary: string;
  testSecret: string;
  testSecretNote: string;
  supportsTimestamp: boolean;
};

export type FailureScenarioMeta = {
  id: Exclude<SampleScenario, "valid">;
  label: string;
  shortLabel: string;
  description: string;
  requiresTimestamp?: boolean;
};

export const PROVIDER_DEMOS: readonly ProviderDemoMeta[] = [
  {
    id: "stripe",
    label: "Stripe",
    headerName: "Stripe-Signature",
    schemeSummary: "HMAC-SHA256 of <timestamp>.<raw body> in t=<unix>,v1=<hex> with a 300s timestamp window.",
    testSecret: "whsec_hooktrace_demo_secret",
    testSecretNote:
      "Stripe endpoint secrets start with whsec_. HookTrace saves this demo secret encrypted in Settings so sample deliveries can be signed and checked; replace it with your Stripe Dashboard secret for live traffic.",
    supportsTimestamp: true,
  },
  {
    id: "github",
    label: "GitHub",
    headerName: "X-Hub-Signature-256",
    schemeSummary: "HMAC-SHA256 of <raw body> formatted as sha256=<hex>.",
    testSecret: "gh_hooktrace_demo_secret",
    testSecretNote:
      "GitHub uses any shared string secret configured on your repository or app webhook. HookTrace stores this demo secret encrypted in Settings; swap it for your real webhook secret when connecting GitHub.",
    supportsTimestamp: false,
  },
  {
    id: "razorpay",
    label: "Razorpay",
    headerName: "X-Razorpay-Signature",
    schemeSummary: "Bare lowercase hex HMAC-SHA256 of <raw body> (no prefix or timestamp).",
    testSecret: "rzp_hooktrace_demo_secret",
    testSecretNote:
      "Razorpay verifies deliveries with the exact webhook secret configured in your Razorpay Dashboard. HookTrace stores this demo secret encrypted in Settings until you replace it.",
    supportsTimestamp: false,
  },
  {
    id: "shopify",
    label: "Shopify",
    headerName: "X-Shopify-Hmac-SHA256",
    schemeSummary: "Base64-encoded HMAC-SHA256 digest of <raw body>.",
    testSecret: "shpss_hooktrace_demo_secret",
    testSecretNote:
      "Shopify signs webhooks using your app client secret or webhook signing secret. HookTrace saves this demo secret encrypted in Settings; replace it with your Shopify secret before receiving real store events.",
    supportsTimestamp: false,
  },
  {
    id: "slack",
    label: "Slack",
    headerName: "X-Slack-Signature",
    schemeSummary: "HMAC-SHA256 of v0:<timestamp>:<raw body> with X-Slack-Request-Timestamp.",
    testSecret: "slack_hooktrace_demo_secret",
    testSecretNote:
      "Slack signs every Events API request with your app Signing Secret. HookTrace stores this demo secret encrypted in Settings; replace it with your Slack app Signing Secret for live events.",
    supportsTimestamp: true,
  },
  {
    id: "svix",
    label: "Svix",
    headerName: "svix-signature",
    schemeSummary: "Base64 HMAC-SHA256 of <svix-id>.<svix-timestamp>.<raw body> using a whsec_ key.",
    testSecret: "whsec_aG9va3RyYWNlLWRlbW8tc2VjcmV0LTAx",
    testSecretNote:
      "Svix / Standard Webhooks secrets begin with whsec_ followed by base64-encoded key bytes. HookTrace saves this valid demo key encrypted in Settings; swap it for your real Svix secret before going live.",
    supportsTimestamp: true,
  },
] as const;

export const FAILURE_SCENARIOS: readonly FailureScenarioMeta[] = [
  {
    id: "body_modified",
    label: "Modified body (re-serialized JSON)",
    shortLabel: "Modified body",
    description:
      "Signs compact JSON, then delivers pretty-printed JSON—simulating middleware that parses and re-serializes the body.",
  },
  {
    id: "timestamp_expired",
    label: "Expired timestamp (replay window)",
    shortLabel: "Expired timestamp",
    description:
      "Uses a valid HMAC signature, but sets the request timestamp 15 minutes in the past (outside the 300s tolerance).",
    requiresTimestamp: true,
  },
  {
    id: "wrong_secret",
    label: "Wrong signing secret",
    shortLabel: "Wrong secret",
    description:
      "Signs the payload with a mismatched secret so cryptographic verification fails.",
  },
] as const;

export function getProviderDemo(provider: string | null | undefined): ProviderDemoMeta | null {
  return PROVIDER_DEMOS.find((item) => item.id === provider) ?? null;
}

export function getFailureScenarios(provider: SignedSampleProvider): FailureScenarioMeta[] {
  const meta = getProviderDemo(provider);
  return FAILURE_SCENARIOS.filter((scenario) => !scenario.requiresTimestamp || meta?.supportsTimestamp);
}

export function isProvider(value: string | null | undefined): value is ProviderId {
  return value === "stripe" || value === "github" || value === "razorpay" || value === "shopify" ||
    value === "slack" || value === "svix" || value === "hmac_sha256";
}

export function isSignedSampleProvider(value: string | null | undefined): value is SignedSampleProvider {
  return PROVIDER_DEMOS.some((item) => item.id === value);
}

export function isSigningEncoding(value: string | null | undefined): value is SigningEncoding {
  return value === "hex" || value === "prefixed_hex" || value === "base64";
}

import { z } from "zod";
import { HttpError } from "./http";

const providerSchema = z.enum(["stripe", "github", "razorpay", "shopify", "slack", "svix", "hmac_sha256"]);
const encodingSchema = z.enum(["hex", "prefixed_hex", "base64"]);
export const backoffStrategySchema = z.enum(["exponential", "fixed"]);

export const retryPolicySchema = z.object({
  maxAttempts: z.number().int().min(1).max(10),
  backoffStrategy: backoffStrategySchema.default("exponential"),
  initialDelaySeconds: z.number().int().min(5).max(3_600).default(30),
  maxDelaySeconds: z.number().int().min(5).max(86_400).default(3_600),
});

const contentType = z
  .string()
  .max(160)
  .regex(/^[\w!#$&^_.+-]+\/[\w!#$&^_.+-]+(?:\s*;\s*[\w!#$&^_.+-]+=(?:[\w!#$&^_.+-]+|"[^"\\]{0,80}"))*$/);

export const workspaceRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);
export const inviteRoleSchema = z.enum(["admin", "member", "viewer"]);
export const alertTypeSchema = z.enum(["signature_failure", "traffic_burst", "replay_failure", "test"]);

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, "Workspace name is required.").max(80),
});

export const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(1, "Workspace name is required.").max(80),
});

export const createInviteSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(200).optional(),
  role: inviteRoleSchema.default("member"),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export const updateMemberRoleSchema = z.object({
  role: workspaceRoleSchema,
});

export const transferEndpointSchema = z.object({
  targetWorkspaceId: z.string().min(1).max(100).nullable().optional(),
  targetEmail: z.string().trim().email("Enter a valid email address.").max(200).optional(),
  rotateOwnerToken: z.boolean().optional(),
});

export const testAlertSchema = z.object({
  webhookUrl: z.string().trim().url("Enter a valid http or https URL.").max(2000).optional(),
  webhookSecret: z.string().max(512).optional(),
  message: z.string().trim().max(300).optional(),
});

export const acknowledgeEndpointAlertsSchema = z.object({
  alertIds: z.array(z.string().min(1).max(100)).max(200).optional(),
  all: z.boolean().optional(),
  type: alertTypeSchema.optional(),
});

export const acknowledgeGlobalAlertsSchema = z.object({
  endpointId: z.string().min(1).max(100).optional(),
  alertIds: z.array(z.string().min(1).max(100)).max(200).optional(),
  all: z.boolean().optional(),
  type: alertTypeSchema.optional(),
});

export const createEndpointSchema = z.object({
  name: z.string().max(80).optional(),
  workspaceId: z.string().min(1).max(100).optional(),
});

export const updateEndpointSchema = z.object({
  name: z.string().max(80).optional(),
  responseStatus: z.number().int().min(100).max(599).optional(),
  responseBody: z.string().max(16_000).optional(),
  responseContentType: contentType.optional(),
  signingProvider: providerSchema.nullable().optional(),
  signingSecret: z.string().max(512).nullable().optional(),
  signingHeader: z
    .string()
    .max(80)
    .regex(/^[A-Za-z0-9-]*$/)
    .nullable()
    .optional(),
  signingEncoding: encodingSchema.optional(),
  timestampHeader: z
    .string()
    .max(80)
    .regex(/^[A-Za-z0-9-]*$/)
    .nullable()
    .optional(),
  toleranceSeconds: z.number().int().min(0).max(86_400).optional(),
  retentionDays: z.number().int().min(1).max(30).optional(),
  burstThreshold: z.number().int().min(0).max(100_000).optional(),
  alertWebhookUrl: z.string().trim().max(2000).nullable().optional(),
  alertWebhookSecret: z.string().max(512).nullable().optional(),
  retryMaxAttempts: z.number().int().min(1).max(10).optional(),
  retryBackoffStrategy: backoffStrategySchema.optional(),
  retryInitialDelaySeconds: z.number().int().min(5).max(3_600).optional(),
  retryMaxDelaySeconds: z.number().int().min(5).max(86_400).optional(),
});

const timeString = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Invalid time.")
  .optional();

export const listEventsSchema = z.object({
  method: z.string().max(16).optional(),
  status: z
    .string()
    .regex(/^\d{3}$/)
    .optional()
    .transform((value) => (value ? Number(value) : undefined)),
  verification: z.enum(["valid", "invalid", "none"]).optional(),
  q: z.string().max(200, "Search must be 200 characters or fewer.").optional(),
  from: timeString,
  to: timeString,
  cursor: z.string().max(200).optional(),
});

export const replaySchema = z.object({
  targetUrl: z.string().min(1).max(2000),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]).optional(),
  headers: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        value: z.string().max(8_000),
      }),
    )
    .max(80)
    .optional(),
  body: z.string().max(1_200_000).optional(),
  includeSensitive: z.boolean().optional(),
  retry: retryPolicySchema.optional(),
});

export const sampleScenarioSchema = z.enum(["valid", "body_modified", "wrong_secret", "timestamp_expired"]);

export const sampleSchema = z.object({
  provider: z.enum(["plain", "stripe", "github", "razorpay", "shopify", "slack", "svix"]),
  scenario: sampleScenarioSchema.default("valid"),
});

export const forwardReportSchema = z.object({
  targetUrl: z.string().min(1).max(2000),
  method: z.string().min(1).max(12),
  responseStatus: z.number().int().min(100).max(599).nullable(),
  latencyMs: z.number().int().min(0).max(120_000),
  error: z.string().max(500).nullable(),
  responseBody: z.string().max(65_536).nullable(),
  responseTruncated: z.boolean().optional(),
  responseHeaders: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        value: z.string().max(4_000),
      }),
    )
    .max(40)
    .optional(),
});

export function parseSchema<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).slice(0, 3).join(" ");
    throw new HttpError(400, message || "Invalid request.");
  }
  return parsed.data;
}

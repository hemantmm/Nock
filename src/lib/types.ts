export type ProviderId = "stripe" | "github" | "razorpay" | "shopify" | "slack" | "svix" | "hmac_sha256";

export type SampleProvider = "plain" | "stripe" | "github" | "razorpay" | "shopify" | "slack" | "svix";

export type SignedSampleProvider = Exclude<SampleProvider, "plain">;

export type SampleScenario = "valid" | "body_modified" | "wrong_secret" | "timestamp_expired";

export type SigningEncoding = "hex" | "prefixed_hex" | "base64";

export type VerificationReason =
  | "ok"
  | "missing_header"
  | "malformed_header"
  | "timestamp_out_of_tolerance"
  | "signature_mismatch"
  | "wrong_secret"
  | "body_modified"
  | "encoding_mismatch"
  | "legacy_scheme_only"
  | "secret_whitespace"
  | "secret_unavailable";

export type CheckState = "pass" | "fail" | "skip";

export type VerificationCheck = {
  id: string;
  label: string;
  state: CheckState;
  detail: string;
};

export type VerificationResult = {
  status: "valid" | "invalid";
  provider: ProviderId;
  reason: VerificationReason;
  summary: string;
  detail: string;
  checks: VerificationCheck[];
};

export type HeaderPair = {
  name: string;
  value: string;
};

export type EventSummary = {
  id: string;
  method: string;
  path: string;
  query: HeaderPair[];
  contentType: string | null;
  bodyPreview: string;
  bodySize: number;
  bodyTruncated: boolean;
  sourceIp: string | null;
  responseStatus: number;
  verification: VerificationResult | null;
  createdAt: string;
};

export type BackoffStrategy = "exponential" | "fixed";

export type ReplayScheduleStatus = "pending" | "running" | "succeeded" | "exhausted" | "stopped";

export type ReplayScheduleView = {
  id: string;
  endpointId: string;
  eventId: string;
  targetUrl: string;
  method: string;
  backoffStrategy: BackoffStrategy;
  initialDelaySeconds: number;
  maxDelaySeconds: number;
  maxAttempts: number;
  attemptCount: number;
  status: ReplayScheduleStatus;
  lastReplayId: string | null;
  lastError: string | null;
  lastStatus: number | null;
  nextRunAt: string | null;
  stoppedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReplayView = {
  id: string;
  targetUrl: string;
  method: string;
  requestHeaders: HeaderPair[];
  responseStatus: number | null;
  responseHeaders: HeaderPair[];
  responseBodyText: string | null;
  responseTruncated: boolean;
  latencyMs: number | null;
  error: string | null;
  source: "replay" | "forward" | "scheduled_retry";
  scheduleId: string | null;
  attemptNumber: number;
  createdAt: string;
};

export type EventDetail = EventSummary & {
  headers: HeaderPair[];
  bodyText: string | null;
  bodyBase64: string;
  replays: ReplayView[];
  schedules: ReplayScheduleView[];
};

export type EndpointStats = {
  eventCount: number;
  lastEventAt: string | null;
  unacknowledgedAlertCount: number;
  activeRetryCount: number;
  failedVerificationCount: number;
};

export type EndpointView = {
  id: string;
  name: string;
  hookPath: string;
  workspaceId: string | null;
  workspaceName: string | null;
  role: WorkspaceRole;
  responseStatus: number;
  responseBody: string;
  responseContentType: string;
  signingProvider: ProviderId | null;
  hasSigningSecret: boolean;
  signingSecretPreview: string | null;
  signingHeader: string | null;
  signingEncoding: SigningEncoding;
  timestampHeader: string | null;
  toleranceSeconds: number;
  retentionDays: number;
  burstThreshold: number;
  alertWebhookUrl: string | null;
  hasAlertWebhookSecret: boolean;
  alertWebhookSecretPreview: string | null;
  retryMaxAttempts: number;
  retryBackoffStrategy: BackoffStrategy;
  retryInitialDelaySeconds: number;
  retryMaxDelaySeconds: number;
  createdAt: string;
  stats?: EndpointStats;
};

export type AlertType = "signature_failure" | "traffic_burst" | "replay_failure" | "test";

export type AlertView = {
  id: string;
  endpointId: string;
  endpointName?: string;
  eventId: string | null;
  type: AlertType;
  title: string;
  message: string;
  readAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedById: string | null;
  acknowledgedByEmail?: string | null;
  createdAt: string;
};

export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";

export type WorkspaceSummaryView = {
  id: string;
  name: string;
  role: WorkspaceRole;
  memberCount: number;
  endpointCount: number;
  createdAt: string;
};

export type WorkspaceMemberView = {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  role: WorkspaceRole;
  createdAt: string;
};

export type WorkspaceInviteView = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  email: string | null;
  role: Exclude<WorkspaceRole, "owner">;
  status: "pending" | "accepted" | "declined" | "revoked" | "expired";
  invitedByEmail: string | null;
  expiresAt: string;
  createdAt: string;
};

export type AnalyticsWindow = "24h" | "7d" | "30d";

export type AnalyticsBucket = {
  start: string;
  label: string;
  total: number;
  valid: number;
  invalid: number;
  replaysSucceeded: number;
  replaysFailed: number;
};

export type EndpointAnalytics = {
  window: AnalyticsWindow;
  since: string;
  events: {
    total: number;
    valid: number;
    invalid: number;
    unchecked: number;
    verificationPassRate: number | null;
    avgBodySize: number;
    truncatedCount: number;
    methods: Array<{ method: string; count: number }>;
    responseStatuses: Array<{ status: number; count: number }>;
  };
  replays: {
    total: number;
    succeeded: number;
    failed: number;
    successRate: number | null;
    avgLatencyMs: number | null;
    bySource: {
      replay: number;
      forward: number;
      scheduled_retry: number;
    };
  };
  schedules: {
    active: number;
    succeeded: number;
    exhausted: number;
    stopped: number;
  };
  alerts: {
    total: number;
    unacknowledged: number;
    byType: Record<AlertType, number>;
  };
  buckets: AnalyticsBucket[];
};

export type EndpointCreated = EndpointView & {
  token: string;
};

import Link from "next/link";
import { Mark } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";

const STRIPE_SNIPPET = `SECRET='whsec_test_secret'
BODY='{"id":"evt_test","object":"event"}'
T=$(date +%s)
SIG=$(printf '%s' "\${T}.\${BODY}" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')
curl -X POST http://127.0.0.1:4317/h/<endpointId> \\
  -H 'content-type: application/json' \\
  -H "stripe-signature: t=\${T},v1=\${SIG}" \\
  -d "$BODY"`;

const CLI_SNIPPET = `hooktrace login
hooktrace endpoints list
hooktrace endpoints create "Stripe staging"
hooktrace tail ep_<endpointId>
hooktrace listen ep_<endpointId> --forward http://localhost:3000/webhooks
hooktrace replay evt_<eventId> --forward http://localhost:3000/webhooks
hooktrace logout`;

export function DocsPage() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto mb-9 flex max-w-5xl flex-wrap items-center justify-between gap-4 border-b px-5 py-5">
        <Link href="/" className="flex items-center gap-2.5">
          <Mark className="size-8" />
          <span className="font-display text-xl tracking-tight">HookTrace</span>
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/" className="hidden text-muted-foreground hover:text-foreground sm:inline">
            Home
          </Link>
          <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
            Endpoints
          </Link>
          <Link href="/signin" className="text-muted-foreground hover:text-foreground">
            Sign in
          </Link>
        </nav>
      </header>

      <main className="mx-auto grid max-w-5xl grid-cols-1 gap-10 px-5 pb-20 [overflow-wrap:anywhere]">
        <section>
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-primary">Documentation</p>
          <h1 className="mt-2 font-display text-4xl sm:text-5xl">API, CLI, and signature verification</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            HookTrace captures the exact wire bytes sent to <code className="font-mono">/h/:endpointId</code>, verifies
            provider signatures with failure diagnostics, and lets you replay or stream deliveries to localhost.
          </p>
          <div className="mt-4 flex flex-wrap gap-3 text-sm">
            <a href="#signatures" className="rounded-lg border bg-card px-3 py-1.5 hover:bg-muted">
              Signature schemes
            </a>
            <a href="#cli" className="rounded-lg border bg-card px-3 py-1.5 hover:bg-muted">
              CLI reference
            </a>
            <a href="#api" className="rounded-lg border bg-card px-3 py-1.5 hover:bg-muted">
              HTTP API
            </a>
            <a href="#cron" className="rounded-lg border bg-card px-3 py-1.5 hover:bg-muted">
              Serverless & cron
            </a>
          </div>
        </section>

        <section id="signatures" className="space-y-4">
          <h2 className="font-display text-2xl">Signature schemes</h2>
          <p className="text-sm text-muted-foreground">
            When verification fails, HookTrace checks for missing headers, stale timestamps, whitespace around secrets,
            trailing newlines, CRLF vs LF, UTF-8 BOMs, and re-serialized JSON.
          </p>
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <table className="w-full min-w-[580px] text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Header(s)</th>
                  <th className="px-4 py-3">Signed message</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {providers.map((item) => (
                  <tr key={item.name}>
                    <td className="px-4 py-3 font-medium">{item.name}</td>
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{item.header}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{item.signed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Send a signed Stripe webhook with cURL</p>
              <CopyButton value={STRIPE_SNIPPET} label="Copy snippet" />
            </div>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-background p-3 font-mono text-xs leading-relaxed">
              {STRIPE_SNIPPET}
            </pre>
          </div>
        </section>

        <section id="cli" className="space-y-4">
          <h2 className="font-display text-2xl">CLI reference</h2>
          <p className="text-sm text-muted-foreground">
            Authenticate with <code className="font-mono">hooktrace login</code> (interactive prompts or{" "}
            <code className="font-mono">--email</code> / <code className="font-mono">--password</code>), or pass an
            endpoint owner token via <code className="font-mono">--token</code> or{" "}
            <code className="font-mono">HOOKTRACE_TOKEN</code>.
          </p>
          <div className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Common CLI workflow</p>
              <CopyButton value={CLI_SNIPPET} label="Copy commands" />
            </div>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-background p-3 font-mono text-xs leading-relaxed">
              {CLI_SNIPPET}
            </pre>
          </div>
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <table className="w-full min-w-[580px] text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Command</th>
                  <th className="px-4 py-3">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {cliCommands.map((row) => (
                  <tr key={row.cmd}>
                    <td className="px-4 py-3 font-mono text-xs">{row.cmd}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{row.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="api" className="space-y-4">
          <h2 className="font-display text-2xl">HTTP API</h2>
          <p className="text-sm text-muted-foreground">
            Use <code className="font-mono">Authorization: Bearer ht_...</code> (account API token) or an endpoint owner
            token. Cookie-authenticated mutations require <code className="font-mono">x-csrf-token</code>.
          </p>
          <div className="overflow-x-auto rounded-2xl border bg-card">
            <table className="w-full min-w-[580px] text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Endpoint</th>
                  <th className="px-4 py-3">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {apiRoutes.map((row) => (
                  <tr key={row.route}>
                    <td className="px-4 py-3 font-mono text-xs">{row.route}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{row.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="cron" className="space-y-3 rounded-2xl border bg-card p-5">
          <h2 className="font-display text-2xl">Serverless & cron jobs</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            In a long-running Node process, <code className="font-mono">instrumentation.ts</code> runs hourly event
            retention cleanup and 15-second scheduled retry checks in-process. On serverless hosts (such as Vercel),{" "}
            <code className="font-mono">vercel.json</code> schedules daily{" "}
            <code className="font-mono">/api/cron/cleanup</code> (<code className="font-mono">0 4 * * *</code>) and{" "}
            <code className="font-mono">/api/cron/retries</code> (<code className="font-mono">0 5 * * *</code>) jobs
            for Vercel Hobby compatibility using <code className="font-mono">CRON_SECRET</code> bearer authorization.
            For minute-level scheduled retries on Vercel, upgrade to Vercel Pro (change the schedule to{" "}
            <code className="font-mono">* * * * *</code>) or point an external scheduler at{" "}
            <code className="font-mono">GET /api/cron/retries</code>.
          </p>
        </section>
      </main>
    </div>
  );
}

const providers = [
  { name: "Stripe", header: "Stripe-Signature", signed: 'HMAC-SHA256(secret, "<t>.<raw body>") with tolerance window' },
  { name: "GitHub", header: "X-Hub-Signature-256", signed: "HMAC-SHA256(secret, raw body) formatted as sha256=<hex>" },
  { name: "Razorpay", header: "X-Razorpay-Signature", signed: "HMAC-SHA256(secret, raw body) as lowercase hex" },
  { name: "Shopify", header: "X-Shopify-Hmac-SHA256", signed: "HMAC-SHA256(secret, raw body) as base64" },
  { name: "Slack", header: "X-Slack-Signature, X-Slack-Request-Timestamp", signed: 'HMAC-SHA256(secret, "v0:<timestamp>:<raw body>")' },
  { name: "Svix / Standard Webhooks", header: "svix-id, svix-timestamp, svix-signature", signed: 'HMAC-SHA256(base64(whsec_), "<id>.<timestamp>.<raw body>")' },
  { name: "Generic HMAC-SHA256", header: "Configurable header & encoding", signed: "Raw body or <timestamp>.<raw body> in hex, sha256=hex, or base64" },
];

const cliCommands = [
  { cmd: "hooktrace login [--email] [--password] [--token]", desc: "Authenticate and store an API token in ~/.config/hooktrace/credentials.json (prompts interactively if omitted)." },
  { cmd: "hooktrace logout [--server]", desc: "Remove stored credentials for the target HookTrace server." },
  { cmd: "hooktrace endpoints list [--workspace <id>] [--json]", desc: "List endpoints owned by your account or team workspaces." },
  { cmd: "hooktrace endpoints create [name] [--workspace <id>] [--json]", desc: "Create a new endpoint and print its ingest URL and owner token." },
  { cmd: "hooktrace tail <endpoint-id-or-url> [--from <evt>] [--json]", desc: "Stream incoming webhook captures in real time without forwarding." },
  { cmd: "hooktrace listen <endpoint-id-or-url> --forward <url>", desc: "Stream incoming captures over SSE and forward exact bytes to localhost." },
  { cmd: "hooktrace replay <event-id> --forward <url>", desc: "Replay a single captured event to a local URL and record the result." },
];

const apiRoutes = [
  { route: "ANY /h/:endpointId/*", desc: "Public webhook capture route (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS)." },
  { route: "GET, POST /api/endpoints", desc: "List owned/workspace endpoints with summary stats, or create a new endpoint." },
  { route: "GET /api/endpoints/:id/events", desc: "Filter and paginate captured events by method, status, verification, search query, and time range." },
  { route: "GET /api/endpoints/:id/analytics?window=24h|7d|30d", desc: "Traffic buckets, verification pass rates, replay success rate, and average latency." },
  { route: "POST /api/endpoints/:id/events/:eventId/replay", desc: "SSRF-guarded server replay with optional edited payload and retry policy." },
  { route: "POST /api/endpoints/:id/transfer", desc: "Transfer endpoint ownership to a workspace, personal account, or another user email." },
  { route: "POST /api/endpoints/:id/alerts/test", desc: "Create an in-app test alert and optionally test signed outbound alert webhook delivery." },
  { route: "GET /api/alerts & POST /api/alerts/acknowledge", desc: "List alerts across accessible endpoints and bulk acknowledge." },
  { route: "GET, POST /api/workspaces", desc: "List or create team workspaces and view pending email invites." },
];

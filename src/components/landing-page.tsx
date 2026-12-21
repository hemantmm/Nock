"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight, ArrowUpRight, BookOpen, Braces, Clock3, EyeOff, Link2, LockKeyhole,
  Menu, Plus, Radio, RotateCcw, ShieldCheck, X,
} from "lucide-react";
import { InspectorPreview } from "@/components/inspector-preview";
import { SignalWaves } from "@/components/signal-waves";
import "./landing-page.css";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loadEndpoints, saveEndpoint, type SavedEndpoint } from "@/lib/client/storage";
import { readBrowserCsrf } from "@/lib/client/api";

export function LandingPage() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<SavedEndpoint[]>([]);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSaved(loadEndpoints());
    void fetch("/api/auth/me")
      .then((response) => response.json())
      .then((body: { user?: { email?: string } | null }) => setSignedIn(Boolean(body.user)))
      .catch(() => setSignedIn(false));
  }, []);

  async function createEndpoint() {
    setPending(true);
    setError("");
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      const csrf = readBrowserCsrf();
      if (csrf) headers["x-csrf-token"] = csrf;
      const response = await fetch("/api/endpoints", {
        method: "POST",
        headers,
        body: JSON.stringify({ name: name.trim() || undefined }),
      });
      const data = (await response.json()) as { id?: string; token?: string; name?: string; error?: string };
      if (!response.ok || !data.id || !data.token) {
        setError(data.error || "Could not create an endpoint.");
        return;
      }
      saveEndpoint({
        id: data.id,
        token: data.token,
        name: data.name || "Untitled endpoint",
        createdAt: new Date().toISOString(),
      });
      router.push(`/inbox/${data.id}#t=${encodeURIComponent(data.token)}`);
    } catch {
      setError("The server did not respond.");
    } finally {
      setPending(false);
    }
  }

  const navigation = (
    <>
      <a href="#how-it-works" className="hover:text-primary">How it works</a>
      <a href="#features" className="hover:text-primary">Features</a>
      <Link href="/docs" className="flex items-center gap-1 hover:text-primary">
        Docs <ArrowUpRight className="size-3.5" />
      </Link>
    </>
  );
  const accountLink = (
    <Link href={signedIn ? "/dashboard" : "/signin"} className="hover:text-primary">
      {signedIn ? "Endpoints" : "Sign in"}
    </Link>
  );

  return (
    <div className="min-h-dvh bg-white">
      <header className="relative z-10 border-b border-slate-200/80">
        <div className="mx-auto flex h-17 max-w-[1240px] items-center justify-between gap-1 px-3 text-sm font-medium sm:h-19 sm:px-8">
          <Link href="/" className="flex items-center gap-1.5 text-lg min-[360px]:text-xl sm:gap-2 font-bold tracking-[-0.045em] sm:text-[23px]">
            <Mark className="size-8 sm:size-9" />
            HookTrace
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-8 text-slate-600 md:flex">
            {navigation}
          </nav>
          <div className="flex items-center gap-1 sm:gap-6">
            <span className="hidden md:inline">{accountLink}</span>
            <Button className="h-9 px-2 min-[360px]:px-3 text-xs sm:h-10 sm:px-4 sm:text-sm" onClick={() => setOpen(true)}>
              <Plus className="hidden size-4 sm:block" /> Create endpoint
            </Button>
            <Button
              className="md:hidden" size="icon" variant="ghost"
              aria-expanded={menuOpen} aria-controls="mobile-navigation"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              {menuOpen ? <X /> : <Menu />}
            </Button>
          </div>
        </div>
        <nav
          id="mobile-navigation" aria-label="Mobile" hidden={!menuOpen}
          className="absolute inset-x-0 top-full grid gap-5 border-y bg-white p-5 text-sm font-medium shadow-lg md:hidden"
          onClick={() => setMenuOpen(false)}
        >
          {navigation}
          {accountLink}
        </nav>
      </header>

      <main>
        <section className="hero relative px-4 pt-14 pb-12 sm:px-8 sm:pt-18 sm:pb-20">
          <SignalWaves />
          <div className="mx-auto text-center">
            <h1 className="text-[clamp(2rem,10.2vw,3.75rem)] leading-[1.03] font-[720] tracking-[-0.056em] sm:text-[clamp(3.75rem,6.5vw,5.5rem)]">
              Debug webhooks<br />
              <span className="text-primary">in real time.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-[570px] text-base leading-relaxed text-pretty text-muted-foreground sm:max-w-[min(60vw,570px)] sm:text-[19px]">
              Capture raw requests, verify signatures, and replay webhooks from any provider. No account required.
            </p>
            <div className="mt-7 flex items-center justify-center gap-3">
              <Button size="lg" className="h-12 gap-1.5 px-3 min-[360px]:gap-2.5 min-[360px]:px-4 shadow-[0_4px_12px_#245bfa30] sm:px-6 sm:text-base" onClick={() => setOpen(true)}>
                Create endpoint <ArrowRight className="size-4.5" />
              </Button>
              <Link
                href="/docs"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-input bg-white px-3 min-[360px]:px-4 text-sm font-medium whitespace-nowrap shadow-xs hover:bg-muted sm:px-5 sm:text-base"
              >
                <BookOpen className="hidden size-4.5 min-[360px]:block" /> View docs
              </Link>
            </div>
            {saved.length > 0 && (
              <a href="#saved" className="mt-5 inline-block text-sm font-medium text-primary hover:underline">
                Open a recent endpoint ({saved.length})
              </a>
            )}
          </div>
          <InspectorPreview />
        </section>

        <div className="mx-auto max-w-[1100px] px-5 pb-20 sm:px-8">
          {saved.length > 0 && (
            <section id="saved" className="scroll-mt-8 pb-14">
              <h2 className="font-display text-2xl">Endpoints in this browser</h2>
              <ul className="mt-4 divide-y overflow-hidden rounded-xl border">
                {saved.map((endpoint) => (
                  <li key={endpoint.id}>
                    <Link href={`/inbox/${endpoint.id}`} className="flex items-center justify-between gap-4 p-4 hover:bg-muted">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{endpoint.name}</span>
                        <span className="font-mono text-xs break-all text-muted-foreground">/h/{endpoint.id}</span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-primary" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section id="how-it-works" className="scroll-mt-8">
            <h2 className="font-display text-3xl sm:text-4xl">How it works</h2>
            <div className="mt-8 grid gap-8 sm:grid-cols-3">
              {steps.map(({ title, body, icon: Icon }, index) => (
                <article key={title} className="border-t pt-5">
                  <div className="flex items-center justify-between text-primary">
                    <Icon className="size-6" />
                    <span className="font-mono text-sm">0{index + 1}</span>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold tracking-tight">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
                </article>
              ))}
            </div>
          </section>
          <section id="features" className="mt-18 scroll-mt-8">
            <div id="failures" className="grid scroll-mt-8 gap-8 rounded-2xl bg-background p-6 sm:p-10 md:grid-cols-[.8fr_1fr] md:items-center">
              <div>
                <h2 className="font-display text-3xl text-balance sm:text-4xl">See why a signature failed</h2>
                <p className="mt-4 leading-relaxed text-muted-foreground">
                  HookTrace checks the original bytes against the provider’s signing rules and points to the header,
                  timestamp, secret, or payload that caused the mismatch.
                </p>
                <Link href="/docs#signatures" className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
                  Explore signature schemes <ArrowRight className="size-4" />
                </Link>
              </div>
              <div className="divide-y rounded-xl border bg-white px-5 shadow-xs">
                {failures.map(({ provider, title, body }) => (
                  <details key={provider} className="py-4">
                    <summary className="cursor-pointer text-sm font-medium">
                      <span className="mr-2 text-muted-foreground">{provider}</span> {title}
                    </summary>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
                  </details>
                ))}
              </div>
            </div>
            <div className="mt-12 grid gap-8 sm:grid-cols-2">
              {features.map(({ title, body, icon: Icon }) => (
                <article key={title} className="flex gap-4">
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
                  <div>
                    <h3 className="font-semibold tracking-tight">{title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-4 px-5 py-7 text-sm text-muted-foreground sm:px-8">
          <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight text-foreground">
            <Mark className="size-7" /> HookTrace
          </Link>
          <p className="flex items-center gap-2">
            <LockKeyhole className="size-4 shrink-0" /> Anonymous inboxes use an owner token saved in your browser.
          </p>
        </div>
      </footer>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-6 p-6 sm:max-w-md">
          <DialogHeader>
            <Link2 className="mb-2 size-9 rounded-lg bg-secondary p-2 text-primary" />
            <DialogTitle>New webhook endpoint</DialogTitle>
            <DialogDescription>
              Anyone with the URL can send requests. Keep the owner token saved in this browser to access your inbox.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void createEndpoint();
            }}
          >
            <Label htmlFor="endpoint-name">Name <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input
              id="endpoint-name"
              className="h-10"
              value={name}
              placeholder="Stripe staging"
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button className="mt-2 h-10" type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create endpoint"} <ArrowRight />
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const steps = [
  { icon: Link2, title: "Create an endpoint", body: "Give your endpoint a name and copy its unique URL into your provider’s webhook settings." },
  { icon: Braces, title: "Inspect the request", body: "See the method, path, query, headers, and up to 1 MB of raw body data as each delivery arrives." },
  { icon: ShieldCheck, title: "Verify the signature", body: "Choose a provider and add your signing secret. Test a sample or check a real delivery." },
];

const failures = [
  { provider: "Stripe", title: "Expired timestamp", body: "The signature matches, but the timestamp is 18 minutes old. Stripe’s default tolerance is five minutes." },
  { provider: "GitHub", title: "Missing prefix", body: "The digest matches the raw body, but the X-Hub-Signature-256 header is missing its sha256= prefix." },
  { provider: "Razorpay", title: "Modified JSON", body: "The signature only matches after the JSON is serialized again. Verify the original bytes before parsing the body." },
];

const features = [
  { icon: Radio, title: "Live inspector", body: "Watch deliveries arrive and switch between formatted JSON, raw bytes, headers, and query parameters." },
  { icon: RotateCcw, title: "Request replay", body: "Edit the headers or body and resend the request to a public target. Schedule retries for failed attempts." },
  { icon: EyeOff, title: "Secrets hidden by default", body: "Reveal masked credentials, cookies, and signature headers only when you need them, including in copied cURL commands." },
  { icon: Clock3, title: "Automatic cleanup", body: "Events expire after seven days by default. Set a retention window from one to 30 days for each endpoint." },
];

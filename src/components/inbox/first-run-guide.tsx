"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Settings, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import {
  PROVIDER_DEMOS,
  getFailureScenarios,
  getProviderDemo,
} from "@/lib/providers";
import type {
  EndpointView,
  EventDetail,
  SampleScenario,
  SignedSampleProvider,
} from "@/lib/types";

export function FirstRunGuide({
  endpoint,
  selectedProvider,
  onSelectProvider,
  failureScenario,
  onSelectFailureScenario,
  busyScenario,
  error,
  onRunSample,
  onOpenSettings,
}: {
  endpoint: EndpointView;
  selectedProvider: SignedSampleProvider;
  onSelectProvider: (provider: SignedSampleProvider) => void;
  failureScenario: Exclude<SampleScenario, "valid">;
  onSelectFailureScenario: (scenario: Exclude<SampleScenario, "valid">) => void;
  busyScenario: SampleScenario | null;
  error: string;
  onRunSample: (
    provider: SignedSampleProvider,
    scenario: SampleScenario,
    options?: { forceDemoSecret?: boolean },
  ) => void;
  onOpenSettings: () => void;
}) {
  const providerMeta = getProviderDemo(selectedProvider) ?? PROVIDER_DEMOS[0];
  const failureOptions = getFailureScenarios(providerMeta.id);
  const activeFailure =
    failureOptions.find((item) => item.id === failureScenario) ?? failureOptions[0];

  const canManage = endpoint.role === "owner" || endpoint.role === "admin";
  const canOperate = endpoint.role !== "viewer";
  const savedMatchesProvider =
    endpoint.signingProvider === providerMeta.id && endpoint.hasSigningSecret;
  const [preferDemoSecret, setPreferDemoSecret] = useState(false);

  useEffect(() => {
    setPreferDemoSecret(false);
  }, [providerMeta.id, endpoint.signingProvider, endpoint.hasSigningSecret]);

  const usingSavedSecret = savedMatchesProvider && !preferDemoSecret;
  const canRunDemo = canOperate && (usingSavedSecret || canManage);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 p-4 sm:p-6">
      <div>
        <p className="font-mono text-xs tracking-[0.18em] text-primary uppercase">
          Guided first run
        </p>
        <h2 className="mt-1.5 font-display text-2xl sm:text-3xl">
          Verify a webhook signature in 10 seconds
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          New endpoints start without a signing provider configured. Pick a provider
          below, review the test secret HookTrace saves for verification, and trigger
          a passing or failing delivery to see the diagnosis.
        </p>
      </div>

      <section className="rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            <span className="font-mono text-primary">01</span> · Choose a signing provider
          </p>
          <span className="font-mono text-[11px] text-muted-foreground">
            {providerMeta.headerName}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {PROVIDER_DEMOS.map((item) => {
            const active = item.id === providerMeta.id;
            const configured = endpoint.signingProvider === item.id && endpoint.hasSigningSecret;
            return (
              <Button
                key={item.id}
                type="button"
                size="sm"
                variant={active ? "secondary" : "outline"}
                className={
                  active
                    ? "border-primary/70 bg-primary/15 text-foreground hover:bg-primary/20"
                    : undefined
                }
                onClick={() => onSelectProvider(item.id)}
              >
                {item.label}
                {configured && (
                  <span className="ml-1 rounded-full bg-good/15 px-1.5 py-0.5 text-[10px] text-good">
                    Saved
                  </span>
                )}
              </Button>
            );
          })}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {providerMeta.schemeSummary}
        </p>
      </section>

      <section className="rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <KeyRound className="size-3.5 text-primary" />
            <span>
              <span className="font-mono text-primary">02</span> · Test secret
            </span>
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={onOpenSettings}
          >
            <Settings className="size-3.5" />
            Open settings
          </Button>
        </div>

        {usingSavedSecret ? (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/30 bg-good/5 px-3 py-2 text-xs">
              <span>
                Using your saved {providerMeta.label} secret{" "}
                <span className="font-mono text-foreground">
                  ({endpoint.signingSecretPreview})
                </span>
              </span>
              {canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setPreferDemoSecret(true)}
                >
                  Use demo test secret instead
                </Button>
              )}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Sample requests will be signed with the secret already encrypted in Settings
              so verification reflects your current endpoint configuration.
            </p>
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2">
              <div className="min-w-0">
                <p className="text-[11px] text-muted-foreground">
                  {providerMeta.label} test secret (saved encrypted to Settings on send)
                </p>
                <p className="mt-0.5 truncate font-mono text-xs text-foreground">
                  {providerMeta.testSecret}
                </p>
              </div>
              <CopyButton value={providerMeta.testSecret} label="Copy secret" />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {providerMeta.testSecretNote}
            </p>
            {savedMatchesProvider && preferDemoSecret && (
              <button
                type="button"
                className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                onClick={() => setPreferDemoSecret(false)}
              >
                Keep existing saved secret ({endpoint.signingSecretPreview}) instead
              </button>
            )}
          </div>
        )}

        {!canOperate && (
          <p className="mt-3 text-xs text-warn">
            You have viewer access on this endpoint, so you cannot send sample requests.
          </p>
        )}
        {canOperate && !canManage && !usingSavedSecret && (
          <p className="mt-3 text-xs text-warn">
            Ask an endpoint owner or admin to configure a signing provider and secret in
            Settings before running signature checks.
          </p>
        )}
      </section>

      <section className="rounded-2xl border bg-card p-4">
        <p className="text-xs font-medium text-muted-foreground">
          <span className="font-mono text-primary">03</span> · See HookTrace verify or diagnose a failure
        </p>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col justify-between rounded-xl border border-good/30 bg-good/5 p-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-good">
                <ShieldCheck className="size-4" />
                Pass check
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                Signs the exact payload bytes with the {providerMeta.label} scheme and
                verifies every check passes.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="mt-3 w-full"
              disabled={!canRunDemo || busyScenario !== null}
              onClick={() =>
                onRunSample(providerMeta.id, "valid", {
                  forceDemoSecret: preferDemoSecret,
                })
              }
            >
              {busyScenario === "valid"
                ? "Sending valid…"
                : `Send valid ${providerMeta.label} webhook`}
            </Button>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-destructive/30 bg-destructive/5 p-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                <ShieldAlert className="size-4" />
                Failure diagnosis
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {failureOptions.map((option) => {
                  const active = option.id === activeFailure.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => onSelectFailureScenario(option.id)}
                      className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                        active
                          ? "border-destructive/60 bg-destructive/15 text-foreground"
                          : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {option.shortLabel}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {activeFailure.description}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="mt-3 w-full"
              disabled={!canRunDemo || busyScenario !== null}
              onClick={() =>
                onRunSample(providerMeta.id, activeFailure.id, {
                  forceDemoSecret: preferDemoSecret,
                })
              }
            >
              {busyScenario && busyScenario !== "valid"
                ? "Sending failure…"
                : `Send ${activeFailure.shortLabel.toLowerCase()} failure`}
            </Button>
          </div>
        </div>

        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      </section>
    </div>
  );
}

export function FirstRunDemoBar({
  endpoint,
  provider,
  verification,
  busyScenario,
  error,
  onRunSample,
  onOpenSettings,
  onDismiss,
}: {
  endpoint: EndpointView;
  provider: SignedSampleProvider;
  verification: EventDetail["verification"];
  busyScenario: SampleScenario | null;
  error: string;
  onRunSample: (provider: SignedSampleProvider, scenario: SampleScenario) => void;
  onOpenSettings: () => void;
  onDismiss: () => void;
}) {
  const providerMeta = getProviderDemo(provider) ?? PROVIDER_DEMOS[0];
  const failureOptions = getFailureScenarios(providerMeta.id);
  const canOperate = endpoint.role !== "viewer";
  const valid = verification?.status === "valid";
  const invalid = verification?.status === "invalid";

  return (
    <div className="border-b bg-card/80 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          {valid ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" />
          ) : (
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" />
          )}
          <div className="text-xs">
            <p className="font-medium text-foreground">
              First-run demo · {providerMeta.label}
              {valid && " signature passed"}
              {invalid && " failure diagnosed"}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {valid
                ? "All checks passed with your test secret. Now trigger a failing delivery to see HookTrace pinpoint what broke."
                : invalid
                  ? "See the root-cause diagnosis and check breakdown below. Try a valid delivery or another failure mode to compare."
                  : "Send a valid or failing delivery to compare HookTrace's verification output."}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground"
          onClick={onDismiss}
        >
          <X className="size-3.5" />
          Dismiss
        </Button>
      </div>

      {canOperate && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={valid ? "outline" : "default"}
            className="h-7 text-xs"
            disabled={busyScenario !== null}
            onClick={() => onRunSample(providerMeta.id, "valid")}
          >
            {busyScenario === "valid" ? "Sending…" : "Send valid webhook"}
          </Button>
          {failureOptions.map((option) => (
            <Button
              key={option.id}
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={busyScenario !== null}
              onClick={() => onRunSample(providerMeta.id, option.id)}
            >
              {busyScenario === option.id ? "Sending…" : `Test ${option.shortLabel.toLowerCase()}`}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={onOpenSettings}
          >
            Replace secret in Settings
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}

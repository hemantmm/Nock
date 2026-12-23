"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BarChart3, Bell, Radio, RotateCw, Settings } from "lucide-react";
import { Mark } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";
import { RelativeTime } from "@/components/relative-time";
import { AnalyticsDialog } from "@/components/inbox/analytics-dialog";
import { EventDetail } from "@/components/inbox/event-detail";
import { AlertsDialog } from "@/components/inbox/alerts-dialog";
import { FirstRunDemoBar, FirstRunGuide } from "@/components/inbox/first-run-guide";
import { SettingsDialog } from "@/components/inbox/settings-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api } from "@/lib/client/api";
import { saveEndpoint, tokenFor } from "@/lib/client/storage";
import { toCurl } from "@/lib/curl";
import {
  matchEventFilters,
  mergeEventPages,
  reconciliationIntervalMs,
  resolveNextCursor,
  type EventListFilters,
  type EventListLoadMode,
} from "@/lib/events-list";
import { parseHeaderLines } from "@/lib/headers";
import { formatAbsolute } from "@/lib/format";
import type { LiveMessage } from "@/lib/live";
import { getProviderDemo, isSignedSampleProvider } from "@/lib/providers";
import type {
  EndpointView,
  EventDetail as EventDetailType,
  EventSummary,
  ReplayScheduleView,
  SampleScenario,
  SignedSampleProvider,
} from "@/lib/types";

const METHODS = ["ALL", "POST", "GET", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
const RANGES = [
  { id: "15m", label: "15m", ms: 15 * 60 * 1000 },
  { id: "1h", label: "1 hour", ms: 60 * 60 * 1000 },
  { id: "24h", label: "24 hours", ms: 24 * 60 * 60 * 1000 },
  { id: "7d", label: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { id: "all", label: "All retained", ms: null },
] as const;

export function InboxApp({ endpointId }: { endpointId: string }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [session, setSession] = useState(false);
  const [unlock, setUnlock] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [endpoint, setEndpoint] = useState<EndpointView | null>(null);
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EventDetailType | null>(null);
  const [detailError, setDetailError] = useState("");
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [live, setLive] = useState(false);
  const [follow, setFollow] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const [reveal, setReveal] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const [alertCount, setAlertCount] = useState(0);
  const [activeScheduleCount, setActiveScheduleCount] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [requestMethod, setRequestMethod] = useState("POST");
  const [requestPath, setRequestPath] = useState("");
  const [requestHeaders, setRequestHeaders] = useState("content-type: application/json");
  const [requestBody, setRequestBody] = useState('{\n  "hello": "hooktrace"\n}');
  const [requestError, setRequestError] = useState("");
  const [sendingRequest, setSendingRequest] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [method, setMethod] = useState("ALL");
  const [verification, setVerification] = useState("all");
  const [status, setStatus] = useState("");
  const [range, setRange] = useState("24h");
  const [demoProvider, setDemoProvider] = useState<SignedSampleProvider>("stripe");
  const [failureScenario, setFailureScenario] = useState<Exclude<SampleScenario, "valid">>("body_modified");
  const [demoBusy, setDemoBusy] = useState<SampleScenario | null>(null);
  const [demoError, setDemoError] = useState("");
  const [demoActive, setDemoActive] = useState(false);
  const demoInitRef = useRef(false);
  const followRef = useRef(true);
  const selectedRef = useRef<string | null>(null);
  const listGenerationRef = useRef(0);
  const listReplacingRef = useRef(false);
  const hasLoadedMoreRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const eventIdsRef = useRef<Set<string>>(new Set());
  const filtersRef = useRef<EventListFilters>({
    method: "ALL",
    verification: "all",
    status: "",
    query: "",
    rangeMs: RANGES[2].ms,
  });

  useEffect(() => {
    eventIdsRef.current = new Set(events.map((item) => item.id));
  }, [events]);

  useEffect(() => {
    filtersRef.current = {
      method,
      verification,
      status,
      query: debouncedQuery,
      rangeMs: RANGES.find((item) => item.id === range)?.ms ?? null,
    };
  }, [debouncedQuery, method, range, status, verification]);

  useEffect(() => {
    followRef.current = follow;
  }, [follow]);
  useEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const fromHash = hash.get("t");
    const stored = fromHash || tokenFor(endpointId);
    if (fromHash) {
      saveEndpoint({
        id: endpointId,
        token: fromHash,
        name: "Endpoint",
        createdAt: new Date().toISOString(),
      });
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (stored) {
      setToken(stored);
      setSession(false);
      setReady(true);
      return;
    }
    let cancelled = false;
    void fetch(`/api/endpoints/${endpointId}`, { cache: "no-store" }).then((response) => {
      if (cancelled) return;
      setSession(response.ok);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [endpointId]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadList = useCallback(
    async (
      activeToken: string | null,
      options?: { cursor?: string; mode?: Exclude<EventListLoadMode, "append"> },
    ) => {
      const cursor = options?.cursor;
      const mode: EventListLoadMode = cursor ? "append" : (options?.mode ?? "merge");
      if (mode !== "replace" && listReplacingRef.current) return null;
      if (mode === "append" && loadingMoreRef.current) return null;

      const generation = mode === "replace" ? ++listGenerationRef.current : listGenerationRef.current;
      if (mode === "replace") {
        hasLoadedMoreRef.current = false;
        listReplacingRef.current = true;
        loadingMoreRef.current = false;
        setLoadingMore(false);
      } else if (mode === "append") {
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }

      try {
        const params = new URLSearchParams();
        if (method !== "ALL") params.set("method", method);
        if (verification !== "all") params.set("verification", verification);
        if (status.trim()) params.set("status", status.trim());
        if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim());
        const selectedRange = RANGES.find((item) => item.id === range);
        if (selectedRange?.ms) params.set("from", new Date(Date.now() - selectedRange.ms).toISOString());
        if (cursor) params.set("cursor", cursor);
        const page = await api<{ events: EventSummary[]; nextCursor: string | null }>(
          `/api/endpoints/${endpointId}/events?${params.toString()}`,
          activeToken,
        );
        if (generation !== listGenerationRef.current) return null;
        if (mode === "replace") listReplacingRef.current = false;
        if (mode === "append") hasLoadedMoreRef.current = true;
        const hasLoadedMore = hasLoadedMoreRef.current;
        setListError("");
        setNextCursor((currentCursor) =>
          resolveNextCursor({
            mode,
            currentCursor,
            incomingCursor: page.nextCursor,
            hasLoadedMore,
          }),
        );
        setEvents((current) => {
          const next = mode === "replace" ? page.events : mergeEventPages(current, page.events);
          if (next.some((item) => item.sourceIp !== "sample")) setDemoActive(false);
          return next;
        });
        if (mode !== "append") {
          setSelectedId((current) => {
            if (followRef.current) return page.events[0]?.id ?? null;
            return current;
          });
        }
        return page;
      } catch (error) {
        if (generation !== listGenerationRef.current) return null;
        if (mode === "replace") listReplacingRef.current = false;
        setListError(error instanceof Error ? error.message : "Could not load requests.");
        return null;
      } finally {
        if (mode === "append" && generation === listGenerationRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    },
    [debouncedQuery, endpointId, method, range, status, verification],
  );

  useEffect(() => {
    if (!token && !session) return;
    let cancelled = false;
    setLoading(true);
    setListError("");
    void (async () => {
      try {
        const view = await api<EndpointView>(`/api/endpoints/${endpointId}`, token);
        if (cancelled) return;
        setEndpoint(view);
        if (!demoInitRef.current && isSignedSampleProvider(view.signingProvider)) {
          setDemoProvider(view.signingProvider);
        }
        demoInitRef.current = true;
        if (token) saveEndpoint({ id: view.id, token, name: view.name, createdAt: view.createdAt });
        await loadList(token, { mode: "replace" });
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 404) {
          setToken(null);
          setUnlockError("That token does not open this endpoint.");
        } else {
          setListError(error instanceof Error ? error.message : "Could not load this inbox.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [endpointId, loadList, token, session]);

  const refreshScheduleCount = useCallback(async (activeToken: string | null) => {
    try {
      const data = await api<{ schedules: ReplayScheduleView[] }>(
        `/api/endpoints/${endpointId}/schedules?status=active`,
        activeToken,
      );
      setActiveScheduleCount(data.schedules.length);
    } catch {
      // Schedules should not interrupt the request inbox if this refresh fails.
    }
  }, [endpointId]);

  useEffect(() => {
    if (!token && !session) return;
    let stopped = false;
    const refresh = async () => {
      try {
        const result = await api<{ unreadCount: number; unacknowledgedCount?: number }>(
          `/api/endpoints/${endpointId}/alerts`,
          token,
        );
        if (!stopped) setAlertCount(result.unacknowledgedCount ?? result.unreadCount);
      } catch {
        // Alerts should not interrupt the request inbox if this refresh fails.
      }
      if (!stopped) void refreshScheduleCount(token);
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [endpointId, refreshScheduleCount, token, session]);

  useEffect(() => {
    if ((!token && !session) || !selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailError("");
    void api<EventDetailType>(`/api/endpoints/${endpointId}/events/${selectedId}`, token)
      .then((event) => {
        if (!cancelled) setDetail(event);
      })
      .catch((error: unknown) => {
        if (!cancelled) setDetailError(error instanceof Error ? error.message : "Could not load this request.");
      });
    return () => {
      cancelled = true;
    };
  }, [endpointId, selectedId, token, session]);

  const loadListRef = useRef(loadList);
  const refreshScheduleCountRef = useRef(refreshScheduleCount);
  useEffect(() => {
    loadListRef.current = loadList;
  }, [loadList]);
  useEffect(() => {
    refreshScheduleCountRef.current = refreshScheduleCount;
  }, [refreshScheduleCount]);

  useEffect(() => {
    if (!token && !session) return;
    let stopped = false;
    let retryMs = 1000;
    let controller: AbortController | null = null;
    let hadConnected = false;

    const connect = async () => {
      while (!stopped) {
        controller = new AbortController();
        try {
          const response = await fetch(`/api/endpoints/${endpointId}/stream`, {
            headers: token ? { authorization: `Bearer ${token}` } : {},
            signal: controller.signal,
          });
          if (!response.ok || !response.body) throw new Error("stream");
          setLive(true);
          if (hadConnected) {
            void loadListRef.current(token, { mode: "merge" });
          }
          hadConnected = true;
          retryMs = 1000;
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!stopped) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split("\n\n");
            buffer = chunks.pop() ?? "";
            for (const chunk of chunks) handleChunk(chunk);
          }
        } catch {
          if (stopped) break;
          setLive(false);
        }
        if (stopped) break;
        await new Promise((resolve) => window.setTimeout(resolve, retryMs));
        retryMs = Math.min(retryMs * 2, 10_000);
      }
    };

    const handleChunk = (chunk: string) => {
      const data = chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (!data) return;
      let message: LiveMessage;
      try {
        message = JSON.parse(data) as LiveMessage;
      } catch {
        return;
      }
      if (message.type === "refresh") {
        void loadListRef.current(token, { mode: "merge" });
        void refreshScheduleCountRef.current(token);
        if (selectedRef.current) {
          void api<EventDetailType>(`/api/endpoints/${endpointId}/events/${selectedRef.current}`, token)
            .then(setDetail)
            .catch(() => undefined);
        }
        return;
      }
      if (message.type !== "event") return;
      if (listReplacingRef.current) return;
      const incoming = message.event;
      const match = matchEventFilters(incoming, filtersRef.current);
      if (match !== "match") return;
      const alreadyPresent = eventIdsRef.current.has(incoming.id);
      eventIdsRef.current.add(incoming.id);
      setEvents((current) => mergeEventPages(current, [incoming]));
      if (incoming.sourceIp !== "sample") setDemoActive(false);
      if (followRef.current) setSelectedId(incoming.id);
      else if (!alreadyPresent) setUnseen((count) => count + 1);
    };

    void connect();
    return () => {
      stopped = true;
      controller?.abort();
      setLive(false);
    };
  }, [endpointId, token, session]);

  useEffect(() => {
    if (!token && !session) return;
    const intervalMs = reconciliationIntervalMs(live);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadList(token, { mode: "merge" });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [live, loadList, token, session]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.key !== "j" && event.key !== "k") return;
      const index = events.findIndex((item) => item.id === selectedId);
      const next = event.key === "j" ? Math.min(events.length - 1, index + 1) : Math.max(0, index - 1);
      const chosen = events[next];
      if (!chosen) return;
      setFollow(false);
      setSelectedId(chosen.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [events, selectedId]);

  function selectDemoProvider(provider: SignedSampleProvider) {
    setDemoProvider(provider);
    setDemoError("");
    const meta = getProviderDemo(provider);
    if (failureScenario === "timestamp_expired" && !meta?.supportsTimestamp) {
      setFailureScenario("body_modified");
    }
  }

  async function runGuidedSample(
    provider: SignedSampleProvider,
    scenario: SampleScenario,
    options?: { forceDemoSecret?: boolean },
  ) {
    if (!endpoint || (!token && !session)) return;
    setDemoBusy(scenario);
    setDemoError("");
    try {
      const canManage = endpoint.role === "owner" || endpoint.role === "admin";
      const needsConfigure =
        Boolean(options?.forceDemoSecret) ||
        endpoint.signingProvider !== provider ||
        !endpoint.hasSigningSecret;
      if (needsConfigure && canManage) {
        const meta = getProviderDemo(provider);
        if (meta) {
          const updated = await api<EndpointView>(`/api/endpoints/${endpointId}`, token, {
            method: "PATCH",
            body: JSON.stringify({
              signingProvider: provider,
              signingSecret: meta.testSecret,
            }),
          });
          setEndpoint(updated);
          if (token) saveEndpoint({ id: updated.id, token, name: updated.name, createdAt: updated.createdAt });
        }
      }
      setFollow(true);
      const result = await api<{ eventId: string }>(`/api/endpoints/${endpointId}/sample`, token, {
        method: "POST",
        body: JSON.stringify({ provider, scenario }),
      });
      setDemoProvider(provider);
      setDemoActive(true);
      setSelectedId(result.eventId);
      await loadList(token, { mode: "merge" });
    } catch (error) {
      setDemoError(error instanceof Error ? error.message : "Could not send sample request.");
    } finally {
      setDemoBusy(null);
    }
  }

  async function sendCustomRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!endpoint || (!token && !session)) return;
    setSendingRequest(true);
    setRequestError("");
    try {
      const suffix = requestPath.trim().replace(/^\/+|\/+$/g, "");
      const path = suffix
        ? `/${suffix.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`
        : "";
      const headers = new Headers();
      for (const header of parseHeaderLines(requestHeaders)) headers.append(header.name, header.value);
      const method = requestMethod.toUpperCase();
      const response = await fetch(`${endpoint.hookPath}${path}`, {
        method,
        headers,
        ...(method === "GET" || method === "HEAD" ? {} : { body: requestBody }),
        cache: "no-store",
      });
      const eventId = response.headers.get("x-hooktrace-event");
      if (!eventId) {
        const message = await response.text();
        throw new Error(message || `Request returned HTTP ${response.status} without a captured event.`);
      }
      setComposerOpen(false);
      setFollow(true);
      setSelectedId(eventId);
      void loadList(token, { mode: "merge" });
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Could not send the request.");
    } finally {
      setSendingRequest(false);
    }
  }

  if (!ready) return <Shell />;
  if (!token && !session) {
    return (
      <Locked
        endpointId={endpointId}
        value={unlock}
        error={unlockError}
        onChange={setUnlock}
        onSubmit={() => {
          const next = unlock.trim();
          if (next.length < 20) {
            setUnlockError("Paste the owner token for this endpoint.");
            return;
          }
          saveEndpoint({ id: endpointId, token: next, name: "Endpoint", createdAt: new Date().toISOString() });
          setUnlockError("");
          setToken(next);
        }}
      />
    );
  }

  const hasActiveFilters =
    method !== "ALL" ||
    verification !== "all" ||
    status.trim() !== "" ||
    debouncedQuery.trim() !== "";
  const hookUrl = endpoint ? `${window.location.origin}${endpoint.hookPath}` : "";
  const sampleCurl = hookUrl
    ? toCurl({
        method: "POST",
        url: hookUrl,
        headers: [{ name: "content-type", value: "application/json" }],
        body: '{"hello":"hooktrace"}',
        redact: false,
      })
    : "";

  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2.5 sm:gap-3 sm:px-4">
        <Link href="/" aria-label="HookTrace home" className="flex items-center gap-2">
          <Mark className="size-7" />
          <span className="hidden font-display text-lg sm:inline">HookTrace</span>
        </Link>
        <div className="min-w-30 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium">{endpoint?.name || "Inbox"}</p>
            {endpoint?.workspaceName && (
              <span className="hidden rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground sm:inline">
                {endpoint.workspaceName} · <span className="capitalize">{endpoint.role}</span>
              </span>
            )}
          </div>
          {hookUrl && <p className="truncate font-mono text-[11px] text-muted-foreground">{hookUrl}</p>}
        </div>
        <span className={`hidden items-center gap-1.5 font-mono text-xs sm:flex ${live ? "text-good" : "text-warn"}`}>
          <Radio className="size-3.5" />
          {live ? "Live" : "Reconnecting"}
        </span>
        <label className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
          <Switch checked={reveal} onCheckedChange={setReveal} />
          Reveal secrets
        </label>
        {hookUrl && <CopyButton value={hookUrl} label="Copy URL" />}
        <div className="flex items-center gap-2 max-sm:w-full">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="relative"
            onClick={() => setSchedulesOpen(true)}
            aria-label={activeScheduleCount ? `Scheduled retries, ${activeScheduleCount} active` : "Scheduled retries"}
          >
            <RotateCw className={activeScheduleCount > 0 ? "text-warn" : undefined} />
            <span className="hidden sm:inline">Retries</span>
            {activeScheduleCount > 0 && (
              <span className="rounded-full bg-warn px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-primary-foreground">
                {activeScheduleCount}
              </span>
            )}
          </Button>
          <Button type="button" variant="outline" size="sm" aria-label="Analytics" onClick={() => setAnalyticsOpen(true)}>
            <BarChart3 />
            <span className="hidden sm:inline">Analytics</span>
          </Button>
          <Button type="button" variant="outline" size="icon" className="relative" onClick={() => setAlertsOpen(true)} aria-label={alertCount ? `Alerts, ${alertCount} unread` : "Alerts"}>
            <Bell />
            {alertCount > 0 && <span className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-4 text-destructive-foreground">{alertCount > 99 ? "99+" : alertCount}</span>}
          </Button>
          <Button type="button" className="max-sm:grow" size="sm" onClick={() => setComposerOpen(true)}>
            Send request
          </Button>
          <Button type="button" variant="outline" size="icon" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <Settings />
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 md:grid-cols-[340px_minmax(0,1fr)]">
        <aside className={`${selectedId ? "hidden md:flex" : "flex"} min-h-0 min-w-0 flex-col border-r bg-card`}>
          <div className="grid min-w-0 gap-2 border-b p-3">
            <Input
              value={query}
              maxLength={200}
              placeholder="Search body and headers"
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <FilterSelect value={method} onChange={setMethod} options={METHODS.map((item) => ({ value: item, label: item === "ALL" ? "Any method" : item }))} />
              <FilterSelect
                value={verification}
                onChange={setVerification}
                options={[
                  { value: "all", label: "Any signature" },
                  { value: "valid", label: "Valid" },
                  { value: "invalid", label: "Invalid" },
                  { value: "none", label: "Not checked" },
                ]}
              />
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <Input value={status} placeholder="Status" inputMode="numeric" onChange={(e) => setStatus(e.target.value)} />
              <FilterSelect value={range} onChange={setRange} options={RANGES.map((item) => ({ value: item.id, label: item.label }))} />
            </div>
            <label className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                <Switch checked={follow} onCheckedChange={setFollow} />
                Follow live
              </span>
              <span>j / k</span>
            </label>
            {unseen > 0 && !follow && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setFollow(true);
                  setUnseen(0);
                  const first = events[0];
                  if (first) setSelectedId(first.id);
                }}
              >
                {unseen} new
              </Button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {loading && events.length === 0 && <p className="p-4 text-sm text-muted-foreground">Loading captured requests…</p>}
            {listError && <p className="p-4 text-sm text-destructive">{listError}</p>}
            {!loading && events.length === 0 && hasActiveFilters && (
              <div className="space-y-3 p-4 text-sm">
                <p className="font-medium">No requests match these filters.</p>
                <p className="text-muted-foreground">
                  Adjust or reset the filters above to see captured deliveries.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setMethod("ALL");
                    setVerification("all");
                    setStatus("");
                    setQuery("");
                    setDebouncedQuery("");
                  }}
                >
                  Reset filters
                </Button>
              </div>
            )}
            {!loading && events.length === 0 && !hasActiveFilters && (
              <div>
                {endpoint && (
                  <div className="border-b md:hidden">
                    <FirstRunGuide
                      endpoint={endpoint}
                      selectedProvider={demoProvider}
                      onSelectProvider={selectDemoProvider}
                      failureScenario={failureScenario}
                      onSelectFailureScenario={setFailureScenario}
                      busyScenario={demoBusy}
                      error={demoError}
                      onRunSample={(provider, scenario, options) =>
                        void runGuidedSample(provider, scenario, options)
                      }
                      onOpenSettings={() => setSettingsOpen(true)}
                    />
                  </div>
                )}
                <div className="space-y-3 p-4 text-sm">
                  <p className="font-medium">Waiting for the first request.</p>
                  <p className="text-muted-foreground">
                    Use the guided demo, send the cURL below, or forward deliveries locally with the CLI.
                  </p>
                  <pre className="overflow-auto rounded-lg bg-background p-3 font-mono text-[11px] leading-relaxed">{`hooktrace listen ${endpointId} --token <owner-token> --forward http://localhost:3000/webhooks`}</pre>
                  <pre className="overflow-auto rounded-lg bg-background p-3 font-mono text-[11px] leading-relaxed">{sampleCurl}</pre>
                  {sampleCurl && <CopyButton value={sampleCurl} label="Copy cURL" />}
                </div>
              </div>
            )}
            <ul>
              {events.map((event) => {
                const active = event.id === selectedId;
                return (
                  <li key={event.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setFollow(false);
                        setSelectedId(event.id);
                      }}
                      className={`w-full border-b px-3 py-3 text-left ${active ? "bg-blue-50 shadow-[inset_3px_0_var(--primary)]" : "hover:bg-muted/60"}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-mono text-xs ${methodClass(event.method)}`}>{event.method}</span>
                        <span className="text-[11px] text-muted-foreground" title={formatAbsolute(event.createdAt)}>
                          <RelativeTime iso={event.createdAt} />
                        </span>
                      </div>
                      <p className="truncate text-sm">{event.path}</p>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="truncate">{event.bodyPreview || "Empty body"}</span>
                        <SignatureDot status={event.verification?.status ?? null} />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            {nextCursor && (
              <div className="p-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => (token || session) && void loadList(token, { cursor: nextCursor })}
                >
                  {loadingMore ? "Loading…" : "Load earlier"}
                </Button>
              </div>
            )}
          </div>
        </aside>

        <section className={`${selectedId ? "flex" : "hidden md:flex"} min-h-0 min-w-0 flex-col`}>
          {selectedId && (
            <div className="flex items-center border-b px-2 py-1 md:hidden">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFollow(false);
                  setSelectedId(null);
                }}
              >
                <ArrowLeft />
                Requests
              </Button>
            </div>
          )}
          {!selectedId && !loading && events.length === 0 && !hasActiveFilters && endpoint ? (
            <div className="min-h-0 flex-1 overflow-auto">
              <FirstRunGuide
                endpoint={endpoint}
                selectedProvider={demoProvider}
                onSelectProvider={selectDemoProvider}
                failureScenario={failureScenario}
                onSelectFailureScenario={setFailureScenario}
                busyScenario={demoBusy}
                error={demoError}
                onRunSample={(provider, scenario, options) =>
                  void runGuidedSample(provider, scenario, options)
                }
                onOpenSettings={() => setSettingsOpen(true)}
              />
            </div>
          ) : !selectedId && (
            <div className="m-auto max-w-md p-8 text-center">
              <p className="font-display text-2xl">Nothing selected</p>
              <p className="mt-2 text-sm text-muted-foreground">New requests show up here while this page is open.</p>
            </div>
          )}
          {detailError && <p className="p-6 text-sm text-destructive">{detailError}</p>}
          {detail && (token || session) && (
            <>
              {demoActive && endpoint && (
                <FirstRunDemoBar
                  endpoint={endpoint}
                  provider={
                    isSignedSampleProvider(detail.verification?.provider)
                      ? detail.verification.provider
                      : demoProvider
                  }
                  verification={detail.verification}
                  busyScenario={demoBusy}
                  error={demoError}
                  onRunSample={(provider, scenario) => void runGuidedSample(provider, scenario)}
                  onOpenSettings={() => setSettingsOpen(true)}
                  onDismiss={() => setDemoActive(false)}
                />
              )}
              <EventDetail
                endpointId={endpointId}
                token={token}
                endpoint={endpoint ?? undefined}
                event={detail}
                reveal={reveal}
                onOpenSettings={() => setSettingsOpen(true)}
                onReplayed={(updated) => {
                  setDetail(updated);
                  void refreshScheduleCount(token);
                }}
              />
            </>
          )}
        </section>
      </div>

      <div className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground md:hidden">
        <label className="flex items-center gap-2">
          <Switch checked={reveal} onCheckedChange={setReveal} />
          Reveal secrets
        </label>
        <span className={live ? "text-good" : "text-warn"}>{live ? "Live" : "Reconnecting"}</span>
      </div>

      {endpoint && (token || session) && (
        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          endpointId={endpointId}
          token={token}
          endpoint={endpoint}
          onSaved={(saved) => {
            setEndpoint(saved);
            if (isSignedSampleProvider(saved.signingProvider)) {
              setDemoProvider(saved.signingProvider);
            }
            if (token) saveEndpoint({ id: saved.id, token, name: saved.name, createdAt: saved.createdAt });
            void loadList(token, { mode: "merge" });
            if (selectedRef.current) {
              void api<EventDetailType>(`/api/endpoints/${endpointId}/events/${selectedRef.current}`, token)
                .then(setDetail)
                .catch(() => undefined);
            }
          }}
        />
      )}

      {endpoint && (token || session) && (
        <AnalyticsDialog
          open={analyticsOpen}
          onOpenChange={setAnalyticsOpen}
          endpointId={endpointId}
          token={token}
        />
      )}

      {endpoint && (token || session) && (
        <AlertsDialog
          open={alertsOpen}
          onOpenChange={setAlertsOpen}
          endpointId={endpointId}
          token={token}
          canOperate={endpoint.role !== "viewer"}
          onUnreadCount={setAlertCount}
          onSelectEvent={(eventId) => {
            setFollow(false);
            setSelectedId(eventId);
          }}
        />
      )}

      {endpoint && (token || session) && (
        <SchedulesDialog
          open={schedulesOpen}
          onOpenChange={setSchedulesOpen}
          endpointId={endpointId}
          token={token}
          onChanged={() => {
            void refreshScheduleCount(token);
            if (selectedId) {
              void api<EventDetailType>(`/api/endpoints/${endpointId}/events/${selectedId}`, token)
                .then(setDetail)
                .catch(() => undefined);
            }
          }}
          onSelectEvent={(eventId) => {
            setFollow(false);
            setSelectedId(eventId);
          }}
        />
      )}

      <Dialog open={composerOpen} onOpenChange={setComposerOpen}>
        <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Send a custom request</DialogTitle>
            <DialogDescription>
              Send a request into this endpoint and capture it in the inbox. POST is selected by default.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => void sendCustomRequest(event)}>
            <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-3">
              <Field label="Method">
                <Select value={requestMethod} onValueChange={(value) => setRequestMethod(value ?? "POST")}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["POST", "GET", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].map((value) => (
                      <SelectItem key={value} value={value}>{value}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Path suffix (optional)">
                <Input value={requestPath} placeholder="orders/created" onChange={(e) => setRequestPath(e.target.value)} />
              </Field>
            </div>
            <Field label="Headers (one per line)">
              <Textarea value={requestHeaders} onChange={(e) => setRequestHeaders(e.target.value)} className="min-h-20 font-mono text-xs" />
            </Field>
            <Field label="Body">
              <Textarea
                value={requestBody}
                onChange={(e) => setRequestBody(e.target.value)}
                disabled={requestMethod === "GET" || requestMethod === "HEAD"}
                className="min-h-36 font-mono text-xs"
              />
            </Field>
            {requestError && <p className="text-sm text-destructive">{requestError}</p>}
            <div className="flex justify-end">
              <Button type="submit" disabled={sendingRequest}>
                {sendingRequest ? "Sending…" : `Send ${requestMethod}`}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SchedulesDialog({
  open,
  onOpenChange,
  endpointId,
  token,
  onChanged,
  onSelectEvent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpointId: string;
  token: string | null;
  onChanged: () => void;
  onSelectEvent: (eventId: string) => void;
}) {
  const [schedules, setSchedules] = useState<ReplayScheduleView[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<{ schedules: ReplayScheduleView[] }>(`/api/endpoints/${endpointId}/schedules`, token);
      setSchedules(data.schedules);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load scheduled retries.");
    }
  }, [endpointId, token]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  async function act(scheduleId: string, action: "retry" | "stop") {
    setBusyId(scheduleId);
    setError("");
    try {
      await api(`/api/endpoints/${endpointId}/schedules/${scheduleId}/${action}`, token, { method: "POST" });
      await load();
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action failed.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Scheduled retries</DialogTitle>
          <DialogDescription>
            Automatic retry jobs for failed replays on this endpoint. You can run an immediate manual retry or stop pending schedules.
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {schedules.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No scheduled retries yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {schedules.map((schedule) => {
              const canStop = schedule.status === "pending" || schedule.status === "running";
              const canRetry =
                schedule.status === "pending" || schedule.status === "stopped" || schedule.status === "exhausted";
              return (
                <li key={schedule.id} className="space-y-1.5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium capitalize">{schedule.status}</span>
                      <span className="font-mono">
                        {schedule.attemptCount} / {schedule.maxAttempts} attempts
                      </span>
                      <span className="text-muted-foreground">
                        {schedule.backoffStrategy === "fixed"
                          ? `fixed ${schedule.initialDelaySeconds}s`
                          : `exponential ${schedule.initialDelaySeconds}s–${schedule.maxDelaySeconds}s`}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          onSelectEvent(schedule.eventId);
                          onOpenChange(false);
                        }}
                      >
                        View request
                      </Button>
                      {canRetry && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={busyId === schedule.id}
                          onClick={() => void act(schedule.id, "retry")}
                        >
                          Retry now
                        </Button>
                      )}
                      {canStop && (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={busyId === schedule.id}
                          onClick={() => void act(schedule.id, "stop")}
                        >
                          Stop
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {schedule.method} {schedule.targetUrl}
                  </p>
                  {schedule.nextRunAt && schedule.status === "pending" && (
                    <p className="text-xs text-warn" title={formatAbsolute(schedule.nextRunAt)}>
                      Next attempt <RelativeTime iso={schedule.nextRunAt} />
                    </p>
                  )}
                  {schedule.lastError && schedule.status !== "succeeded" && (
                    <p className="text-xs text-destructive">{schedule.lastError}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next ?? value)}
      items={Object.fromEntries(options.map((option) => [option.value, option.label]))}
    >
      <SelectTrigger className="w-full max-w-full min-w-0 overflow-hidden">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function SignatureDot({ status }: { status: "valid" | "invalid" | null }) {
  if (status === "valid") return <span className="text-good">Valid</span>;
  if (status === "invalid") return <span className="text-destructive">Invalid</span>;
  return <span>Unchecked</span>;
}

function methodClass(method: string): string {
  if (method === "GET") return "text-violet-700";
  if (method === "POST") return "text-primary";
  if (method === "DELETE") return "text-destructive";
  if (method === "PUT" || method === "PATCH") return "text-warn";
  return "text-muted-foreground";
}

function Shell() {
  return <div className="grid h-dvh place-items-center text-sm text-muted-foreground">Opening inbox…</div>;
}

function Locked({
  endpointId,
  value,
  error,
  onChange,
  onSubmit,
}: {
  endpointId: string;
  value: string;
  error: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <div className="grid min-h-dvh place-items-center px-5">
      <form
        className="w-full max-w-md rounded-2xl border bg-card p-5"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Mark className="size-8" />
        <h1 className="mt-4 font-display text-3xl">This inbox is locked</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Paste the owner token for <span className="font-mono">{endpointId}</span>. It was shown once, in the browser
          that created the endpoint.
        </p>
        <Input className="mt-4" type="password" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Owner token" />
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        <Button className="mt-4" type="submit">
          Unlock
        </Button>
        <p className="mt-4 text-sm">
          <Link href="/" className="text-muted-foreground underline-offset-4 hover:underline">
            Back home
          </Link>
        </p>
      </form>
    </div>
  );
}

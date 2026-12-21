"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRightLeft, BarChart3, Bell, Check, CheckCheck, Plus, RotateCw, Search, ShieldAlert, Users } from "lucide-react";
import { AccountHeader } from "@/components/account-header";
import { CopyButton } from "@/components/copy-button";
import { RelativeTime } from "@/components/relative-time";
import { AnalyticsDialog } from "@/components/inbox/analytics-dialog";
import { TransferEndpointDialog } from "@/components/transfer-dialog";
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
import { api, ApiError } from "@/lib/client/api";
import { loadEndpoints } from "@/lib/client/storage";
import type {
  AlertView,
  EndpointView,
  WorkspaceInviteView,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceSummaryView,
} from "@/lib/types";

type Me = { user: { id: string; email: string; name: string | null } | null };

export function DashboardPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointView[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummaryView[]>([]);
  const [pendingInvites, setPendingInvites] = useState<WorkspaceInviteView[]>([]);
  const [scope, setScope] = useState<string>(() => params.get("workspace") || "all");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [claimNote, setClaimNote] = useState("");
  const [ready, setReady] = useState(false);

  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [teamOpen, setTeamOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState<EndpointView | null>(null);
  const [analyticsTarget, setAnalyticsTarget] = useState<EndpointView | null>(null);
  const [search, setSearch] = useState("");

  const [alertsOpen, setAlertsOpen] = useState(false);
  const [globalAlerts, setGlobalAlerts] = useState<AlertView[]>([]);
  const [unacknowledgedCount, setUnacknowledgedCount] = useState(0);

  const loadAll = useCallback(async () => {
    const [endpointRes, wsRes, alertRes] = await Promise.all([
      api<{ endpoints: EndpointView[] }>("/api/endpoints", null),
      api<{ workspaces: WorkspaceSummaryView[]; pendingInvites: WorkspaceInviteView[] }>("/api/workspaces", null),
      api<{ alerts: AlertView[]; unacknowledgedCount: number }>("/api/alerts", null),
    ]);
    setEndpoints(endpointRes.endpoints);
    setWorkspaces(wsRes.workspaces);
    setPendingInvites(wsRes.pendingInvites);
    setGlobalAlerts(alertRes.alerts);
    setUnacknowledgedCount(alertRes.unacknowledgedCount);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const me = await api<Me>("/api/auth/me", null);
        if (cancelled) return;
        if (!me.user) {
          router.replace("/signin");
          return;
        }
        setUserId(me.user.id);
        setEmail(me.user.email);
        await loadAll();
        if (!cancelled) setReady(true);
      } catch (caught) {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.status === 401) router.replace("/signin");
        else setError(caught instanceof Error ? caught.message : "Could not load endpoints.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAll, router]);

  useEffect(() => {
    const wsParam = params.get("workspace");
    if (wsParam) setScope(wsParam);
  }, [params]);

  useEffect(() => {
    if (!ready || params.get("claim") !== "1") return;
    const local = loadEndpoints();
    if (local.length === 0) return;
    void (async () => {
      let claimed = 0;
      for (const item of local) {
        try {
          await api("/api/auth/claim", null, {
            method: "POST",
            body: JSON.stringify({ endpointId: item.id, ownerToken: item.token }),
          });
          claimed += 1;
        } catch {
          // Already claimed, or the token does not match.
        }
      }
      if (claimed > 0) {
        setClaimNote(`Added ${claimed} temporary endpoint${claimed === 1 ? "" : "s"} to this account.`);
        await loadAll();
      }
    })();
  }, [loadAll, params, ready]);

  const activeWorkspace = useMemo(
    () => workspaces.find((ws) => ws.id === scope) ?? null,
    [scope, workspaces],
  );

  const visibleEndpoints = useMemo(() => {
    const scoped =
      scope === "all"
        ? endpoints
        : scope === "personal"
          ? endpoints.filter((ep) => !ep.workspaceId)
          : endpoints.filter((ep) => ep.workspaceId === scope);
    const q = search.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter(
      (ep) =>
        ep.name.toLowerCase().includes(q) ||
        ep.id.toLowerCase().includes(q) ||
        (ep.workspaceName?.toLowerCase().includes(q) ?? false),
    );
  }, [endpoints, scope, search]);

  const overviewTotals = useMemo(() => {
    let events = 0;
    let openAlerts = 0;
    let activeRetries = 0;
    for (const ep of visibleEndpoints) {
      events += ep.stats?.eventCount ?? 0;
      openAlerts += ep.stats?.unacknowledgedAlertCount ?? 0;
      activeRetries += ep.stats?.activeRetryCount ?? 0;
    }
    return { events, openAlerts, activeRetries };
  }, [visibleEndpoints]);

  const canCreateInScope = !activeWorkspace || activeWorkspace.role !== "viewer";

  async function createEndpoint() {
    setError("");
    try {
      const created = await api<EndpointView & { token: string }>("/api/endpoints", null, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim() || undefined,
          ...(activeWorkspace ? { workspaceId: activeWorkspace.id } : {}),
        }),
      });
      setName("");
      setEndpoints((current) => [created, ...current]);
      if (activeWorkspace) {
        setWorkspaces((current) =>
          current.map((ws) => (ws.id === activeWorkspace.id ? { ...ws, endpointCount: ws.endpointCount + 1 } : ws)),
        );
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create an endpoint.");
    }
  }

  async function createWorkspace() {
    setError("");
    try {
      const res = await api<{ workspace: WorkspaceSummaryView }>("/api/workspaces", null, {
        method: "POST",
        body: JSON.stringify({ name: newWsName }),
      });
      setNewWsName("");
      setNewWsOpen(false);
      setWorkspaces((current) => [res.workspace, ...current]);
      setScope(res.workspace.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create workspace.");
    }
  }

  async function respondPendingInvite(inviteId: string, action: "accept" | "decline") {
    setError("");
    try {
      await api(`/api/invites/pending/${inviteId}/${action}`, null, { method: "POST" });
      await loadAll();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Could not ${action} invite.`);
    }
  }

  async function rename(endpoint: EndpointView, next: string) {
    setError("");
    try {
      const saved = await api<EndpointView>(`/api/endpoints/${endpoint.id}`, null, {
        method: "PATCH",
        body: JSON.stringify({ name: next }),
      });
      setEndpoints((current) => current.map((item) => (item.id === endpoint.id ? saved : item)));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not rename endpoint.");
    }
  }

  async function remove(endpoint: EndpointView) {
    if (!window.confirm(`Delete ${endpoint.name}? Captured requests go with it.`)) return;
    setError("");
    try {
      await api(`/api/endpoints/${endpoint.id}`, null, { method: "DELETE" });
      setEndpoints((current) => current.filter((item) => item.id !== endpoint.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete endpoint.");
    }
  }

  return (
    <div className="min-h-dvh">
      <AccountHeader email={email} />
      <main className="mx-auto max-w-5xl px-5 pb-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl">Endpoints</h1>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              Manage your personal inboxes and shared team workspaces.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setAlertsOpen(true)} className="relative">
              <Bell />
              Alerts
              {unacknowledgedCount > 0 && (
                <span className="rounded-full bg-destructive px-1.5 py-0.5 font-mono text-[10px] leading-none text-destructive-foreground">
                  {unacknowledgedCount > 99 ? "99+" : unacknowledgedCount}
                </span>
              )}
            </Button>
            <Button type="button" variant="outline" onClick={() => setNewWsOpen(true)}>
              <Plus /> New workspace
            </Button>
          </div>
        </div>

        {claimNote && <p className="mt-4 text-sm text-good">{claimNote}</p>}

        {pendingInvites.length > 0 && (
          <section className="mt-6 rounded-2xl border border-primary/40 bg-card p-4">
            <h2 className="text-sm font-medium">Pending workspace invites</h2>
            <ul className="mt-3 divide-y">
              {pendingInvites.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                  <div>
                    <span className="font-medium">{invite.workspaceName}</span>{" "}
                    <span className="text-muted-foreground">
                      as <span className="capitalize">{invite.role}</span>
                      {invite.invitedByEmail ? ` · from ${invite.invitedByEmail}` : ""}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void respondPendingInvite(invite.id, "accept")}>
                      Accept
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void respondPendingInvite(invite.id, "decline")}>
                      Decline
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={scope === "all" ? "default" : "outline"}
              onClick={() => setScope("all")}
            >
              All ({endpoints.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={scope === "personal" ? "default" : "outline"}
              onClick={() => setScope("personal")}
            >
              Personal ({endpoints.filter((e) => !e.workspaceId).length})
            </Button>
            {workspaces.map((ws) => (
              <Button
                key={ws.id}
                type="button"
                size="sm"
                variant={scope === ws.id ? "default" : "outline"}
                onClick={() => setScope(ws.id)}
              >
                {ws.name}
                <span className="ml-1 opacity-70 capitalize">({ws.role})</span>
              </Button>
            ))}
          </div>

          {activeWorkspace && (
            <Button type="button" size="sm" variant="outline" onClick={() => setTeamOpen(true)}>
              <Users /> Manage team ({activeWorkspace.memberCount})
            </Button>
          )}
        </div>

        {canCreateInScope ? (
          <form
            className="mt-6 flex flex-wrap gap-2 rounded-xl border bg-card p-4 shadow-xs"
            onSubmit={(event) => {
              event.preventDefault();
              void createEndpoint();
            }}
          >
            <Label className="sr-only" htmlFor="new-endpoint">
              Name
            </Label>
            <Input
              id="new-endpoint"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={activeWorkspace ? `New endpoint in ${activeWorkspace.name}` : "Stripe staging"}
              className="h-10 flex-1 basis-48"
            />
            <Button className="h-10 px-4 max-sm:w-full" type="submit"><Plus /> Create endpoint</Button>
          </form>
        ) : (
          <p className="mt-6 text-sm text-muted-foreground">
            You have viewer access in <span className="font-medium text-foreground">{activeWorkspace?.name}</span>.
          </p>
        )}

        <div className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search endpoints by name, ID, or workspace"
              placeholder="Search endpoints…"
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>
              <strong className="font-mono text-foreground">{visibleEndpoints.length}</strong> {visibleEndpoints.length === 1 ? "endpoint" : "endpoints"}
            </span>
            <span>
              <strong className="font-mono text-foreground">{overviewTotals.events}</strong> captured {overviewTotals.events === 1 ? "event" : "events"}
            </span>
            <span>
              <strong className={`font-mono ${overviewTotals.openAlerts > 0 ? "text-destructive" : "text-foreground"}`}>
                {overviewTotals.openAlerts}
              </strong>{" "}
              open {overviewTotals.openAlerts === 1 ? "alert" : "alerts"}
            </span>
            <span>
              <strong className={`font-mono ${overviewTotals.activeRetries > 0 ? "text-warn" : "text-foreground"}`}>
                {overviewTotals.activeRetries}
              </strong>{" "}
              active {overviewTotals.activeRetries === 1 ? "retry" : "retries"}
            </span>
          </div>
        </div>

        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

        <ul className="mt-4 divide-y overflow-hidden rounded-xl border shadow-xs">
          {ready && visibleEndpoints.length === 0 && (
            <li className="bg-card px-4 py-6 text-sm text-muted-foreground">No endpoints in this view yet.</li>
          )}
          {visibleEndpoints.map((endpoint) => (
            <EndpointRow
              key={endpoint.id}
              endpoint={endpoint}
              onRename={rename}
              onDelete={remove}
              onAnalytics={() => setAnalyticsTarget(endpoint)}
              onTransfer={() => setTransferTarget(endpoint)}
            />
          ))}
        </ul>
      </main>

      <Dialog open={newWsOpen} onOpenChange={setNewWsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New team workspace</DialogTitle>
            <DialogDescription>
              Share endpoints with teammates using Owner, Admin, Member, or Viewer roles.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void createWorkspace();
            }}
          >
            <Label htmlFor="ws-name">Workspace name</Label>
            <Input
              id="ws-name"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="Payments Platform"
              maxLength={80}
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNewWsOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create workspace</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {activeWorkspace && userId && (
        <WorkspaceTeamDialog
          open={teamOpen}
          onOpenChange={setTeamOpen}
          workspace={activeWorkspace}
          currentUserId={userId}
          onChanged={async (deleted) => {
            if (deleted) setScope("all");
            await loadAll();
          }}
        />
      )}

      {transferTarget && (
        <TransferEndpointDialog
          open={Boolean(transferTarget)}
          onOpenChange={(open) => !open && setTransferTarget(null)}
          endpoint={transferTarget}
          token={null}
          workspaces={workspaces}
          onTransferred={() => {
            void loadAll();
          }}
        />
      )}

      {analyticsTarget && (
        <AnalyticsDialog
          open={Boolean(analyticsTarget)}
          onOpenChange={(open) => !open && setAnalyticsTarget(null)}
          endpointId={analyticsTarget.id}
          token={null}
        />
      )}

      <GlobalAlertsDialog
        open={alertsOpen}
        onOpenChange={setAlertsOpen}
        alerts={globalAlerts}
        unacknowledgedCount={unacknowledgedCount}
        onUpdated={(alerts, count) => {
          setGlobalAlerts(alerts);
          setUnacknowledgedCount(count);
        }}
      />
    </div>
  );
}

function EndpointRow({
  endpoint,
  onRename,
  onDelete,
  onAnalytics,
  onTransfer,
}: {
  endpoint: EndpointView;
  onRename: (endpoint: EndpointView, name: string) => Promise<void>;
  onDelete: (endpoint: EndpointView) => Promise<void>;
  onAnalytics: () => void;
  onTransfer: () => void;
}) {
  const [name, setName] = useState(endpoint.name);
  const url = typeof window === "undefined" ? endpoint.hookPath : `${window.location.origin}${endpoint.hookPath}`;
  const canManage = endpoint.role === "owner" || endpoint.role === "admin";
  const isOwner = endpoint.role === "owner";
  const stats = endpoint.stats;

  useEffect(() => {
    setName(endpoint.name);
  }, [endpoint.name]);

  return (
    <li className="grid gap-3 bg-card px-4 py-4 lg:grid-cols-[1fr_auto] lg:items-center">
      <div className="min-w-0">
        {canManage ? (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void onRename(endpoint, name);
            }}
          >
            <Input aria-label="Endpoint name" value={name} onChange={(e) => setName(e.target.value)} className="h-7 max-w-xs flex-1" />
            <Button type="submit" variant="outline" size="sm">
              Rename
            </Button>
          </form>
        ) : (
          <p className="font-medium">{endpoint.name}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="truncate font-mono text-xs text-muted-foreground">{url}</p>
          <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
            {endpoint.workspaceName ? `${endpoint.workspaceName} · ${endpoint.role}` : "Personal"}
          </span>
          {endpoint.signingProvider && (
            <span className="rounded-full border px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {endpoint.signingProvider}
            </span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>
            <span className="font-mono text-foreground">{stats?.eventCount ?? 0}</span> {stats?.eventCount === 1 ? "event" : "events"}
          </span>
          <span>
            {stats?.lastEventAt ? (
              <>
                Last delivery <RelativeTime iso={stats.lastEventAt} />
              </>
            ) : (
              "No deliveries yet"
            )}
          </span>
          {(stats?.failedVerificationCount ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 text-destructive">
              <ShieldAlert className="size-3.5" />
              {stats?.failedVerificationCount} invalid sig{stats?.failedVerificationCount === 1 ? "" : "s"}
            </span>
          )}
          {(stats?.unacknowledgedAlertCount ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] text-destructive">
              <Bell className="size-3" />
              {stats?.unacknowledgedAlertCount} open alert{stats?.unacknowledgedAlertCount === 1 ? "" : "s"}
            </span>
          )}
          {(stats?.activeRetryCount ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 px-2 py-0.5 text-[11px] text-warn">
              <RotateCw className="size-3" />
              {stats?.activeRetryCount} retrying
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={url} label="Copy URL" />
        <Button variant="outline" size="sm" onClick={onAnalytics}>
          <BarChart3 className="size-3.5" />
          Analytics
        </Button>
        <Link
          href={`/inbox/${endpoint.id}`}
          className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground hover:bg-blue-700"
        >
          Open
        </Link>
        {isOwner && (
          <Button variant="outline" size="sm" onClick={onTransfer}>
            <ArrowRightLeft className="size-3.5" />
            Transfer
          </Button>
        )}
        {isOwner && (
          <Button variant="destructive" size="sm" onClick={() => void onDelete(endpoint)}>
            Delete
          </Button>
        )}
      </div>
    </li>
  );
}

function WorkspaceTeamDialog({
  open,
  onOpenChange,
  workspace,
  currentUserId,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: WorkspaceSummaryView;
  currentUserId: string;
  onChanged: (deletedWorkspace?: boolean) => Promise<void>;
}) {
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [invites, setInvites] = useState<WorkspaceInviteView[]>([]);
  const [wsName, setWsName] = useState(workspace.name);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "member" | "viewer">("member");
  const [freshInviteUrl, setFreshInviteUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const canAdmin = workspace.role === "owner" || workspace.role === "admin";
  const isOwner = workspace.role === "owner";

  const loadDetail = useCallback(async () => {
    try {
      const res = await api<{
        workspace: { id: string; name: string; role: WorkspaceRole };
        members: WorkspaceMemberView[];
        invites: WorkspaceInviteView[];
      }>(`/api/workspaces/${workspace.id}`, null);
      setMembers(res.members);
      setInvites(res.invites);
      setWsName(res.workspace.name);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load team.");
    }
  }, [workspace.id]);

  useEffect(() => {
    if (open) {
      setFreshInviteUrl("");
      void loadDetail();
    }
  }, [open, loadDetail]);

  async function renameWorkspace() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/workspaces/${workspace.id}`, null, {
        method: "PATCH",
        body: JSON.stringify({ name: wsName }),
      });
      await loadDetail();
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not rename workspace.");
    } finally {
      setBusy(false);
    }
  }

  async function createInvite() {
    setBusy(true);
    setError("");
    setFreshInviteUrl("");
    try {
      const res = await api<{ invitePath: string }>(`/api/workspaces/${workspace.id}/invites`, null, {
        method: "POST",
        body: JSON.stringify({
          email: inviteEmail.trim() || undefined,
          role: inviteRole,
        }),
      });
      setInviteEmail("");
      setFreshInviteUrl(`${window.location.origin}${res.invitePath}`);
      await loadDetail();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create invite.");
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(userId: string, role: WorkspaceRole) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/workspaces/${workspace.id}/members/${userId}`, null, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      await loadDetail();
      await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update member role.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(userId: string, self: boolean) {
    if (!window.confirm(self ? "Leave this workspace?" : "Remove this member from the workspace?")) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/workspaces/${workspace.id}/members/${userId}`, null, { method: "DELETE" });
      if (self) {
        onOpenChange(false);
        await onChanged(true);
      } else {
        await loadDetail();
        await onChanged();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove member.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(inviteId: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/workspaces/${workspace.id}/invites/${inviteId}`, null, { method: "DELETE" });
      await loadDetail();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not revoke invite.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteWorkspace() {
    if (!window.confirm(`Delete workspace "${workspace.name}" and all endpoints inside it?`)) return;
    setBusy(true);
    try {
      await api(`/api/workspaces/${workspace.id}`, null, { method: "DELETE" });
      onOpenChange(false);
      await onChanged(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete workspace.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{workspace.name} · Team</DialogTitle>
          <DialogDescription>Manage members, roles, and pending invites for this workspace.</DialogDescription>
        </DialogHeader>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {canAdmin && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void renameWorkspace();
            }}
          >
            <Input value={wsName} onChange={(e) => setWsName(e.target.value)} className="max-w-xs" maxLength={80} />
            <Button type="submit" variant="outline" size="sm" disabled={busy}>
              Rename workspace
            </Button>
          </form>
        )}

        {canAdmin && (
          <section className="space-y-3 rounded-xl border bg-background/40 p-3">
            <h3 className="text-sm font-medium">Invite teammate</h3>
            <form
              className="grid gap-2 sm:grid-cols-[1fr_120px_auto]"
              onSubmit={(event) => {
                event.preventDefault();
                void createInvite();
              }}
            >
              <Input
                type="email"
                value={inviteEmail}
                placeholder="Optional email (leave blank for link)"
                onChange={(e) => setInviteEmail(e.target.value)}
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "admin" | "member" | "viewer")}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              >
                <option value="admin">Admin</option>
                <option value="member">Member</option>
                <option value="viewer">Viewer</option>
              </select>
              <Button type="submit" disabled={busy}>
                Invite
              </Button>
            </form>
            {freshInviteUrl && (
              <div className="rounded-lg border bg-background p-3">
                <p className="text-xs text-muted-foreground">Shareable invite link (shown once)</p>
                <p className="mt-1 font-mono text-xs break-all">{freshInviteUrl}</p>
                <CopyButton className="mt-2" value={freshInviteUrl} label="Copy invite link" />
              </div>
            )}
          </section>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Members ({members.length})</h3>
          <ul className="divide-y rounded-xl border">
            {members.map((member) => {
              const isSelf = member.userId === currentUserId;
              const canEditRole =
                canAdmin && !isSelf && (isOwner || (member.role !== "owner" && member.role !== "admin"));
              const canRemove =
                isSelf || (canAdmin && (isOwner || (member.role !== "owner" && member.role !== "admin")));
              return (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {member.email} {isSelf && <span className="text-xs text-muted-foreground">(you)</span>}
                    </p>
                    {member.name && <p className="text-xs text-muted-foreground">{member.name}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    {canEditRole ? (
                      <select
                        value={member.role}
                        disabled={busy}
                        onChange={(e) => void changeRole(member.userId, e.target.value as WorkspaceRole)}
                        className="h-8 rounded-md border bg-background px-2 text-xs capitalize"
                      >
                        {isOwner && <option value="owner">Owner</option>}
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    ) : (
                      <span className="rounded-full border px-2 py-0.5 text-xs capitalize">{member.role}</span>
                    )}
                    {canRemove && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void removeMember(member.userId, isSelf)}
                      >
                        {isSelf ? "Leave" : "Remove"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {canAdmin && invites.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Pending invites ({invites.length})</h3>
            <ul className="divide-y rounded-xl border">
              {invites.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium">{invite.email || "Shareable invite link"}</p>
                    <p className="text-xs text-muted-foreground capitalize">
                      Role: {invite.role} · Expires <RelativeTime iso={invite.expiresAt} />
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void revokeInvite(invite.id)}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {isOwner && (
          <div className="border-t pt-3">
            <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => void deleteWorkspace()}>
              Delete workspace
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function GlobalAlertsDialog({
  open,
  onOpenChange,
  alerts,
  unacknowledgedCount,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alerts: AlertView[];
  unacknowledgedCount: number;
  onUpdated: (alerts: AlertView[], unacknowledgedCount: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function acknowledge(alertIds?: string[]) {
    setBusy(true);
    setError("");
    try {
      await api<{ updated: number }>("/api/alerts/acknowledge", null, {
        method: "POST",
        body: JSON.stringify(alertIds ? { alertIds } : { all: true }),
      });
      const fresh = await api<{ alerts: AlertView[]; unacknowledgedCount: number }>("/api/alerts", null);
      onUpdated(fresh.alerts, fresh.unacknowledgedCount);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not acknowledge alerts.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="size-4" /> All alerts
          </DialogTitle>
          <DialogDescription>
            Recent alerts across your personal and workspace endpoints ({unacknowledgedCount} unacknowledged).
          </DialogDescription>
        </DialogHeader>

        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || unacknowledgedCount === 0}
            onClick={() => void acknowledge()}
          >
            <CheckCheck /> Acknowledge all
          </Button>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {alerts.length === 0 ? (
          <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">No alerts yet.</div>
        ) : (
          <div className="grid max-h-[55dvh] gap-2 overflow-auto">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className={`rounded-lg border p-3 ${alert.acknowledgedAt ? "opacity-75" : "bg-muted/50"}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{alert.title}</p>
                      {alert.endpointName && (
                        <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
                          {alert.endpointName}
                        </span>
                      )}
                      {alert.acknowledgedAt && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-0.5 text-[11px] text-good">
                          <Check className="size-3" /> Acknowledged
                        </span>
                      )}
                    </div>
                    <p className="mt-1 break-words text-sm text-muted-foreground">{alert.message}</p>
                  </div>
                  <time className="shrink-0 text-xs text-muted-foreground">
                    <RelativeTime iso={alert.createdAt} />
                  </time>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link
                    href={`/inbox/${alert.endpointId}`}
                    className="inline-flex h-7 items-center rounded-lg border px-2.5 text-xs hover:bg-muted"
                  >
                    Open inbox
                  </Link>
                  {!alert.acknowledgedAt && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      disabled={busy}
                      onClick={() => void acknowledge([alert.id])}
                    >
                      Acknowledge
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

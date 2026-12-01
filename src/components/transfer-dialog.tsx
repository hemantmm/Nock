"use client";

import { useEffect, useState } from "react";
import { CopyButton } from "@/components/copy-button";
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
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/client/api";
import type { EndpointView, WorkspaceSummaryView } from "@/lib/types";

export function TransferEndpointDialog({
  open,
  onOpenChange,
  endpoint,
  token,
  workspaces: providedWorkspaces,
  onTransferred,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: EndpointView;
  token: string | null;
  workspaces?: WorkspaceSummaryView[];
  onTransferred: (updated: EndpointView, newOwnerToken?: string) => void;
}) {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummaryView[]>(providedWorkspaces ?? []);
  const [mode, setMode] = useState<"workspace" | "personal" | "user">(
    endpoint.workspaceId ? "personal" : "workspace",
  );
  const [targetWorkspaceId, setTargetWorkspaceId] = useState("");
  const [targetEmail, setTargetEmail] = useState("");
  const [rotateOwnerToken, setRotateOwnerToken] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const eligibleWorkspaces = workspaces.filter(
    (ws) => ws.id !== endpoint.workspaceId && (ws.role === "owner" || ws.role === "admin"),
  );

  useEffect(() => {
    if (!open) return;
    setError("");
    setNewToken(null);
    setTargetEmail("");
    setRotateOwnerToken(false);
    setMode(endpoint.workspaceId ? "personal" : "workspace");
    if (providedWorkspaces) {
      setWorkspaces(providedWorkspaces);
      const first = providedWorkspaces.find(
        (ws) => ws.id !== endpoint.workspaceId && (ws.role === "owner" || ws.role === "admin"),
      );
      setTargetWorkspaceId(first?.id ?? "");
      return;
    }
    void api<{ workspaces: WorkspaceSummaryView[] }>("/api/workspaces", token)
      .then((res) => {
        setWorkspaces(res.workspaces);
        const first = res.workspaces.find(
          (ws) => ws.id !== endpoint.workspaceId && (ws.role === "owner" || ws.role === "admin"),
        );
        setTargetWorkspaceId(first?.id ?? "");
      })
      .catch(() => {
        setWorkspaces([]);
      });
  }, [open, endpoint.workspaceId, providedWorkspaces, token]);

  async function submit() {
    setPending(true);
    setError("");
    try {
      const payload: Record<string, unknown> = { rotateOwnerToken };
      if (mode === "workspace") {
        if (!targetWorkspaceId) {
          setError("Select a target workspace.");
          setPending(false);
          return;
        }
        payload.targetWorkspaceId = targetWorkspaceId;
      } else if (mode === "personal") {
        payload.targetWorkspaceId = null;
      } else {
        if (!targetEmail.trim()) {
          setError("Enter the recipient's email address.");
          setPending(false);
          return;
        }
        payload.targetEmail = targetEmail.trim();
      }
      const res = await api<{ endpoint: EndpointView; token?: string }>(
        `/api/endpoints/${endpoint.id}/transfer`,
        token,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      onTransferred(res.endpoint, res.token);
      if (res.token) {
        setNewToken(res.token);
      } else {
        onOpenChange(false);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not transfer endpoint.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Transfer endpoint</DialogTitle>
          <DialogDescription>
            Move <span className="font-medium text-foreground">{endpoint.name}</span> to a team workspace, back to your
            personal endpoints, or to another HookTrace account.
          </DialogDescription>
        </DialogHeader>

        {newToken ? (
          <div className="space-y-3">
            <p className="text-sm text-good">Endpoint transferred and owner token rotated.</p>
            <div className="rounded-lg border bg-background p-3">
              <p className="text-xs text-muted-foreground">New owner token (shown once)</p>
              <p className="mt-1 font-mono text-xs break-all">{newToken}</p>
              <CopyButton className="mt-2" value={newToken} label="Copy token" />
            </div>
            <div className="flex justify-end">
              <Button type="button" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === "workspace" ? "default" : "outline"}
                onClick={() => setMode("workspace")}
              >
                To workspace
              </Button>
              {endpoint.workspaceId && (
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "personal" ? "default" : "outline"}
                  onClick={() => setMode("personal")}
                >
                  To personal
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant={mode === "user" ? "default" : "outline"}
                onClick={() => setMode("user")}
              >
                To user email
              </Button>
            </div>

            {mode === "workspace" && (
              <div className="grid gap-1.5">
                <Label>Target workspace (Admin or Owner access required)</Label>
                {eligibleWorkspaces.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No other workspaces available where you are an admin or owner. Create one from the dashboard first.
                  </p>
                ) : (
                  <select
                    value={targetWorkspaceId}
                    onChange={(e) => setTargetWorkspaceId(e.target.value)}
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                  >
                    {eligibleWorkspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name} ({ws.role})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {mode === "personal" && (
              <p className="text-sm text-muted-foreground">
                This removes the endpoint from <span className="font-medium text-foreground">{endpoint.workspaceName}</span>{" "}
                and assigns personal ownership to your account.
              </p>
            )}

            {mode === "user" && (
              <div className="grid gap-1.5">
                <Label htmlFor="transfer-email">Recipient account email</Label>
                <Input
                  id="transfer-email"
                  type="email"
                  value={targetEmail}
                  placeholder="teammate@example.com"
                  onChange={(e) => setTargetEmail(e.target.value)}
                />
              </div>
            )}

            <label className="flex items-center justify-between gap-3 rounded-lg border bg-background/50 px-3 py-2 text-sm">
              <span>Rotate owner bearer token</span>
              <Switch checked={rotateOwnerToken} onCheckedChange={setRotateOwnerToken} />
            </label>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={pending || (mode === "workspace" && eligibleWorkspaces.length === 0)}
                onClick={() => void submit()}
              >
                {pending ? "Transferring…" : "Transfer"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

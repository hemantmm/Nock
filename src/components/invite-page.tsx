"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import type { WorkspaceInviteView } from "@/lib/types";

type MeResponse = { user: { id: string; email: string; name: string | null } | null };

export function InvitePage({ token }: { token: string }) {
  const router = useRouter();
  const [invite, setInvite] = useState<WorkspaceInviteView | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [preview, me] = await Promise.all([
          api<{ invite: WorkspaceInviteView }>(`/api/invites/${encodeURIComponent(token)}/accept`, null),
          api<MeResponse>("/api/auth/me", null),
        ]);
        if (cancelled) return;
        setInvite(preview.invite);
        setUserEmail(me.user?.email ?? null);
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Could not load invite.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function accept() {
    setPending(true);
    setError("");
    try {
      const joined = await api<{ workspaceId: string }>(`/api/invites/${encodeURIComponent(token)}/accept`, null, {
        method: "POST",
      });
      router.push(`/dashboard?workspace=${encodeURIComponent(joined.workspaceId)}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not accept invite.");
    } finally {
      setPending(false);
    }
  }

  const nextPath = `/invite/${encodeURIComponent(token)}`;

  return (
    <div className="grid min-h-dvh place-items-center px-5">
      <div className="w-full max-w-md rounded-2xl border bg-card p-6">
        <Link href="/" className="flex items-center gap-2">
          <Mark className="size-8" />
          <span className="font-display text-xl">HookTrace</span>
        </Link>

        {loading ? (
          <p className="mt-6 text-sm text-muted-foreground">Loading invite…</p>
        ) : !invite ? (
          <div className="mt-6 space-y-4">
            <h1 className="font-display text-2xl">Invite unavailable</h1>
            <p className="text-sm text-destructive">{error || "This invite link is invalid or no longer exists."}</p>
            <Link href="/" className="inline-block text-sm text-muted-foreground underline-offset-4 hover:underline">
              Back home
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-primary">Workspace invite</p>
              <h1 className="mt-2 font-display text-3xl">{invite.workspaceName}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {invite.invitedByEmail ? `${invite.invitedByEmail} invited you` : "You were invited"} to join as{" "}
                <span className="font-medium text-foreground capitalize">{invite.role}</span>.
              </p>
              {invite.email && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Issued for <span className="font-mono">{invite.email}</span>
                </p>
              )}
            </div>

            {invite.status !== "pending" ? (
              <div className="rounded-lg border bg-background p-3 text-sm">
                This invite is <span className="font-medium capitalize">{invite.status}</span>.
              </div>
            ) : !userEmail ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">Sign in or create an account to accept this invite.</p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/signin?next=${encodeURIComponent(nextPath)}`}
                    className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    Sign in
                  </Link>
                  <Link
                    href={`/signup?next=${encodeURIComponent(nextPath)}`}
                    className="inline-flex h-9 items-center rounded-lg border px-4 text-sm font-medium hover:bg-muted"
                  >
                    Create account
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Signed in as <span className="font-mono">{userEmail}</span>
                </p>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={pending} onClick={() => void accept()}>
                    {pending ? "Joining…" : "Accept invite"}
                  </Button>
                  <Link
                    href="/dashboard"
                    className="inline-flex h-9 items-center rounded-lg border px-4 text-sm font-medium hover:bg-muted"
                  >
                    Go to dashboard
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

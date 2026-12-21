"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

export function AccountHeader({ email }: { email?: string | null }) {
  const router = useRouter();
  return (
    <header className="mx-auto mb-8 flex max-w-5xl flex-wrap items-center justify-between gap-4 border-b px-5 py-5">
      <Link href="/" className="flex items-center gap-2.5">
        <Mark className="size-8" />
        <span className="font-display text-xl tracking-tight">HookTrace</span>
      </Link>
      <nav className="flex min-w-0 flex-wrap items-center gap-3 text-sm sm:gap-5">
        <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
          Endpoints
        </Link>
        <Link href="/docs" className="text-muted-foreground hover:text-foreground">
          Docs
        </Link>
        <Link href="/settings" className="text-muted-foreground hover:text-foreground">
          Account
        </Link>
        {email && <span className="hidden max-w-58 truncate text-muted-foreground lg:inline">{email}</span>}
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void api("/api/auth/signout", null, { method: "POST" }).then(() => router.push("/"));
          }}
        >
          Sign out
        </Button>
      </nav>
    </header>
  );
}

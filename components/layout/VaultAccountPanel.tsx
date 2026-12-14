"use client";

import { SafeLink as Link } from "@/components/layout/SafeLink";
import { AccountActionsInline } from "@/components/layout/ShellUserButton";
import { LogIn, ShieldCheck, ShieldHalf, UserRoundPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type VaultMode = "user" | "local" | "anonymous";

interface VaultAccountPanelProps {
  clerkEnabled: boolean;
  mode: VaultMode;
  vaultOwnerId: string;
  /** True only when the server's Convex admin check said so; the Admin link is absent otherwise. */
  isAdmin?: boolean;
}

/** The way into the Admin Command Center. Rendered only for the admin, decided on the server. */
export function AdminMenuLink({
  className,
  surface = "card",
}: {
  className?: string;
  surface?: "card" | "rail";
}) {
  return (
    <Link
      href="/admin"
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-[4px] px-3 text-sm font-medium transition-colors",
        surface === "rail"
          ? "text-rail-foreground hover:bg-rail-raised"
          : "text-card-foreground hover:bg-muted",
        className,
      )}
    >
      <ShieldHalf className="h-4 w-4" aria-hidden="true" />
      Admin
    </Link>
  );
}

/** The signed-in rows at the foot of the menu. The name and email sit at its top. */
function SignedInAccountBody({ isAdmin = false }: { isAdmin?: boolean }) {
  return (
    <>
      {isAdmin ? <AdminMenuLink surface="rail" className="w-full gap-3 rounded-lg font-normal text-rail-muted hover:text-rail-foreground [&_svg]:size-5" /> : null}
      <AccountActionsInline />
    </>
  );
}

export function VaultAccountPanel({
  clerkEnabled,
  mode,
  vaultOwnerId,
  isAdmin = false,
}: VaultAccountPanelProps) {
  if (!clerkEnabled) {
    return (
      <div className="mt-3 rounded-lg border border-rail-border bg-rail-raised/60 text-rail-foreground p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="border-rail-border bg-transparent text-rail-foreground hover:bg-transparent">Local mode</Badge>
          <span className="text-xs text-rail-muted">No auth</span>
        </div>
        <p className="mt-3 text-sm font-medium text-rail-foreground">Local development vault</p>
        <p className="mt-1 text-sm text-rail-muted">
          Sign-in is turned off here, so everything stays in one workspace on this computer.
        </p>
        <div className="mt-3 rounded-md border border-rail-border bg-rail px-3 py-2">
          <p className="text-xs text-rail-muted">Vault owner</p>
          <p className="mt-1 truncate font-mono text-xs text-rail-muted">{vaultOwnerId}</p>
        </div>
      </div>
    );
  }

  if (mode === "user") {
    return <SignedInAccountBody isAdmin={isAdmin} />;
  }

  return (
    <div className="mt-3 rounded-lg border border-rail-border bg-rail-raised/60 p-3 text-rail-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="border-rail-border bg-transparent text-rail-foreground hover:bg-transparent">Guest vault</Badge>
        <span className="text-xs text-rail-muted">Signed out</span>
      </div>
      <p className="mt-3 text-sm font-medium text-rail-foreground">This browser is in its own temporary vault</p>
      <p className="mt-1 text-sm text-rail-muted">
        You are not signed in. Data here is separate from any account vault, which is why another user&apos;s people will not appear automatically.
      </p>
      <div className="mt-3 rounded-md border border-rail-border bg-rail px-3 py-2">
        <p className="text-xs text-rail-muted">Guest vault id</p>
        <p className="mt-1 truncate font-mono text-xs text-rail-muted">{vaultOwnerId}</p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button asChild size="sm" className="min-h-11">
          <Link href="/sign-in">
            <LogIn className="h-4 w-4" />
            Sign in
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="min-h-11 border-rail-border bg-transparent text-rail-foreground hover:bg-rail-raised">
          <Link href="/sign-up">
            <UserRoundPlus className="h-4 w-4" />
            Create account
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost" className="min-h-11 text-rail-muted hover:bg-rail-raised hover:text-rail-foreground">
          <Link href="/app/imports">
            <ShieldCheck className="h-4 w-4" />
            Import here instead
          </Link>
        </Button>
      </div>
    </div>
  );
}

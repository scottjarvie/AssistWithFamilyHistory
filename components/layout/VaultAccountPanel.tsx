"use client";

import { SafeLink as Link } from "@/components/layout/SafeLink";
import { UserButton, useUser } from "@clerk/nextjs";
import { HardDriveDownload, LogIn, ShieldCheck, ShieldHalf, UserRound, UserRoundPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AccountFeedback } from "@/components/layout/FamilyHistoryFeedback";

type VaultMode = "user" | "local" | "anonymous";

interface VaultAccountPanelProps {
  clerkEnabled: boolean;
  mode: VaultMode;
  vaultOwnerId: string;
  collapsed?: boolean;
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

function SignedInAccountBody({ collapsed = false, isAdmin = false }: { collapsed?: boolean; isAdmin?: boolean }) {
  const { user, isLoaded } = useUser();
  const displayName =
    user?.fullName ||
    user?.primaryEmailAddress?.emailAddress ||
    user?.username ||
    "Signed in account";

  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-1">
        <UserButton afterSignOutUrl="/" appearance={{ elements: { userButtonBox: "!shrink-0", userButtonTrigger: "!min-h-11 !min-w-11 !p-1.5" } }} />
        <AccountFeedback collapsed />
      </div>
    );
  }

  // GEN-82: removed the raw `vaultOwnerId` card (font-mono `user_…`) from the
  // signed-in branch — it was a debugging artifact leaked into production UX.
  // The top-right UserButton in AppTopBar is the primary sign-out affordance;
  // this sidebar card is the secondary one (the redundancy is intentional
  // because sidebar collapses on small screens, but the top bar stays).
  return (
    <div className="rounded-lg border border-rail-border bg-rail-raised/60 text-rail-foreground p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="border-rail-border bg-transparent text-rail-foreground hover:bg-transparent">
              Signed in
            </Badge>
            <span className="text-xs text-rail-muted">
              Private vault
            </span>
          </div>
          <p className="mt-3 line-clamp-2 break-words text-sm font-medium text-rail-foreground">
            {isLoaded ? displayName : "Loading account..."}
          </p>
          <p className="mt-1 text-sm text-rail-muted">
            This research vault is tied to your account.
          </p>
        </div>
        <UserButton afterSignOutUrl="/" appearance={{ elements: { userButtonBox: "!shrink-0", userButtonTrigger: "!min-h-11 !min-w-11 !p-1.5" } }} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <AccountFeedback />
        {isAdmin ? <AdminMenuLink surface="rail" /> : null}
      </div>
    </div>
  );
}

export function VaultAccountPanel({
  clerkEnabled,
  mode,
  vaultOwnerId,
  collapsed = false,
  isAdmin = false,
}: VaultAccountPanelProps) {
  if (!clerkEnabled) {
    return collapsed ? (
      <div className="flex justify-center text-rail-muted">
        <HardDriveDownload className="h-5 w-5" />
      </div>
    ) : (
      <div className="rounded-lg border border-rail-border bg-rail-raised/60 text-rail-foreground p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="border-rail-border bg-transparent text-rail-foreground hover:bg-transparent">Local mode</Badge>
          <span className="text-xs text-rail-muted">No auth</span>
        </div>
        <p className="mt-3 text-sm font-medium text-rail-foreground">Local development vault</p>
        <p className="mt-1 text-sm text-rail-muted">
          Clerk is not configured, so the app is using one local workspace on this machine.
        </p>
        <div className="mt-3 rounded-md border border-rail-border bg-rail px-3 py-2">
          <p className="text-xs text-rail-muted">Vault owner</p>
          <p className="mt-1 truncate font-mono text-xs text-rail-muted">{vaultOwnerId}</p>
        </div>
      </div>
    );
  }

  if (mode === "user") {
    return <SignedInAccountBody collapsed={collapsed} isAdmin={isAdmin} />;
  }

  if (collapsed) {
    return (
      <div className="flex justify-center text-gold">
        <UserRound className="h-5 w-5" />
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-rail-border bg-rail-raised/60 p-3 text-rail-foreground">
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
      <div className={cn("mt-3 flex flex-wrap gap-2", collapsed && "hidden")}>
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

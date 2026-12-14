"use client";

/**
 * Desktop top bar for the signed-in shell: Add to Queue, then the one
 * top-right menu (Taste Law 39). Phones use AppMobileNav, which ends with the
 * same menu.
 */

import { AppMenu } from "@/components/layout/AppSidebar";
import { AccountGlyph } from "@/components/layout/ShellUserButton";
import { ShellQuickCapture } from "@/components/layout/queueCapture/ShellQuickCapture";

interface AppTopBarProps {
  accountMode: "user" | "local" | "anonymous";
  vaultOwnerId: string;
  clerkEnabled: boolean;
  /** From the server's Convex admin check; the Admin link is absent for everyone else. */
  isAdmin?: boolean;
}

export function AppTopBar({ accountMode, vaultOwnerId, clerkEnabled, isAdmin = false }: AppTopBarProps) {
  return (
    <div className="sticky top-0 z-20 hidden h-14 items-center justify-end gap-2 border-b border-border bg-card/95 px-6 backdrop-blur md:flex">
      {accountMode === "user" ? <ShellQuickCapture variant="desktop" /> : null}
      <AppMenu accountMode={accountMode} vaultOwnerId={vaultOwnerId} clerkEnabled={clerkEnabled} isAdmin={isAdmin}>
        <button
          type="button"
          aria-label="Open app navigation"
          title="Menu and account"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border text-foreground hover:bg-muted"
        >
          <AccountGlyph signedIn={clerkEnabled && accountMode === "user"} />
        </button>
      </AppMenu>
    </div>
  );
}

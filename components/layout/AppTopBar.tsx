"use client";

/**
 * GEN-82: Desktop top bar for the authenticated app shell.
 *
 * Adds the conventional top-right user menu (Clerk `<UserButton>`) that the
 * sidebar-only layout was missing. Sits to the right of the sidebar on
 * desktop and is `md:hidden` on mobile, where the existing AppMobileNav
 * already exposes the account drawer.
 *
 * Intentionally minimal — this is "v1: avatar + sign-out menu in the
 * conventional location" per GEN-82. Breadcrumbs / search / org switcher
 * are not in scope.
 *
 * When Clerk isn't configured (local dev with no auth), the bar still
 * renders so the layout doesn't jump, but the right slot is empty.
 */

import { AdminMenuLink } from "@/components/layout/VaultAccountPanel";
import { ShellUserButton } from "@/components/layout/ShellUserButton";
import { ShellQuickCapture } from "@/components/layout/queueCapture/ShellQuickCapture";

interface AppTopBarProps {
  clerkEnabled: boolean;
  /** From the server's Convex admin check; the Admin link is absent for everyone else. */
  isAdmin?: boolean;
  /** Signed-in people get one-tap Add to Queue. */
  quickCapture?: boolean;
}

export function AppTopBar({ clerkEnabled, isAdmin = false, quickCapture = false }: AppTopBarProps) {
  return (
    <div className="sticky top-0 z-20 hidden h-14 items-center justify-end gap-2 border-b border-border bg-card/95 px-6 backdrop-blur md:flex">
      {quickCapture ? <ShellQuickCapture variant="desktop" /> : null}
      {clerkEnabled && isAdmin ? <AdminMenuLink /> : null}
      {clerkEnabled ? <ShellUserButton elements={{ userButtonTrigger: "!min-h-11 !min-w-11 !p-1.5" }} /> : null}
    </div>
  );
}

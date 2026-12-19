import "@/components/vault/heritage-media.css";
import { HomeTheme } from "@/components/marketing/drawn/HomeTheme";
import {localPublicAuthEnabled} from "@/lib/localLiveAuth";
/**
 * App Layout
 * 
 * Purpose: Layout wrapper for all /app routes with sidebar
 * 
 * Key Elements:
 * - Sidebar navigation
 * - Main content area
 * - Responsive layout
 * 
 * Dependencies:
 * - @/components/layout/AppSidebar
 * 
 * Last Updated: Initial setup
 */

import { AppMobileNav, AppSidebar } from "@/components/layout/AppSidebar";
import { AppFamilyRow } from "@/components/layout/FamilyRow";
import { AppTopBar } from "@/components/layout/AppTopBar";
import { QueueNavCountsProvider } from "@/components/queue/QueueNavCounts";
import { VaultOwnerProvider } from "@/components/layout/VaultOwnerContext";
import { cookies } from "next/headers";
import { VAULT_PREVIEW_COOKIE } from "@/lib/vault/constants";
import { GuestVaultMigrationGate } from "@/components/layout/GuestVaultMigrationGate";
import { ProPassClaimGate } from "@/components/layout/ProPassClaimGate";
import { SafeLink } from "@/components/layout/SafeLink";
import type { Metadata } from "next";
import { isClerkEnabled } from "@/lib/clerk/config";
import { createPageMetadata } from "@/lib/seo";
import { getVaultAccessContext } from "@/lib/vault/server";
import { getAdminViewerStatus } from "@/lib/admin/server";

// Every /app route depends on the signed-in vault owner, so never prerender it.
export const dynamic = "force-dynamic";

export const metadata: Metadata = createPageMetadata({
  title: "Workspace",
  description: "Keep people, relationships, sources, research findings, and stories connected in your private Family History workspace.",
  path: "/app",
});

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const accessContext = await getVaultAccessContext();
  // Convex's admin check, on the server, so the Admin link never flashes for anyone else.
  const isAdmin = accessContext.mode === "user" && isClerkEnabled() ? await getAdminViewerStatus() : false;

  return (
    <HomeTheme>
    <VaultOwnerProvider key={accessContext.vaultOwnerId} vaultOwnerId={accessContext.mode === "user" ? accessContext.vaultOwnerId : null}>
    <QueueNavCountsProvider key={accessContext.vaultOwnerId}>
    <div className="fh-workspace">
    <div className="min-h-screen min-w-0 overflow-x-clip bg-background text-foreground">
      <AppSidebar vaultOwnerId={accessContext.vaultOwnerId} />
      <AppMobileNav
        accountMode={accessContext.mode}
        vaultOwnerId={accessContext.vaultOwnerId}
        clerkEnabled={isClerkEnabled()}
        isAdmin={isAdmin}
      />
      {/* Only mount when Clerk is enabled: the gate calls useUser() (needs
          ClerkProvider), and guest->signed-in migration is meaningless without
          auth. Mounting it unconditionally crashed env-less prerenders (CI build)
          and would crash any Clerk-disabled deploy at runtime. */}
      {isClerkEnabled() && !localPublicAuthEnabled() && (await cookies()).has(VAULT_PREVIEW_COOKIE) && <GuestVaultMigrationGate />}
      {/* Binds a friend or tester Pro pass given by email to this account. */}
      {accessContext.mode === "user" && <ProPassClaimGate accountId={accessContext.vaultOwnerId} />}
      <main className="min-h-screen min-w-0 overflow-x-clip flex flex-col md:ml-64">
        <AppTopBar accountMode={accessContext.mode} vaultOwnerId={accessContext.vaultOwnerId} clerkEnabled={isClerkEnabled()} isAdmin={isAdmin} />
        <div className="min-w-0 flex-1">{children}</div>
        <div className="pb-[env(safe-area-inset-bottom)]"><footer className="border-t border-border px-4 py-6 text-sm text-muted-foreground md:px-8">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-0 md:gap-y-2">
            <span>Assist With Family History</span>
            <SafeLink href="/privacy" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline md:pointer-fine:min-h-0">
              Privacy
            </SafeLink>
            <SafeLink href="/contact" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline md:pointer-fine:min-h-0">
              Contact
            </SafeLink>
            <SafeLink href="/updates" className="inline-flex min-h-11 items-center hover:text-foreground hover:underline md:pointer-fine:min-h-0">
              Updates
            </SafeLink>
          </div>
        </footer><AppFamilyRow signedIn={accessContext.mode === "user"} /></div>
      </main>
    </div>
    </div>
    </QueueNavCountsProvider>
    </VaultOwnerProvider>
    </HomeTheme>
  );
}

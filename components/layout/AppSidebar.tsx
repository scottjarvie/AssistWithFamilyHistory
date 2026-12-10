/**
 * AppSidebar Component
 * 
 * Purpose: Sidebar navigation for the app section
 * 
 * Key Elements:
 * - Logo/brand
 * - Tool navigation links
 * - Settings link
 * - Collapse functionality
 * 
 * Dependencies:
 * - next/link
 * - next/navigation
 * - lucide-react icons
 * 
 * Last Updated: Initial setup
 */

"use client";

import { usePathname } from "next/navigation";
import { SafeLink } from "@/components/layout/SafeLink";
import { 
  Settings, 
  ChevronLeft,
  ChevronRight,
  Menu,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { AppNavigationList } from "@/components/layout/AppNavigationList";
import {
  appNavigationSections,
  isNavItemActive,
} from "@/components/layout/appNavigation";
import { VaultAccountPanel } from "@/components/layout/VaultAccountPanel";
import { SiteMark } from "@/components/layout/SiteMark";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

interface SidebarAccessProps {
  accountMode: "user" | "local" | "anonymous";
  vaultOwnerId: string;
  clerkEnabled: boolean;
  /** Synthetic layout harness may identify its rendered surface without changing navigation destinations. */
  activePath?: string;
  /** From the server's Convex admin check; shows the Admin link in the account panel. */
  isAdmin?: boolean;
}

export function AppMobileNav({ accountMode, vaultOwnerId, clerkEnabled, activePath, isAdmin = false }: SidebarAccessProps) {
  const actualPath = usePathname();
  const pathname = activePath ?? actualPath;

  return (
    <header className="sticky top-0 z-30 border-b border-rail-border bg-rail text-rail-foreground md:hidden">
      <div className="flex h-16 items-center justify-between px-4">
        <SafeLink href="/" className="flex items-center gap-2">
          <SiteMark className="w-8 h-8 rounded-lg flex-shrink-0" />
          <span className="font-semibold text-sm">Family History</span>
        </SafeLink>

        <Sheet>
          <SheetTrigger asChild>
            <button
              type="button"
              aria-label="Open app navigation"
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-rail-border text-rail-foreground hover:bg-rail-raised"
            >
              <Menu className="h-5 w-5" />
            </button>
          </SheetTrigger>
          <SheetContent
            side="left"
            className="h-dvh max-h-dvh overflow-hidden gap-0 border-rail-border bg-rail p-0 text-rail-foreground"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>App navigation</SheetTitle>
              <SheetDescription>
                Navigate between people, places, imports, research, and settings.
              </SheetDescription>
            </SheetHeader>
            <div className="shrink-0 border-b border-rail-border p-4">
              <SafeLink href="/" className="flex items-center gap-2">
                <SiteMark className="w-8 h-8 rounded-lg flex-shrink-0" />
                <span className="font-semibold text-sm">Family History</span>
              </SafeLink>
            </div>
            <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <AppNavigationList key={vaultOwnerId}
                pathname={pathname}
                sections={appNavigationSections}
                variant="mobile"
                wrapNavigableItem={(link) => (
                  <SheetClose asChild>{link}</SheetClose>
                )}
              />
              <div className="mt-4 border-t border-rail-border pt-4">
                <SheetClose asChild>
                  <SafeLink
                    href="/app/settings"
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2.5",
                      isNavItemActive(pathname, "/app/settings")
                        ? "bg-rail-raised font-medium text-rail-foreground shadow-[inset_3px_0_0_var(--accent-brass)]"
                        : "text-rail-muted hover:bg-rail-raised hover:text-rail-foreground"
                    )}
                  >
                    <Settings className="w-5 h-5 flex-shrink-0" />
                    <span>Settings</span>
                  </SafeLink>
                </SheetClose>
                <div className="mt-3">
                  <VaultAccountPanel
                    clerkEnabled={clerkEnabled}
                    mode={accountMode}
                    vaultOwnerId={vaultOwnerId}
                    isAdmin={isAdmin}
                  />
                </div>
              </div>
            </nav>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}

export function AppSidebar({ accountMode, vaultOwnerId, clerkEnabled, activePath, isAdmin = false }: SidebarAccessProps) {
  const actualPath = usePathname();
  const pathname = activePath ?? actualPath;
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside 
      className={cn(
        "fixed left-0 top-0 bottom-0 z-40 hidden flex-col bg-rail text-rail-foreground transition-[width] duration-200 md:flex",
        collapsed ? "w-16" : "w-64"
      )}
    >
      {/* Logo */}
      <div className="p-4 border-b border-rail-border">
        <SafeLink
          href="/"
          aria-label={collapsed ? "Assist With Family History home" : undefined}
          title={collapsed ? "Assist With Family History home" : undefined}
          className="flex items-center gap-3"
        >
          <SiteMark className="w-8 h-8 rounded-lg flex-shrink-0" />
          {!collapsed && (
            <span className="font-semibold text-sm">Family History</span>
          )}
        </SafeLink>
      </div>

      {/* Navigation */}
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-4">
        <AppNavigationList key={vaultOwnerId}
          collapsed={collapsed}
          pathname={pathname}
          sections={appNavigationSections}
          variant="desktop"
        />
      </nav>

      {/* Settings */}
      <div className="border-t border-rail-border p-2">
        <SafeLink
          href="/app/settings"
          aria-label={collapsed ? "Settings" : undefined}
          title={collapsed ? "Settings" : undefined}
          className={cn(
            "flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors",
            isNavItemActive(pathname, "/app/settings")
              ? "bg-rail-raised font-medium text-rail-foreground shadow-[inset_3px_0_0_var(--accent-brass)]"
              : "text-rail-muted hover:text-rail-foreground hover:bg-rail-raised",
            collapsed && "justify-center px-2"
          )}
        >
          <Settings className="w-5 h-5 flex-shrink-0" />
          {!collapsed && <span>Settings</span>}
        </SafeLink>
        <div className="mt-3">
          <VaultAccountPanel
            clerkEnabled={clerkEnabled}
            mode={accountMode}
            vaultOwnerId={vaultOwnerId}
            isAdmin={isAdmin}
            collapsed={collapsed}
          />
        </div>
      </div>

      {/* Collapse Toggle */}
      <button
        onClick={() => setCollapsed(!collapsed)}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className="absolute -right-3 top-20 w-6 h-6 bg-rail-raised border border-rail-border rounded-full flex items-center justify-center text-rail-muted hover:text-rail-foreground transition-colors"
      >
        {collapsed ? (
          <ChevronRight className="w-4 h-4" />
        ) : (
          <ChevronLeft className="w-4 h-4" />
        )}
      </button>
    </aside>
  );
}

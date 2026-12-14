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
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { AppNavigationList } from "@/components/layout/AppNavigationList";
import {
  appNavigationSections,
  isNavItemActive,
} from "@/components/layout/appNavigation";
import { VaultAccountPanel } from "@/components/layout/VaultAccountPanel";
import { nestedDialogGuards } from "@/components/layout/nestedDialogGuards";
import { SiteMark } from "@/components/layout/SiteMark";
import { ShellQuickCapture } from "@/components/layout/queueCapture/ShellQuickCapture";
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

/** Height of the mobile app bar in px; keep in sync with the `h-12` class below. */
const MOBILE_BAR_HEIGHT = 48;

/**
 * Watches the current page's `<h1>` inside `<main>` and returns its text once
 * the heading has scrolled up under the mobile app bar, or null while it is
 * still visible (or when the page has no `<h1>`). Re-binds when the route
 * changes or the heading is replaced after streaming, and cleans up on unmount.
 */
function useScrolledPageTitle(pathname: string): string | null {
  // Mint a fresh token on every pathname transition (even a sub-frame bounce
  // A -> B -> A before rAF runs) so a revisit can never flash the prior visit's title.
  const [visit, setVisit] = useState<{ path: string; token: number }>({
    path: pathname,
    token: 0,
  });
  if (visit.path !== pathname) {
    setVisit({ path: pathname, token: visit.token + 1 });
  }
  const visitToken = visit.path === pathname ? visit.token : visit.token + 1;

  const [state, setState] = useState<{ token: number; text: string | null }>({
    token: 0,
    text: null,
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const main = document.querySelector("main");
    let heading: HTMLHeadingElement | null = null;
    let headingObserver: IntersectionObserver | null = null;
    let textObserver: MutationObserver | null = null;
    let isScrolledAbove = false;

    const readHeadingText = (el: HTMLHeadingElement | null) =>
      el?.textContent?.replace(/\s+/g, " ").trim() || null;

    const syncState = (nextText: string | null) => {
      setState((prev) =>
        prev.token === visitToken && prev.text === nextText
          ? prev
          : { token: visitToken, text: nextText }
      );
    };

    const bind = () => {
      const next = main?.querySelector("h1") ?? null;
      if (!next) {
        headingObserver?.disconnect();
        headingObserver = null;
        textObserver?.disconnect();
        textObserver = null;
        heading = null;
        isScrolledAbove = false;
        syncState(null);
        return;
      }
      if (next === heading) {
        if (isScrolledAbove) syncState(readHeadingText(heading));
        return;
      }
      headingObserver?.disconnect();
      textObserver?.disconnect();
      heading = next;
      isScrolledAbove = false;
      syncState(null);
      headingObserver = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          const barBottom = entry.rootBounds?.top ?? MOBILE_BAR_HEIGHT;
          isScrolledAbove = !entry.isIntersecting && entry.boundingClientRect.top < barBottom;
          syncState(isScrolledAbove ? readHeadingText(heading) : null);
        },
        { rootMargin: `-${MOBILE_BAR_HEIGHT}px 0px 0px 0px`, threshold: 0 }
      );
      headingObserver.observe(heading);
      textObserver = new MutationObserver(() => {
        if (isScrolledAbove) syncState(readHeadingText(heading));
      });
      textObserver.observe(heading, { characterData: true, childList: true, subtree: true });
    };

    // Defer the first bind so it runs after the route's content has painted.
    const frame = window.requestAnimationFrame(bind);
    // Streaming routes swap loading.tsx for the page later; re-bind when the h1 appears.
    const mutations = main ? new MutationObserver(bind) : null;
    if (main) mutations?.observe(main, { childList: true, subtree: true });

    return () => {
      window.cancelAnimationFrame(frame);
      mutations?.disconnect();
      textObserver?.disconnect();
      headingObserver?.disconnect();
    };
  }, [pathname, visitToken]);

  return state.token === visitToken ? state.text : null;
}

export function AppMobileNav({ accountMode, vaultOwnerId, clerkEnabled, activePath, isAdmin = false }: SidebarAccessProps) {
  const actualPath = usePathname();
  const pathname = activePath ?? actualPath;
  const scrolledTitle = useScrolledPageTitle(pathname);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [sheetContent, setSheetContent] = useState<HTMLDivElement | null>(null);
  const feedbackGuards = nestedDialogGuards(() => sheetContent);

  return (
    <header className="sticky top-0 z-30 border-b border-rail-border bg-rail text-rail-foreground md:hidden">
      <div className="flex h-12 items-center justify-between gap-2 pl-2 pr-1">
        <div className="relative min-w-0 flex-1">
          <SafeLink
            href="/"
            aria-label={scrolledTitle ? "Family History home" : undefined}
            className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-md px-1 text-rail-foreground hover:bg-rail-raised"
          >
            <SiteMark className="w-7 h-7 rounded-lg flex-shrink-0" />
            <span className={cn("whitespace-nowrap text-sm font-semibold leading-5 max-[360px]:text-xs", scrolledTitle && "mb-4")}>
              Family History
            </span>
          </SafeLink>
          {scrolledTitle ? (
            <span
              aria-hidden="true"
              data-scrolled-page-title=""
              className="pointer-events-none absolute bottom-1 left-[38px] right-0 truncate text-xs leading-4 text-rail-muted"
            >
              {scrolledTitle}
            </span>
          ) : null}
        </div>

        {accountMode === "user" ? <ShellQuickCapture variant="phone" /> : null}
        <Sheet open={navigationOpen} onOpenChange={open => {
          if (open || feedbackGuards.canClose()) setNavigationOpen(open);
        }}>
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
            ref={setSheetContent}
            {...feedbackGuards.contentProps}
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
                        ? "bg-rail-raised font-medium text-rail-foreground shadow-[inset_3px_0_0_var(--accent-gold)]"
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
      <div className={cn("border-b border-rail-border", collapsed ? "py-2" : "p-4")}>
        <SafeLink
          href="/"
          aria-label={collapsed ? "Assist With Family History home" : undefined}
          title={collapsed ? "Assist With Family History home" : undefined}
          className={cn("flex min-h-11 items-center", collapsed ? "flex-col gap-1" : "gap-3")}
        >
          <SiteMark className="w-8 h-8 rounded-lg flex-shrink-0" />
          <span className={cn("font-semibold", collapsed ? "text-center text-xs leading-tight" : "text-sm")}>
            Family History
          </span>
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
              ? "bg-rail-raised font-medium text-rail-foreground shadow-[inset_3px_0_0_var(--accent-gold)]"
              : "text-rail-muted hover:text-rail-foreground hover:bg-rail-raised",
            collapsed && "min-h-11 justify-center px-2"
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
        className="absolute -right-3 top-20 w-6 h-6 before:absolute before:size-11 before:content-[''] bg-rail-raised border border-rail-border rounded-full flex items-center justify-center text-rail-muted hover:text-rail-foreground transition-colors"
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

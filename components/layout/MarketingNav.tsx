"use client";

import { MarketingSessionContext } from "@/components/layout/PublicAccountScope";
import { onMenuKeyDown } from "@/components/layout/menuKeys";
import { SafeLink } from "@/components/layout/SafeLink";
import { SiteMark } from "@/components/layout/SiteMark";
import { ThemeSwitch } from "@/components/marketing/drawn/HomeTheme";
import { Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useContext, useEffect, useId, useRef, useState } from "react";

/** Everyday public pages. Wide screens also show them beside the menu. */
const navLinks = [
  { href: "/features", label: "Features" },
  { href: "/extension", label: "Extension" },
  { href: "/ai", label: "Connect your AI" },
  { href: "/about", label: "About" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/support", label: "Support" },
];

/** Public pages that only the menu and the footer carry. */
const moreLinks = [
  { href: "/ideas-and-usage", label: "Ideas" },
  { href: "/updates", label: "Updates" },
];

const workspaceLinks = [
  { href: "/app/people", label: "People" },
  { href: "/app/queue", label: "Your Queue" },
  { href: "/app/settings", label: "Settings" },
];

const textLink = "inline-flex min-h-11 items-center rounded-md px-2 hover:bg-muted";

const menuLink = "flex min-h-11 items-center gap-3 rounded-md px-3 hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-semibold";
const primaryLink = "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90";

function AccountLinks() {
  const signedIn = useContext(MarketingSessionContext);
  return (
    <>
      {!signedIn && <SafeLink className={textLink} href="/sign-in" prefetch={false}>Sign in</SafeLink>}
      <SafeLink className={primaryLink} href={signedIn ? "/app" : "/sign-up"} prefetch={false}>
        {signedIn ? "Open workspace" : "Get started"}
      </SafeLink>
    </>
  );
}

/**
 * The public header: site mark and name at the left, the everyday links on
 * wide screens, and one menu as the last control at the right on every screen
 * (Taste Laws 38 and 39). The menu's rows are in the first HTML, so the links
 * work before any script runs. It never loads the account runtime.
 */
export function MarketingNav() {
  const signedIn = useContext(MarketingSessionContext);
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = (restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) toggle.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (menuOpen) menu.current?.querySelector<HTMLElement>("a[href]")?.focus({ preventScroll: true });
  }, [menuOpen]);
  const row = (link: { href: string; label: string }) => (
    <SafeLink key={link.href} prefetch={false} className={menuLink} href={link.href} aria-current={pathname === link.href ? "page" : undefined} onClick={() => close()}>{link.label}</SafeLink>
  );

  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground">
        Skip to content
      </a>
      {menuOpen && <div aria-hidden="true" className="fixed inset-0 z-40 bg-black/40" onClick={() => close(true)} />}
      <nav
        aria-label="Main"
        onBlur={event => {
          if (menuOpen && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && menuOpen) {
            event.preventDefault();
            close(true);
          }
        }}
        className="fixed inset-x-0 top-0 z-50 border-b bg-background text-foreground"
      >
        <div className="relative mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
          <div className="flex h-[4.5rem] items-center justify-between gap-2">
            <SafeLink prefetch={false} href="/" aria-label="Assist With Family History home" className="flex min-h-11 items-center gap-2">
              <SiteMark className="h-8 w-8 shrink-0 rounded-lg border sm:h-10 sm:w-10" />
              <span className="whitespace-nowrap font-semibold leading-none" data-display="true">
                <span className="hidden min-[400px]:block text-[10px] font-semibold tracking-wide text-muted-foreground">Assist With</span>{" "}
                <span className="text-lg sm:text-xl">Family History</span>
              </span>
            </SafeLink>
            <div className="hidden items-center text-sm lg:flex">
              {navLinks.map(link => <SafeLink prefetch={false} key={link.href} className={textLink} href={link.href}>{link.label}</SafeLink>)}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden items-center gap-1 text-sm sm:flex"><AccountLinks /></div>
              <button
                ref={toggle}
                type="button"
                className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border hover:bg-muted"
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                aria-expanded={menuOpen}
                aria-controls={menuId}
                onClick={() => menuOpen ? close() : setMenuOpen(true)}
                onKeyDown={event => {
                  if (event.key === "ArrowDown" && !menuOpen) {
                    event.preventDefault();
                    setMenuOpen(true);
                  }
                }}
              >
                {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
              </button>
            </div>
          </div>
          <div
            ref={menu}
            id={menuId}
            hidden={!menuOpen}
            onKeyDown={onMenuKeyDown}
            className="absolute right-3 top-[calc(100%+.25rem)] max-h-[calc(100dvh-5.5rem)] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-xl border border-border bg-background p-2 shadow-lg sm:right-6 lg:right-8"
          >
            <div className="flex flex-col">
              <div className="mb-2 flex flex-col gap-1 border-b border-border pb-2">
                <SafeLink className={primaryLink} href={signedIn ? "/app" : "/sign-up"} prefetch={false} onClick={() => close()}>{signedIn ? "Open workspace" : "Get started"}</SafeLink>
                {signedIn ? workspaceLinks.map(row) : row({ href: "/sign-in", label: "Sign in" })}
              </div>
              {navLinks.map(row)}
              {moreLinks.map(row)}
              <div className="mt-2 flex flex-col border-t border-border pt-2">
                {row({ href: "/feedback", label: "Give us feedback" })}
                <ThemeSwitch className="fh-theme-switch-menu" />
              </div>
            </div>
          </div>
        </div>
      </nav>
    </>
  );
}

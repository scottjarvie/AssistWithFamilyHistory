"use client";

import { useAuth } from "@clerk/nextjs";
import { SafeLink } from "@/components/layout/SafeLink";
import { SiteMark } from "@/components/layout/SiteMark";
import { ThemeSwitch } from "@/components/marketing/drawn/HomeTheme";
import { Menu, X } from "lucide-react";
import { useId, useRef, useState } from "react";

const navLinks = [
  { href: "/features", label: "Features" },
  { href: "/extension", label: "Extension" },
  { href: "/ai", label: "Connect your AI" },
  { href: "/about", label: "About" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/support", label: "Support" },
];

const textLink = "inline-flex min-h-11 items-center rounded-md px-2 hover:bg-muted";

type AccountLinkProps = { closeMenu?: () => void; signedIn?: boolean };

function AccountLinks({ closeMenu, signedIn }: AccountLinkProps) {
  return (
    <>
      {!signedIn && <SafeLink className={textLink} href="/sign-in" onClick={closeMenu}>Sign in</SafeLink>}
      <SafeLink
        className="inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90"
        href={signedIn ? "/app" : "/sign-up"}
        onClick={closeMenu}
      >
        {signedIn ? "Open workspace" : "Get started"}
      </SafeLink>
    </>
  );
}

function ClerkAccountLinks({ closeMenu }: AccountLinkProps) {
  const { isSignedIn } = useAuth();
  return <AccountLinks closeMenu={closeMenu} signedIn={isSignedIn} />;
}

export function MarketingNav({ clerkEnabled = false }: { clerkEnabled?: boolean }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuId = useId();
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const EntryLinks = clerkEnabled ? ClerkAccountLinks : AccountLinks;
  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground">
        Skip to content
      </a>
      {mobileMenuOpen && (
        <div aria-hidden="true" className="fixed inset-0 z-40 bg-black/55 lg:hidden" onClick={() => {
          closeMenu();
          menuToggleRef.current?.focus();
        }} />
      )}
      <nav
        aria-label="Main"
        onBlur={event => {
          if (mobileMenuOpen && !event.currentTarget.contains(event.relatedTarget)) closeMenu();
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && mobileMenuOpen) {
            event.preventDefault();
            closeMenu();
            menuToggleRef.current?.focus();
          }
        }}
        className="fixed inset-x-0 top-0 z-50 border-b bg-background text-foreground"
      >
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
          <div className="flex h-[4.5rem] items-center justify-between gap-2">
            <SafeLink href="/" aria-label="Assist With Family History home" className="flex min-h-11 items-center gap-2">
              <SiteMark className="h-8 w-8 shrink-0 rounded-lg border sm:h-10 sm:w-10" />
              <span className="whitespace-nowrap font-semibold leading-none" data-display="true">
                <span className="block text-[10px] font-semibold tracking-wide text-muted-foreground">Assist With</span>
                <span className="text-lg sm:text-xl">Family History</span>
              </span>
            </SafeLink>
            <div className="hidden items-center text-sm lg:flex">
              {navLinks.map(link => <SafeLink key={link.href} className={textLink} href={link.href}>{link.label}</SafeLink>)}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <ThemeSwitch />
              <div className="hidden items-center gap-1 text-sm lg:flex"><EntryLinks /></div>
              <button
                ref={menuToggleRef}
                type="button"
                className="inline-flex h-11 w-11 items-center justify-center rounded-md hover:bg-muted lg:hidden"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                aria-controls={mobileMenuId}
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              >
                {mobileMenuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
              </button>
            </div>
          </div>
          <div id={mobileMenuId} hidden={!mobileMenuOpen} className="max-h-[calc(100dvh-4.5rem)] overflow-y-auto overscroll-contain border-t py-3 lg:hidden">
            <div className="flex flex-col gap-1">
              {navLinks.map(link => <SafeLink key={link.href} className={textLink} href={link.href} onClick={closeMenu}>{link.label}</SafeLink>)}
              <EntryLinks closeMenu={closeMenu} />
            </div>
          </div>
        </div>
      </nav>
    </>
  );
}

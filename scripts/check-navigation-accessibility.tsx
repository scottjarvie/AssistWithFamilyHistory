import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppNavigationList } from "../components/layout/AppNavigationList";
import { appNavigationSections } from "../components/layout/appNavigation";

const navigationItems = appNavigationSections.flatMap((section) => section.items);

const collapsedMarkup = renderToStaticMarkup(
  <AppNavigationList
    collapsed
    pathname="/app/people"
    sections={appNavigationSections}
    variant="desktop"
  />
);

for (const item of navigationItems) {
  const accessibleName = item.label;
  assert.match(
    collapsedMarkup,
    new RegExp(`aria-label="${accessibleName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
    `Collapsed navigation must expose the accessible name: ${accessibleName}`
  );
  assert.match(
    collapsedMarkup,
    new RegExp(`title="${accessibleName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
    `Collapsed navigation must expose a hover tooltip: ${accessibleName}`
  );
}

const expandedMarkup = renderToStaticMarkup(
  <AppNavigationList
    pathname="/app/people"
    sections={appNavigationSections}
    variant="desktop"
  />
);
for (const item of navigationItems) {
  assert.match(expandedMarkup, new RegExp(`>${item.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<`));
}

const sidebarSource = readFileSync(
  new URL("../components/layout/AppSidebar.tsx", import.meta.url),
  "utf8"
);

const mobileSheetClassMatch = sidebarSource.match(
  /<SheetContent[\s\S]*?className="([^"]*)"/
);
assert.ok(mobileSheetClassMatch, "The mobile sheet must declare its layout classes");
const mobileSheetClasses = new Set(mobileSheetClassMatch[1].split(/\s+/));
for (const className of ["h-dvh", "max-h-dvh", "overflow-hidden", "gap-0"]) {
  assert.ok(
    mobileSheetClasses.has(className),
    `The mobile sheet must retain ${className}`
  );
}

const mobileNavClassMatch = sidebarSource.match(/<nav className="([^"]*)"/);
assert.ok(mobileNavClassMatch, "The mobile navigation region must declare its layout classes");
const mobileNavClasses = new Set(mobileNavClassMatch[1].split(/\s+/));
for (const className of [
  "min-h-0",
  "flex-1",
  "overflow-y-auto",
  "overscroll-contain",
  "pb-[calc(1rem+env(safe-area-inset-bottom))]",
]) {
  assert.ok(
    mobileNavClasses.has(className),
    `The mobile navigation region must retain ${className}`
  );
}
assert.match(
  sidebarSource,
  /<div className="[^"]*shrink-0[^"]*border-b[^"]*">[\s\S]*?Assist With Family History/,
  "The mobile sheet header must remain fixed while navigation scrolls"
);
assert.match(
  sidebarSource,
  /aria-label=\{collapsed \? "Assist With Family History home" : undefined\}/
);
assert.match(
  sidebarSource,
  /aria-label=\{collapsed \? "Settings" : undefined\}/
);
assert.match(
  sidebarSource,
  /title=\{collapsed \? "Settings" : undefined\}/
);
assert.match(
  sidebarSource,
  /title=\{collapsed \? "Expand sidebar" : "Collapse sidebar"\}/
);

const navIndex = sidebarSource.indexOf("<AppNavigationList");
const settingsIndex = sidebarSource.indexOf('href="/app/settings"');
const accountIndex = sidebarSource.indexOf("<VaultAccountPanel", settingsIndex);
assert.ok(navIndex >= 0 && navIndex < settingsIndex && settingsIndex < accountIndex);

// The mobile app bar is a slim 48px (h-12) rail-token bar with a 44px menu
// trigger, so charts sit higher above the fold on phones.
const mobileNavSource = sidebarSource.slice(
  sidebarSource.indexOf("export function AppMobileNav"),
  sidebarSource.indexOf("export function AppSidebar")
);
assert.match(
  mobileNavSource,
  /<header className="[^"]*border-rail-border[^"]*bg-rail[^"]*text-rail-foreground[^"]*md:hidden[^"]*">\s*<div className="flex h-12 items-center/,
  "The mobile app bar must be the 48px (h-12) rail-token bar"
);
assert.doesNotMatch(mobileNavSource, /\bh-16\b/, "The mobile app bar must not return to 64px");
assert.doesNotMatch(
  mobileNavSource,
  /\b(?:bg|text|border|hover:bg|hover:text)-(?:stone|amber|zinc)-\d/,
  "The mobile app bar must use rail tokens, not hard-coded palette colors"
);
assert.match(
  mobileNavSource,
  /aria-label="Open app navigation"\s*className="[^"]*\bh-11 w-11\b[^"]*"/,
  "The menu trigger must keep a 44px touch target"
);
assert.match(mobileNavSource, /<SiteMark className="w-7 h-7/);
// Scrolled page title: sits beside a 44px home link so the link keeps WCAG
// Label-in-Name and a 44px touch target in both resting and scrolled states.
assert.match(mobileNavSource, /useScrolledPageTitle\(pathname\)/);
assert.match(
  mobileNavSource,
  /<SafeLink\s+href="\/"\s+aria-label=\{scrolledTitle \? "Family History home" : undefined\}\s+className="[^"]*\bmin-h-11 min-w-11\b[^"]*"/,
  "The mobile home link must keep a 44px touch target and WCAG-compliant accessible name"
);
assert.match(mobileNavSource, />\s*Family History\s*</, "The mobile brand link keeps its visible name at top");
assert.match(
  mobileNavSource,
  /<\/SafeLink>[\s\S]*aria-hidden="true"\s*data-scrolled-page-title=""/,
  "The scrolled page title must render outside the home link and be hidden from screen readers"
);
assert.match(sidebarSource, /querySelector\("h1"\)/);
assert.match(sidebarSource, /document\.querySelector\("main"\)/);
assert.match(sidebarSource, /new IntersectionObserver\(/);
assert.match(sidebarSource, /characterData:\s*true/, "The heading observer must update when an observed h1 changes text");
assert.match(sidebarSource, /headingObserver\?\.disconnect\(\);[\s\S]*\}, \[pathname, visitToken\]\);/, "The heading observer must clean up and re-bind on route changes");

const appLayoutSource = readFileSync(
  new URL("../app/app/layout.tsx", import.meta.url),
  "utf8"
);
assert.match(
  appLayoutSource,
  /<main className="min-h-screen min-w-0 overflow-x-clip flex flex-col md:ml-64">[\s\S]*?<div className="min-w-0 flex-1">\{children\}<\/div>/,
  "App layout must anchor the footer via a flex-1 content slot so loading-to-short-page transitions do not shift the footer"
);

assert.match(sidebarSource, /<SheetTrigger asChild>/);
assert.match(sidebarSource, /aria-label="Open app navigation"/);
assert.match(sidebarSource, /<SheetClose\s+asChild>\s*\{link\}\s*<\/SheetClose>/);
assert.match(
  sidebarSource,
  /<SheetClose asChild>[\s\S]*?href="\/app\/settings"[\s\S]*?<\/SheetClose>/
);

const sheetSource = readFileSync(
  new URL("../components/ui/sheet.tsx", import.meta.url),
  "utf8"
);
assert.match(sheetSource, /<SheetPrimitive\.Root data-slot="sheet"/);
assert.match(sheetSource, /<SheetPrimitive\.Trigger data-slot="sheet-trigger"/);
assert.match(sheetSource, /<SheetPrimitive\.Overlay/);
assert.match(sheetSource, /<SheetPrimitive\.Content/);
assert.match(sheetSource, /<SheetPrimitive\.Close/);

const accountPanelSource = readFileSync(
  new URL("../components/layout/VaultAccountPanel.tsx", import.meta.url),
  "utf8"
);
assert.match(
  accountPanelSource,
  /surface === "rail"\s*\?\s*"text-rail-foreground hover:bg-rail-raised"/,
  "AdminMenuLink must use high-contrast rail tokens when rendered inside the dark rail"
);
assert.match(
  accountPanelSource,
  /<AdminMenuLink surface="rail"/,
  "SignedInAccountBody sits on the dark rail and must pass surface=\"rail\" to AdminMenuLink"
);

console.log("Navigation accessibility contract assertions passed");

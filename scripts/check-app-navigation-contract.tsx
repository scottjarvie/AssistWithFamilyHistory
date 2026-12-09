import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BookOpen,
  Bot,
  ClipboardList,
  Compass,
  Database,
  ExternalLink,
  FileUp,
  FlaskConical,
  Gauge,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Library,
  MapPinned,
  PenTool,
  PlugZap,
  TableProperties,
  UserRound,
  Users,
  Clock,
} from "lucide-react";
import { AppNavigationList } from "../components/layout/AppNavigationList";
import {
  appNavigationSections,
  isNavItemActive,
} from "../components/layout/appNavigation";

const expectedSections = [
  {
    label: "Workflow",
    items: [
      { href: "/app", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { href: "/app/queue", label: "Your Queue", icon: Inbox },
      { href: "/app/library", label: "Library", icon: Library },
    ],
  },
  {
    label: "Vault",
    items: [
      { href: "/app/people", label: "People", icon: Users },
      { href: "/app/places", label: "Places", icon: MapPinned },
      { href: "/app/atlas", label: "Visual Atlas", icon: Compass },
      { href: "/app/imports", label: "Imports", icon: FileUp },
    ],
  },
  {
    label: "Research",
    items: [
      { href: "/app/operations", label: "Research Queue", icon: TableProperties },
      { href: "/app/research", label: "Research Log", icon: ClipboardList },
      { href: "/app/audit", label: "Vault Audit", icon: Gauge },
    ],
  },
  {
    label: "Story Studio",
    items: [
      { href: "/app/stories", label: "Story Studio", icon: BookOpen },
      { href: "/app/story-writer", label: "Story Writer", icon: PenTool },
      {
        href: "/app/stories?status=published",
        label: "Published Stories",
        icon: ExternalLink,
      },
      // The Timeline is live (comparative multi-person view over the Atlas snapshot).
      { href: "/app/timeline", label: "Timeline", icon: Clock },
    ],
  },
  {
    label: "Your AI",
    items: [
      { href: "/ai", label: "Connect your AI", icon: Bot },
      { href: "/app/settings/ai", label: "AI Connections", icon: PlugZap },
      // The API Center and its Admin surface were real pages with no navigation
      // entry at all, so nothing reachable ever linked to them. The
      // isNavItemActive("/app/api/admin", "/app/api") assertion below has always
      // anticipated this entry.
      { href: "/app/api", label: "API Center", icon: KeyRound },
    ],
  },
  {
    label: "You",
    items: [
      { href: "/app/me", label: "Your stats", icon: UserRound },
      { href: "/app/settings/data", label: "Your data", icon: Database },
    ],
  },
  {
    label: "Lab",
    items: [{ href: "/app/experiments", label: "Experiments", icon: FlaskConical }],
  },
] as const;

assert.deepEqual(appNavigationSections, expectedSections);

assert.equal(isNavItemActive("/app", "/app", true), true);
assert.equal(isNavItemActive("/app/people", "/app", true), false);
assert.equal(isNavItemActive("/app/people/person-123", "/app/people"), true);

// Characterize today's pathname-only behavior. Query-aware selection is a
// separate product decision, not part of this structural extraction.
assert.equal(
  isNavItemActive("/app/stories", "/app/stories?status=published"),
  false
);
assert.equal(isNavItemActive("/app/stories", "/app/stories"), true);

// Characterize today's prefix behavior. Most-specific matching is deferred.
assert.equal(isNavItemActive("/app/api/admin", "/app/api"), true);
assert.equal(isNavItemActive("/app/api/admin", "/app/api/admin"), true);

const mobileMarkup = renderToStaticMarkup(
  <AppNavigationList
    pathname="/app/people"
    sections={appNavigationSections}
    variant="mobile"
  />
);

assert.match(mobileMarkup, /<a aria-current="page"[^>]*href="\/app\/people"/);
assert.equal([...mobileMarkup.matchAll(/aria-current="page"/g)].length, 1, "Only the current destination is marked active");
assert.match(mobileMarkup, /text-stone-300 hover:bg-stone-800/);
// No live destination is a placeholder: Timeline and Visual Atlas are real pages.
assert.equal(
  appNavigationSections.flatMap((section) => section.items).some((item) => "comingSoon" in item && item.comingSoon),
  false,
);
assert.match(mobileMarkup, /href="\/app\/timeline"/);
assert.match(mobileMarkup, /href="\/app\/atlas"/);
assert.doesNotMatch(mobileMarkup, /href="#"/);

// The coming-soon treatment still renders correctly for any future placeholder.
const comingSoonSections = [
  { label: "Preview", items: [{ href: "/app/future", label: "Future tool", icon: Clock, comingSoon: true }] },
] as const;
const comingSoonMobile = renderToStaticMarkup(
  <AppNavigationList pathname="/app/people" sections={comingSoonSections} variant="mobile" />
);
assert.match(comingSoonMobile, />Future tool<\/span><span class="text-xs bg-stone-700/);
assert.doesNotMatch(comingSoonMobile, /href="#"/);
const comingSoonDesktop = renderToStaticMarkup(
  <AppNavigationList pathname="/app/people" sections={comingSoonSections} variant="desktop" />
);
assert.match(comingSoonDesktop, /href="#"/);
assert.match(comingSoonDesktop, /cursor-not-allowed/);

const wrappedMobileMarkup = renderToStaticMarkup(
  <AppNavigationList
    pathname="/app/people"
    sections={appNavigationSections}
    variant="mobile"
    wrapNavigableItem={(link) => <span data-sheet-close="true">{link}</span>}
  />
);
assert.equal(
  (wrappedMobileMarkup.match(/data-sheet-close="true"/g) ?? []).length,
  appNavigationSections
    .flatMap((section) => section.items)
    .filter((item) => !("comingSoon" in item && item.comingSoon)).length
);

const sidebarSource = readFileSync(
  new URL("../components/layout/AppSidebar.tsx", import.meta.url),
  "utf8"
);
assert.match(
  sidebarSource,
  /<SheetClose\s+asChild>\s*\{link\}\s*<\/SheetClose>/
);

const desktopMarkup = renderToStaticMarkup(
  <AppNavigationList
    pathname="/app/people"
    sections={appNavigationSections}
    variant="desktop"
  />
);
assert.match(desktopMarkup, /text-stone-400 hover:text-white hover:bg-stone-800/);
assert.doesNotMatch(desktopMarkup, /href="#"/);
assert.doesNotMatch(desktopMarkup, /cursor-not-allowed/);

const collapsedMarkup = renderToStaticMarkup(
  <AppNavigationList
    collapsed
    pathname="/app/people"
    sections={appNavigationSections}
    variant="desktop"
  />
);
assert.doesNotMatch(collapsedMarkup, />Workflow</);
assert.doesNotMatch(collapsedMarkup, />People</);
assert.doesNotMatch(collapsedMarkup, />Soon</);
assert.match(collapsedMarkup, /justify-center px-2/);

console.log("App navigation contract assertions passed");

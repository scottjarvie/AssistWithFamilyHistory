import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BookOpen,
  Bot,
  ClipboardList,
  Compass,
  Database,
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
      { href: "/app/atlas", label: "Visual Atlas", icon: Compass, activePaths: ["/app/timeline"] },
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
      // Published Stories and Timeline were folded out of the sidebar. Their
      // URLs still work: see the route-preservation assertions below.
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

// Streamlining the sidebar must never lose a destination.
const navigationHrefs = appNavigationSections.flatMap((section) =>
  section.items.map((item) => item.href as string)
);
assert.ok(!navigationHrefs.includes("/app/timeline"), "Timeline lives inside the Visual Atlas, not its own sidebar row");
assert.ok(
  !navigationHrefs.includes("/app/stories?status=published"),
  "Published stories are a Story Studio filter tab, not their own sidebar row"
);
const repoFile = (path: string) => new URL(`../${path}`, import.meta.url);
// /app/timeline stays a real route for bookmarks and direct links.
assert.ok(existsSync(repoFile("app/app/timeline/page.tsx")), "/app/timeline must keep its page");
// /app/timeline is still reachable from the Visual Atlas timeline lens.
assert.match(
  readFileSync(repoFile("components/atlas/VisualizationLaunchBar.tsx"), "utf8"),
  /view: "timeline"/,
  "The Visual Atlas must keep its Timeline lens"
);
// /app/stories?status=published still routes through /app/stories, which reads
// the status param and offers a Published filter tab.
assert.ok(existsSync(repoFile("app/app/stories/page.tsx")), "/app/stories must keep its page");
assert.match(
  readFileSync(repoFile("app/app/stories/page.tsx"), "utf8"),
  /STATUSES\.find\(value => value === params\.status\)[\s\S]*loadStories\(\{[^}]*\bstatus\b[\s\S]*<PagedStories [^>]*status=\{status\}/,
  "/app/stories must pass ?status= through to the collection"
);
const storiesCollectionSource = readFileSync(repoFile("components/vault/StoriesCollectionView.tsx"), "utf8");
assert.match(storiesCollectionSource, /\["draft","review","published"\]\.includes\(requestedStatus\)/);
assert.match(storiesCollectionSource, /\/app\/stories\?\$\{new URLSearchParams/);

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
assert.equal(isNavItemActive("/app/timeline", "/app/atlas", false, ["/app/timeline"]), true);
assert.equal(isNavItemActive("/app/people", "/app/atlas", false, ["/app/timeline"]), false);

for (const variant of ["mobile", "desktop"] as const) {
  const timelineMarkup = renderToStaticMarkup(
    <AppNavigationList
      pathname="/app/timeline"
      sections={appNavigationSections}
      variant={variant}
    />
  );
  assert.match(
    timelineMarkup,
    /<a aria-current="page"[^>]*href="\/app\/atlas"/,
    `Standalone /app/timeline must highlight Visual Atlas in ${variant} navigation`
  );
  assert.equal(
    [...timelineMarkup.matchAll(/aria-current="page"/g)].length,
    1,
    `Standalone /app/timeline must mark exactly one active item in ${variant} navigation`
  );
}

const mobileMarkup = renderToStaticMarkup(
  <AppNavigationList
    pathname="/app/people"
    sections={appNavigationSections}
    variant="mobile"
  />
);

assert.match(mobileMarkup, /<a aria-current="page"[^>]*href="\/app\/people"/);
assert.equal([...mobileMarkup.matchAll(/aria-current="page"/g)].length, 1, "Only the current destination is marked active");
assert.match(mobileMarkup, /text-rail-muted hover:bg-rail-raised hover:text-rail-foreground/);
// Every destination is a real page: the navigation has no placeholder state.
assert.doesNotMatch(mobileMarkup, /href="\/app\/timeline"/);
assert.doesNotMatch(mobileMarkup, /Published Stories/);
assert.match(mobileMarkup, /href="\/app\/atlas"/);
assert.doesNotMatch(mobileMarkup, /href="#"/);
assert.doesNotMatch(mobileMarkup, /coming soon|>Soon</i);
const navigationListSource = readFileSync(
  new URL("../components/layout/AppNavigationList.tsx", import.meta.url),
  "utf8"
);
assert.doesNotMatch(navigationListSource, /comingSoon|coming soon|cursor-not-allowed/i);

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
  appNavigationSections.flatMap((section) => section.items).length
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
assert.match(desktopMarkup, /text-rail-muted hover:text-rail-foreground hover:bg-rail-raised/);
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

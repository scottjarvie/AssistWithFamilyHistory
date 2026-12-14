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
  Library,
  LayoutDashboard,
  MapPinned,
  PenTool,
  PlugZap,
  TableProperties,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";

export type AppNavigationItem = Readonly<{
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  activePaths?: readonly string[];
}>;

export type AppNavigationSection = Readonly<{
  label: string;
  items: readonly AppNavigationItem[];
}>;

export const appNavigationSections = [
  {
    label: "Workflow",
    items: [
      {
        href: "/app",
        label: "Dashboard",
        icon: LayoutDashboard,
        exact: true,
      },
      {
        href: "/app/queue",
        label: "Your Queue",
        icon: Inbox,
      },
      {
        href: "/app/library",
        label: "Library",
        icon: Library,
      },
    ],
  },
  {
    label: "Vault",
    items: [
      {
        href: "/app/people",
        label: "People",
        icon: Users,
      },
      {
        href: "/app/places",
        label: "Places",
        icon: MapPinned,
      },
      {
        href: "/app/atlas",
        label: "Visual Atlas",
        icon: Compass,
        activePaths: ["/app/timeline"],
      },
      {
        href: "/app/imports",
        label: "Imports",
        icon: FileUp,
      },
    ],
  },
  {
    label: "Research",
    items: [
      {
        href: "/app/operations",
        label: "Research Queue",
        icon: TableProperties,
      },
      {
        href: "/app/research",
        label: "Research Log",
        icon: ClipboardList,
      },
      {
        href: "/app/audit",
        label: "Vault Audit",
        icon: Gauge,
      },
    ],
  },
  {
    // Published stories are a filter tab inside Story Studio
    // (/app/stories?status=published) and the Timeline is a lens inside the
    // Visual Atlas (/app/atlas?view=timeline). Both URLs keep working; they
    // simply no longer need their own sidebar rows.
    label: "Story Studio",
    items: [
      {
        href: "/app/stories",
        label: "Story Studio",
        icon: BookOpen,
      },
      {
        href: "/app/story-writer",
        label: "Story Writer",
        icon: PenTool,
      },
    ],
  },
  {
    label: "Your AI",
    items: [
      {
        href: "/ai",
        label: "Connect your AI",
        icon: Bot,
      },
      {
        href: "/app/settings/ai",
        label: "AI Connections",
        icon: PlugZap,
      },
      {
        href: "/app/api",
        label: "API Center",
        icon: KeyRound,
      },
    ],
  },
  {
    label: "You",
    items: [
      {
        href: "/app/me",
        label: "Your stats",
        icon: UserRound,
      },
      {
        href: "/app/settings/data",
        label: "Your data",
        icon: Database,
      },
    ],
  },
  {
    label: "Lab",
    items: [
      {
        href: "/app/experiments",
        label: "Experiments",
        icon: FlaskConical,
      },
    ],
  },
] as const satisfies readonly AppNavigationSection[];

/** Pages people visit now and then. They sit under "More pages" in the top-right menu, not in the rail. */
const OCCASIONAL_PAGES: ReadonlySet<string> = new Set([
  "/app/audit",
  "/app/story-writer",
  "/ai",
  "/app/settings/ai",
  "/app/api",
  "/app/me",
  "/app/settings/data",
  "/app/experiments",
]);

function pickSections(keep: (item: AppNavigationItem) => boolean): readonly AppNavigationSection[] {
  return (appNavigationSections as readonly AppNavigationSection[])
    .map(section => ({ ...section, items: section.items.filter(keep) }))
    .filter(section => section.items.length > 0);
}

/** The everyday pages: the desktop rail and the top of the menu. */
export const primaryNavigationSections = pickSections(item => !OCCASIONAL_PAGES.has(item.href));
/** Every other page. Together the two lists are exactly `appNavigationSections`. */
export const moreNavigationSections = pickSections(item => OCCASIONAL_PAGES.has(item.href));

/**
 * Match the pathname behavior used by both app-shell navigation variants.
 *
 * Next.js usePathname() excludes query strings, so a registry href containing
 * `?` does not match here. Query-aware selection and most-specific prefix
 * matching are separate product decisions; this foundation characterizes the
 * existing behavior instead of changing it during a structural extraction.
 */
export function isNavItemActive(
  pathname: string,
  href: string,
  exact?: boolean,
  activePaths?: readonly string[]
): boolean {
  if (exact) return pathname === href;
  if (pathname.startsWith(href)) return true;
  return activePaths?.some((alias) => pathname.startsWith(alias)) ?? false;
}

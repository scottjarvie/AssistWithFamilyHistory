import type { ComponentType } from "react";
import {
  Clock,
  Compass,
  FileSearch,
  FileText,
  Flame,
  GitBranch,
  GitFork,
  History,
  Map as MapIcon,
  MapPin,
  PieChart,
  SearchCheck,
  Users,
} from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import type { HeatmapLayer } from "@/lib/atlas/heatmapLayer";
import { atlasHref, type AtlasLinkViewId } from "./atlasViews";

export type VisualizationLaunchContext = "dashboard" | "people" | "person" | "places" | "place" | "research" | "source";

export type VisualizationLaunchItem = {
  id: string;
  view: AtlasLinkViewId;
  label: string;
  shortLabel?: string;
  tooltip: string;
  href: string;
  icon: "pedigree" | "fan" | "descendancy" | "family" | "timeline" | "map" | "heatmap" | "origins" | "fanclub" | "xray" | "detective" | "place";
  lab?: boolean;
};

export type VisualizationLaunchConfig = {
  context: VisualizationLaunchContext;
  personId?: string | null;
  personName?: string | null;
  placeId?: string | null;
  placeName?: string | null;
  sourceId?: string | null;
  layer?: HeatmapLayer | null;
  includeProposed?: boolean;
};

const ICONS: Record<VisualizationLaunchItem["icon"], ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  pedigree: GitFork,
  fan: PieChart,
  descendancy: GitBranch,
  family: FileText,
  timeline: Clock,
  map: MapIcon,
  heatmap: Flame,
  origins: MapPin,
  fanclub: Users,
  xray: FileSearch,
  detective: SearchCheck,
  place: History,
};

/** Pure builder for context-aware Visual Atlas one-tap launchers. */
export function getVisualizationLaunchItems({
  context,
  personId,
  personName,
  placeId,
  placeName,
  sourceId,
  layer,
  includeProposed = false,
}: VisualizationLaunchConfig): VisualizationLaunchItem[] {
  const subject = personName?.trim() || "this person";
  const location = placeName?.trim() || "this place";
  const shared = { includeProposed };

  switch (context) {
    case "person":
      return [
        {
          id: "pedigree",
          view: "pedigree",
          label: "Pedigree",
          tooltip: `Open interactive Pedigree chart focused on ${subject}`,
          href: atlasHref("pedigree", personId, shared),
          icon: "pedigree",
        },
        {
          id: "fan",
          view: "fan",
          label: "Fan Chart",
          tooltip: `Open colour-coded Fan Chart focused on ${subject}`,
          href: atlasHref("fan", personId, shared),
          icon: "fan",
        },
        {
          id: "descendancy",
          view: "descendancy",
          label: "Descendancy",
          tooltip: `Trace descendants of ${subject} through spouses and children`,
          href: atlasHref("descendancy", personId, shared),
          icon: "descendancy",
        },
        {
          id: "family",
          view: "family",
          label: "Family Sheet",
          tooltip: `Open printable Family Group Sheet for ${subject}`,
          href: atlasHref("family", personId, shared),
          icon: "family",
        },
        {
          id: "timeline",
          view: "timeline",
          label: "Timeline",
          tooltip: `Compare ${subject}'s life events alongside relatives and historical eras`,
          href: atlasHref("timeline", personId, shared),
          icon: "timeline",
        },
        {
          id: "map",
          view: "map",
          label: "Map",
          tooltip: `Open Migration Map plotting ${subject}'s recorded places`,
          href: atlasHref("map", personId, shared),
          icon: "map",
        },
        {
          id: "heatmap",
          view: "heatmap",
          label: "Heat Map",
          tooltip: `Open Event Heat Map focused on ${subject}`,
          href: atlasHref("heatmap", personId, { ...shared, layer }),
          icon: "heatmap",
        },
        {
          id: "fanclub",
          view: "fanclub",
          label: "FAN-Club",
          tooltip: `Explore Friends, Associates and Neighbours around ${subject}`,
          href: atlasHref("fanclub", personId, shared),
          icon: "fanclub",
          lab: true,
        },
      ];

    case "place":
      return [
        {
          id: "map",
          view: "map",
          label: "Migration Map",
          shortLabel: "Map",
          tooltip: `Inspect ${location} on the interactive Migration Map`,
          href: atlasHref("map", personId, { ...shared, placeId }),
          icon: "map",
        },
        {
          id: "heatmap",
          view: "heatmap",
          label: "Event Heat Map",
          shortLabel: "Heat Map",
          tooltip: `Open the Event Heat Map centered on ${location}`,
          href: atlasHref("heatmap", personId, { ...shared, placeId, layer }),
          icon: "heatmap",
        },
        {
          id: "origins",
          view: "heatmap",
          label: "Birth Origins",
          shortLabel: "Origins",
          tooltip: `Filter the Heat Map to birthplaces and origins around ${location}`,
          href: atlasHref("heatmap", personId, { ...shared, placeId, layer: "birth" }),
          icon: "origins",
        },
        {
          id: "place",
          view: "place",
          label: "Place Time-Machine",
          shortLabel: "Time-Machine",
          tooltip: `Scrub decades in ${location} to see everyone and every event there`,
          href: atlasHref("place", personId, { ...shared, placeId }),
          icon: "place",
          lab: true,
        },
      ];

    case "places":
      return [
        {
          id: "map",
          view: "map",
          label: "Migration Map",
          tooltip: "Open the interactive world & U.S. Migration Map",
          href: atlasHref("map", personId, shared),
          icon: "map",
        },
        {
          id: "heatmap",
          view: "heatmap",
          label: "Event Heat Map",
          tooltip: "Explore geographic density across all recorded life events",
          href: atlasHref("heatmap", personId, { ...shared, layer }),
          icon: "heatmap",
        },
        {
          id: "origins",
          view: "heatmap",
          label: "Birth Origins",
          tooltip: "See where ancestors were born on the Origins Heat Map",
          href: atlasHref("heatmap", personId, { ...shared, layer: "birth" }),
          icon: "origins",
        },
        {
          id: "place",
          view: "place",
          label: "Place Time-Machine",
          tooltip: "Pick any place and scrub through decades of activity",
          href: atlasHref("place", personId, shared),
          icon: "place",
          lab: true,
        },
      ];

    case "research":
      return [
        {
          id: "xray",
          view: "xray",
          label: "Evidence X-Ray",
          tooltip: "Inspect each source with its linked people, citations and competing claims",
          href: atlasHref("xray", personId, { ...shared, sourceId }),
          icon: "xray",
          lab: true,
        },
        {
          id: "detective",
          view: "detective",
          label: "Detective Board",
          tooltip: "Triage disputed claims, possible duplicates and missing critical records",
          href: atlasHref("detective", personId, shared),
          icon: "detective",
          lab: true,
        },
        {
          id: "timeline",
          view: "timeline",
          label: "Timeline Gaps",
          tooltip: "Spot multi-year source droughts on the Comparative Timeline",
          href: atlasHref("timeline", personId, shared),
          icon: "timeline",
        },
        {
          id: "heatmap",
          view: "heatmap",
          label: "Event Heat Map",
          tooltip: "See geographic clusters and migration patterns across recorded events",
          href: atlasHref("heatmap", personId, { ...shared, layer }),
          icon: "heatmap",
        },
      ];

    case "source":
      return [
        {
          id: "xray",
          view: "xray",
          label: "Evidence X-Ray",
          tooltip: "Inspect this source's linked people, citations and competing claims in Atlas",
          href: atlasHref("xray", personId, { ...shared, sourceId }),
          icon: "xray",
          lab: true,
        },
        {
          id: "detective",
          view: "detective",
          label: "Detective Board",
          tooltip: "Open Detective Board to triage conflicts and missing records",
          href: atlasHref("detective", personId, shared),
          icon: "detective",
          lab: true,
        },
      ];

    case "dashboard":
    case "people":
    default:
      return [
        {
          id: "pedigree",
          view: "pedigree",
          label: "Pedigree",
          tooltip: "Open the zoomable ancestor Pedigree tree",
          href: atlasHref("pedigree", personId, shared),
          icon: "pedigree",
        },
        {
          id: "fan",
          view: "fan",
          label: "Fan Chart",
          tooltip: "Explore up to six generations with proof and region colour lenses",
          href: atlasHref("fan", personId, shared),
          icon: "fan",
        },
        {
          id: "map",
          view: "map",
          label: "Migration Map",
          tooltip: "Plot life events, homesteads and migration arcs on the world & U.S. map",
          href: atlasHref("map", personId, shared),
          icon: "map",
        },
        {
          id: "heatmap",
          view: "heatmap",
          label: "Heat Map",
          tooltip: "View event density across births, deaths, burials, residences and marriages",
          href: atlasHref("heatmap", personId, { ...shared, layer }),
          icon: "heatmap",
        },
        {
          id: "timeline",
          view: "timeline",
          label: "Timeline",
          tooltip: "Compare lives chronologically alongside historical eras and source gaps",
          href: atlasHref("timeline", personId, shared),
          icon: "timeline",
        },
        {
          id: "family",
          view: "family",
          label: "Family Sheet",
          tooltip: "Open a printable Family Group Sheet with marriages, children and citations",
          href: atlasHref("family", personId, shared),
          icon: "family",
        },
      ];
  }
}

const DEFAULT_HEADINGS: Record<VisualizationLaunchContext, string> = {
  dashboard: "Visual Atlas",
  people: "Explore visually",
  person: "Open in Visual Atlas",
  places: "Map & Place Views",
  place: "Open in Visual Atlas",
  research: "Visual Evidence & Triage",
  source: "Inspect in Visual Atlas",
};

export function VisualizationLaunchBar({
  context,
  personId,
  personName,
  placeId,
  placeName,
  sourceId,
  layer,
  includeProposed = false,
  heading,
  description,
  variant = "strip",
  className = "",
}: VisualizationLaunchConfig & {
  heading?: string;
  description?: string;
  variant?: "strip" | "compact";
  className?: string;
}) {
  const items = getVisualizationLaunchItems({
    context,
    personId,
    personName,
    placeId,
    placeName,
    sourceId,
    layer,
    includeProposed,
  });
  const title = heading ?? DEFAULT_HEADINGS[context];

  if (variant === "compact") {
    return (
      <section aria-label={title} className={`mt-3 border-t border-border pt-3 ${className}`}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Compass className="size-3.5 text-primary" aria-hidden={true} />
            <span>{title}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => {
            const Icon = ICONS[item.icon];
            const visibleLabel = item.shortLabel ?? item.label;
            return (
              <SafeLink
                key={item.id}
                href={item.href}
                title={item.tooltip}
                aria-label={`${item.label}: ${item.tooltip}`}
                className="group/launch relative inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background/70 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon className="size-3.5 shrink-0 text-primary" aria-hidden={true} />
                <span>{visibleLabel}</span>
                {item.lab && (
                  <span className="rounded-sm border border-accent/60 px-1 font-mono text-[9px] text-annotation">
                    Lab
                  </span>
                )}
              </SafeLink>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <nav
      aria-label={title}
      className={`rounded-lg border border-border bg-card/90 px-3.5 py-3 shadow-xs sm:px-4 ${className}`}
    >
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <Compass className="size-3.5 text-primary" aria-hidden={true} />
            <span>{title}</span>
          </p>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
          {items.map((item) => {
            const Icon = ICONS[item.icon];
            return (
              <SafeLink
                key={item.id}
                href={item.href}
                title={item.tooltip}
                aria-label={`${item.label}: ${item.tooltip}`}
                className="group/launch relative inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-border bg-background/80 px-3 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon className="size-4 shrink-0 text-primary" aria-hidden={true} />
                <span>{item.label}</span>
                {item.lab && (
                  <span className="rounded-sm border border-accent/60 px-1 font-mono text-[10px] text-annotation">
                    Lab
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-max max-w-56 -translate-x-1/2 rounded-md border border-border bg-popover px-2.5 py-1.5 text-center text-xs font-normal whitespace-normal text-popover-foreground shadow-md sm:group-hover/launch:block sm:group-focus-visible/launch:block"
                >
                  {item.tooltip}
                </span>
              </SafeLink>
            );
          })}
        </div>
      </div>
    </nav>
  );
}

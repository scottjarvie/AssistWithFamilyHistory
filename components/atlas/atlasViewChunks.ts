"use client";

import type { ComponentType } from "react";
import { browserChunk, type BrowserChunk } from "@/components/ui/browserChunk";
import type { AtlasViewProps } from "./AtlasParts";
import { ATLAS_VIEWS, parseAtlasView, type AtlasViewId } from "./atlasViews";

export type AtlasViewComponentProps = AtlasViewProps & { lensYear?: number | null };
type AtlasView = ComponentType<AtlasViewComponentProps>;

/**
 * Every Atlas view, the default Pedigree included, is its own browser chunk, so /app/atlas ships
 * only the shell up front. The browser keeps the server HTML while the chosen view's chunk loads
 * during hydration; view switches run as transitions, so the old view stays until the new one is ready.
 */
export const ATLAS_VIEW_CHUNKS: Record<AtlasViewId, BrowserChunk<AtlasViewComponentProps>> = {
  pedigree: browserChunk(() => import("./PedigreeView").then((m) => m.PedigreeView)),
  fan: browserChunk(() => import("./FanChartView").then((m) => m.FanChartView)),
  descendancy: browserChunk(() => import("./DescendancyView").then((m) => m.DescendancyView)),
  family: browserChunk(() => import("./FamilyGroupSheetView").then((m) => m.FamilyGroupSheetView)),
  timeline: browserChunk(() => import("./TimelineView").then((m) => m.TimelineView)),
  map: browserChunk(() => import("./MigrationMapView").then((m) => m.MigrationMapView)),
  origins: browserChunk(() => import("./OriginsView").then((m) => m.OriginsView)),
  coverage: browserChunk(() => import("./CoverageView").then((m) => m.CoverageView)),
  xray: browserChunk(() => import("./EvidenceXRayView").then((m) => m.EvidenceXRayView)),
  fanclub: browserChunk(() => import("./FanClubView").then((m) => m.FanClubView)),
  detective: browserChunk(() => import("./DetectiveBoardView").then((m) => m.DetectiveBoardView)),
  place: browserChunk(() => import("./PlaceTimeMachineView").then((m) => m.PlaceTimeMachineView)),
};

// The server renders the chosen view synchronously, so it is inline in the first HTML and never
// streams in behind a fallback. The browser build folds `typeof window` and drops these requires.
/* eslint-disable @typescript-eslint/no-require-imports */
const SERVER_VIEWS: Record<AtlasViewId, AtlasView> | null =
  typeof window === "undefined"
    ? {
        pedigree: require("./PedigreeView").PedigreeView,
        fan: require("./FanChartView").FanChartView,
        descendancy: require("./DescendancyView").DescendancyView,
        family: require("./FamilyGroupSheetView").FamilyGroupSheetView,
        timeline: require("./TimelineView").TimelineView,
        map: require("./MigrationMapView").MigrationMapView,
        origins: require("./OriginsView").OriginsView,
        coverage: require("./CoverageView").CoverageView,
        xray: require("./EvidenceXRayView").EvidenceXRayView,
        fanclub: require("./FanClubView").FanClubView,
        detective: require("./DetectiveBoardView").DetectiveBoardView,
        place: require("./PlaceTimeMachineView").PlaceTimeMachineView,
      }
    : null;
/* eslint-enable @typescript-eslint/no-require-imports */

export function atlasViewComponent(id: AtlasViewId): AtlasView {
  return SERVER_VIEWS?.[id] ?? ATLAS_VIEW_CHUNKS[id].Component;
}

/** Fetches every view chunk; the Atlas calls this once the browser is idle after hydration. */
export function preloadAtlasViews(): Promise<AtlasView[]> {
  return Promise.all(ATLAS_VIEWS.map(({ id }) => ATLAS_VIEW_CHUNKS[id].preload()));
}

// Start the deep-linked view's chunk as soon as this module runs, ahead of hydration reaching it.
if (typeof window !== "undefined") {
  void ATLAS_VIEW_CHUNKS[parseAtlasView(new URLSearchParams(window.location.search).get("view") ?? undefined)].preload().catch(() => undefined);
}

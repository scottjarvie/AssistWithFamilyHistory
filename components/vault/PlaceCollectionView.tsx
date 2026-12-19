"use client";
import type { ReactNode } from "react";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { CollectionFilters } from "@/components/collections/CollectionFilters";
import { CollectionPage } from "@/components/collections/CollectionPage";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import { MapIllustration } from "@/components/design/MapIllustration";
import type { ListGap } from "@/lib/collections/serverList";
import type { PlaceCollectionRow } from "@/lib/vault/collectionRows";
import { countryGroup, groupOrder, leadingCountries, NO_COUNTRY, NO_REGION, placeHierarchy, regionGroup } from "@/lib/vault/placeHierarchy";

function formatPlaceKind(kind: string): string {
  const clean = kind.replace(/_/g, " ").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Place";
}

const columns: CollectionColumn<PlaceCollectionRow>[] = [
  {
    key: "name",
    label: "Place",
    sortOnly: true,
    render: (row) => row.name,
    sortValue: (row) => row.name,
  },
  {
    key: "kind",
    label: "Kind",
    render: (row) => formatPlaceKind(row.kind),
    sortValue: (row) => row.kind,
  },
  ...(["events", "citations", "media"] as const).map((key) => ({
    key,
    label: key[0].toUpperCase() + key.slice(1),
    compactLabel: (row: PlaceCollectionRow) =>
      key === "media" ? "media" : row[key] === 1 ? key.slice(0, -1) : key,
    numeric: true,
    render: (row: PlaceCollectionRow) => <span className="figure">{row[key]}</span>,
    sortValue: (row: PlaceCollectionRow) => row[key],
  })),
];

export const placeSortKeys = columns.map((column) => column.key);

/** The place in bold, then where it sits ("Dorset · England"), so a long list scans by jurisdiction. Kind has its own column. */
function PlaceIdentity({ row }: { row: PlaceCollectionRow }) {
  const { locality, within } = placeHierarchy(row.name);
  return (
    <span className="block min-w-0">
      <span className="block font-semibold text-foreground [overflow-wrap:anywhere]">{locality}</span>
      {within.length ? <span className="block truncate text-sm text-muted-foreground" title={within.join(", ")}>{within.join(" · ")}</span> : null}
    </span>
  );
}

export function PlaceCollectionView({
  places,
  query = "",
  preferenceKey,
  total,
  totalIsExact = true,
  incomplete,
  hasMore,
  collectionTotal,
  busy = false,
  onLoadMore,
  action,
  mediaMode = "explicit",
}: {
  action?: ReactNode;
  mediaMode?: "explicit" | "mentions";
  /** Places matching the search, across the whole vault. */
  total?: number;
  totalIsExact?: boolean;
  incomplete?: ListGap;
  hasMore?: boolean;
  /** Every saved place, whatever the search. */
  collectionTotal?: number;
  busy?: boolean;
  onLoadMore?: () => void;
  places: PlaceCollectionRow[];
  query?: string;
  preferenceKey: string;
}) {
  // Shortcuts into a vault-wide search, picked from the places loaded so far; the search itself covers every place.
  const countries = leadingCountries(places);
  return (
    <CollectionPage
      title="Places"
      action={action}
    >
      <VisualizationLaunchBar context="places" className="mb-4" />
      {collectionTotal !== undefined ? (
        <p className="mb-4 border-b border-border-subtle pb-3 text-sm leading-6 text-muted-foreground">
          <span className="figure font-medium text-foreground">{collectionTotal.toLocaleString("en-US")}{totalIsExact ? "" : "+"}</span> saved{" "}
          {collectionTotal === 1 ? "place" : "places"}.{" "}
          {mediaMode === "explicit"
            ? "Counts describe each whole place; media counts use accepted explicit Connections."
            : "Counts describe each whole place; media counts currently describe text mentions, not confirmed links."}
        </p>
      ) : null}
      <CollectionWorkspace
        rows={places}
        sortedByServer
        countScope={{ singular: "place", total, totalIsExact, incomplete, more: hasMore, matching: Boolean(query.trim()), busy }}
        columns={columns}
        preferenceKey={preferenceKey}
        filters={{ q: query }}
        noun="places"
        identityLabel="Place"
        primaryColumn="events"
        naturalOrderLabel="Stored order"
        naturalLabels={{ forward: "Stored order", reverse: "Reverse stored order" }}
        loadMoreHref={null}
        onLoadMore={onLoadMore}
        groups={[
          { key: "country", label: "Country", value: (row) => countryGroup(row.name, row.kind), order: groupOrder(NO_COUNTRY) },
          { key: "region", label: "Region", value: (row) => regionGroup(row.name, row.kind), order: groupOrder(NO_REGION) },
          { key: "kind", label: "Place kind", value: (row) => formatPlaceKind(row.kind) },
        ]}
        defaultGroup="country"
        builtInViews={countries.length > 1 || query.trim() ? [
          { label: "All places", href: "/app/places", active: !query.trim() },
          ...countries.map((country) => ({ label: country, href: `/app/places?q=${encodeURIComponent(country)}`, active: query.trim().toLowerCase() === country.toLowerCase() })),
        ] : []}
        imageSlot={() => <MapIllustration />}
        rowKey={(row) => row.id}
        rowTitle={(row) => row.name}
        rowHref={(row) => `/app/places/${row.id}`}
        fullIdentity
        renderIdentity={(row) => <PlaceIdentity row={row} />}
        searchControls={
          <CollectionFilters path="/app/places" noun="places" query={query} queryLabel="Search places" placeholder="Town, county, state, parish or country" searchLabel="Search" />
        }
        emptyState={
          <p className="rounded-lg border border-dashed border-border-subtle bg-surface-1 px-6 py-8 text-sm leading-6 text-muted-foreground">
            No places match this search. Places appear here when connected to your evidence; clear
            the search to browse every place.
          </p>
        }
      />
    </CollectionPage>
  );
}

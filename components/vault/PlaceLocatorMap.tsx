import { SafeLink } from "@/components/layout/SafeLink";
import { parsePlaceRegion } from "@/lib/atlas/heatmap";
import {
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  fitViewBoxToPoints,
  getWorldMapGeometry,
  projectMercator,
  regionZoomViewBox,
  worldPresetViewBox,
  type MapBox,
} from "@/lib/atlas/worldMap";
import { cn } from "@/lib/utils";

export type PlaceLocatorMapPlace = {
  _id: string;
  name: string;
  fullName?: string | null;
  type?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type PlaceLocatorMode = "pin" | "region" | "unmapped";

function hasValidCoordinates(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function pointInsideBox(point: { x: number; y: number }, box: MapBox, marginRatio = 0.06): boolean {
  const mx = box.width * marginRatio;
  const my = box.height * marginRatio;
  return (
    point.x >= box.x + mx &&
    point.x <= box.x + box.width - mx &&
    point.y >= box.y + my &&
    point.y <= box.y + box.height - my
  );
}

function ensurePinPadding(box: MapBox, pin: { x: number; y: number }): MapBox {
  const padX = Math.max(12, box.width * 0.12);
  const padY = Math.max(12, box.height * 0.16);
  const minX = Math.min(box.x, pin.x - padX);
  const maxX = Math.max(box.x + box.width, pin.x + padX);
  const minY = Math.min(box.y, pin.y - padY);
  const maxY = Math.max(box.y + box.height, pin.y + padY);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function formatCoordinate(value: number, positiveDir: "N" | "E", negativeDir: "S" | "W"): string {
  const direction = value >= 0 ? positiveDir : negativeDir;
  return `${Math.abs(value).toFixed(4)}° ${direction}`;
}

export function PlaceLocatorMap({
  place,
  className,
}: {
  place: PlaceLocatorMapPlace;
  className?: string;
}) {
  const placeLabel = (place.fullName || place.name || "This place").trim();
  const hasCoords = hasValidCoordinates(place.latitude, place.longitude);
  const lat = hasCoords ? (place.latitude as number) : null;
  const lng = hasCoords ? (place.longitude as number) : null;

  const geometry = getWorldMapGeometry();
  const stateDisambiguatedLabel =
    !hasCoords &&
    place.type?.trim().toLowerCase() === "state" &&
    !placeLabel.includes(",") &&
    geometry.usStateByName.has(placeLabel.toLowerCase())
      ? `${placeLabel}, United States`
      : placeLabel;
  const parsed = parsePlaceRegion(
    stateDisambiguatedLabel,
    hasCoords ? { latitude: lat, longitude: lng } : undefined,
  );

  const matchedState = parsed.mapUsState
    ? geometry.usStateByName.get(parsed.mapUsState.toLowerCase()) ?? null
    : null;
  const matchedCountry = parsed.mapCountry
    ? geometry.countryByName.get(parsed.mapCountry.toLowerCase()) ?? null
    : null;

  const mode: PlaceLocatorMode = hasCoords
    ? "pin"
    : matchedState || matchedCountry
      ? "region"
      : "unmapped";

  const pin = hasCoords && lat !== null && lng !== null ? projectMercator(lng, lat) : null;

  const regionalBox =
    matchedState || matchedCountry
      ? regionZoomViewBox(parsed.mapUsState ?? parsed.region, parsed.mapCountry ?? parsed.country)
      : null;

  const viewBox: MapBox = (() => {
    if (pin) {
      const baseBox =
        regionalBox && pointInsideBox(pin, regionalBox)
          ? regionalBox
          : fitViewBoxToPoints([pin]);
      return ensurePinPadding(baseBox, pin);
    }
    if (regionalBox) {
      return regionalBox;
    }
    return worldPresetViewBox("world");
  })();

  const oceanX = Math.min(0, viewBox.x);
  const oceanY = Math.min(0, viewBox.y);
  const oceanWidth = Math.max(WORLD_MAP_WIDTH, viewBox.x + viewBox.width) - oceanX;
  const oceanHeight = Math.max(WORLD_MAP_HEIGHT, viewBox.y + viewBox.height) - oceanY;

  const viewBoxAttr = `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`;
  const pinScale = Math.max(0.18, Math.min(1.6, viewBox.width / 260));
  const shadedRegionName = matchedState?.canonicalName ?? matchedCountry?.canonicalName ?? null;
  const regionDisplayLabel =
    matchedState
      ? `${matchedState.canonicalName}, United States`
      : parsed.region && parsed.country && parsed.region !== parsed.country && matchedCountry
        ? `${parsed.region}, ${parsed.country}`
        : matchedCountry?.canonicalName ?? null;

  const placeId = String(place._id ?? "").trim();
  const heatmapHref = placeId
    ? `/app/atlas?view=heatmap&place=${encodeURIComponent(placeId)}`
    : "/app/atlas?view=heatmap";
  const timeMachineHref = placeId
    ? `/app/atlas?view=place&place=${encodeURIComponent(placeId)}`
    : "/app/atlas?view=place";

  const showUsStateBorders =
    mode !== "unmapped" &&
    (Boolean(matchedState) || parsed.mapCountry === "United States");

  const svgLabel =
    mode === "pin"
      ? `Archival locator map pinning ${placeLabel}`
      : mode === "region" && regionDisplayLabel
        ? `Archival locator map highlighting ${regionDisplayLabel} for ${placeLabel}`
        : `Unmapped locator placeholder for ${placeLabel}`;

  return (
    <figure
      data-locator-mode={mode}
      data-locator-shaded={shadedRegionName ?? undefined}
      className={cn("min-w-0", className)}
    >
      <div className="overflow-hidden rounded-lg border border-border-subtle bg-surface-1">
        <svg
          role="img"
          aria-label={svgLabel}
          viewBox={viewBoxAttr}
          preserveAspectRatio="xMidYMid meet"
          className="block aspect-[16/9] w-full max-h-72 select-none"
        >
          <rect
            x={oceanX}
            y={oceanY}
            width={oceanWidth}
            height={oceanHeight}
            fill="var(--surface-wash)"
            opacity={mode === "unmapped" ? 0.3 : 0.45}
          />
          <path
            d={geometry.graticulePath}
            fill="none"
            stroke="var(--border)"
            strokeOpacity={mode === "unmapped" ? 0.35 : 0.55}
            strokeWidth={0.55}
            vectorEffect="non-scaling-stroke"
          />

          <g aria-hidden="true">
            {geometry.countries.map((country) => {
              const isCountryTarget =
                mode !== "unmapped" &&
                !matchedState &&
                matchedCountry?.id === country.id;
              const isSoftCountryContext =
                mode === "pin" &&
                Boolean(matchedState) &&
                country.canonicalName === "United States";

              const fill = isCountryTarget
                ? "var(--accent-heritage)"
                : "var(--card)";
              const fillOpacity =
                mode === "unmapped"
                  ? 0.58
                  : isCountryTarget
                    ? mode === "region"
                      ? 0.28
                      : 0.14
                    : isSoftCountryContext
                      ? 0.92
                      : 0.94;

              return (
                <path
                  key={country.id}
                  d={country.path}
                  fill={fill}
                  fillOpacity={fillOpacity}
                  stroke={isCountryTarget ? "var(--accent-heritage)" : "var(--border-strong)"}
                  strokeOpacity={mode === "unmapped" ? 0.38 : isCountryTarget ? 0.9 : 0.55}
                  strokeWidth={isCountryTarget ? 1.35 : 0.65}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </g>

          {showUsStateBorders ? (
            <g aria-hidden="true">
              {geometry.usStates.map((state) => {
                const isStateTarget = matchedState?.id === state.id;
                return (
                  <path
                    key={`us-${state.id}`}
                    d={state.path}
                    fill={isStateTarget ? "var(--accent-heritage)" : "var(--card)"}
                    fillOpacity={
                      isStateTarget
                        ? mode === "region"
                          ? 0.32
                          : 0.16
                        : 0.88
                    }
                    stroke={isStateTarget ? "var(--accent-heritage)" : "var(--border-strong)"}
                    strokeOpacity={isStateTarget ? 0.92 : 0.45}
                    strokeWidth={isStateTarget ? 1.4 : 0.55}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </g>
          ) : null}

          {pin ? (
            <g data-locator-pin="true">
              <circle
                cx={pin.x}
                cy={pin.y}
                r={Math.round(9 * pinScale * 10) / 10}
                fill="var(--accent-heritage)"
                fillOpacity={0.22}
              />
              <circle
                cx={pin.x}
                cy={pin.y}
                r={Math.round(4.4 * pinScale * 10) / 10}
                fill="var(--accent-heritage)"
                stroke="var(--card)"
                strokeWidth={Math.round(1.8 * pinScale * 10) / 10}
              />
              <circle
                cx={pin.x}
                cy={pin.y}
                r={Math.round(1.3 * pinScale * 10) / 10}
                fill="var(--accent-brass)"
              />
            </g>
          ) : null}
        </svg>
      </div>

      <figcaption className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-sm">
          {mode === "pin" && lat !== null && lng !== null ? (
            <p className="figure text-xs text-muted-foreground">
              {regionDisplayLabel ? `${regionDisplayLabel} · ` : ""}
              {formatCoordinate(lat, "N", "S")}, {formatCoordinate(lng, "E", "W")}
            </p>
          ) : mode === "region" ? (
            <p className="text-xs text-muted-foreground">
              {regionDisplayLabel ? `${regionDisplayLabel} · ` : ""}
              Shaded by region · add coordinates for an exact pin
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Not located on the map yet · add coordinates or a recognized state or country for an exact pin
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <SafeLink
            href={heatmapHref}
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Open in Visual Atlas Heat Map →
          </SafeLink>
          <SafeLink
            href={timeMachineHref}
            className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Place Time-Machine →
          </SafeLink>
        </div>
      </figcaption>
    </figure>
  );
}

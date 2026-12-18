import { SafeLink as Link } from "@/components/layout/SafeLink";
import { PedigreeSketch } from "@/components/design/PedigreeSketch";
import { atlasHref } from "@/components/atlas/atlasViews";
import { buildFanChartArcs, type FanArc, type FanChart } from "@/lib/atlas/family";
import { defaultFocusPersonId, lifespanLabel, personName } from "@/lib/atlas/graph";
import { sectorLabel, sectorPath } from "@/lib/atlas/geometry";
import type { AtlasSnapshot } from "@/lib/atlas/types";

export const DASHBOARD_FAN_GENERATIONS = 4;
const CENTER_RADIUS = 52;
const RING_WIDTH = 44;
const MARGIN = 6;

/** Lineage quarters, paternal on the left: father's father, father's mother, mother's father, mother's mother. */
const LINE_HUES = ["var(--line-pat-pat)", "var(--line-pat-mat)", "var(--line-mat-pat)", "var(--line-mat-mat)"] as const;

export type DashboardFan = {
  fan: FanChart;
  focusId: string;
  includeProposed: boolean;
  ancestorsShown: number;
  atlasHref: string;
};

/**
 * Pick the focus and the relationship scope for the dashboard fan. A fresh
 * harvest whose parent links are all still proposed shows them (marked
 * proposed) rather than an empty fan.
 */
export function resolveDashboardFan(snapshot: AtlasSnapshot | null | undefined): DashboardFan | null {
  if (!snapshot || !snapshot.people.length) return null;
  const parentLinks = snapshot.relationships.filter((row) => row.type === "ParentChild");
  const includeProposed = !parentLinks.some((row) => row.reviewStatus !== "proposed") && parentLinks.some((row) => row.reviewStatus === "proposed");
  const focusId = defaultFocusPersonId(snapshot, includeProposed);
  if (!focusId) return null;
  const fan = buildFanChartArcs(snapshot, focusId, DASHBOARD_FAN_GENERATIONS, {
    span: 180,
    centerRadius: CENTER_RADIUS,
    ringWidth: RING_WIDTH,
    includeProposed,
  });
  if (!fan.rootId) return null;
  return {
    fan,
    focusId,
    includeProposed,
    ancestorsShown: fan.arcs.filter((arc) => arc.generation > 0 && arc.person).length,
    atlasHref: atlasHref("fan", focusId, { includeProposed }),
  };
}

export function lineageHue(arc: Pick<FanArc, "generation" | "slot">): string | null {
  if (arc.generation === 0) return null;
  if (arc.generation === 1) return arc.slot === 0 ? LINE_HUES[0] : LINE_HUES[3];
  const quarter = Math.floor(arc.slot / 2 ** (arc.generation - 2));
  return LINE_HUES[Math.min(3, Math.max(0, quarter))];
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const personHref = (id: string) => `/app/people/${encodeURIComponent(id)}`;

function wedgeLabel(arc: FanArc): string {
  const person = arc.person;
  if (!person) return "";
  // Parents' wedges hold about ten characters on a phone: drop the initial before clipping the surname.
  if (arc.generation === 1) {
    const initialled = `${person.given.charAt(0)}. ${person.surname}`.replace(/^\. /, "").trim();
    return clip(initialled.length <= 10 ? initialled : person.surname || initialled || personName(person), 10);
  }
  return clip(person.surname || person.given || "Unnamed", arc.generation === 2 ? 9 : 8);
}

function Fallback({ message }: { message: string }) {
  return (
    <figure className="min-w-0">
      <PedigreeSketch title="Archival pedigree sketch" className="mx-auto max-w-[360px] text-muted-foreground" />
      <figcaption className="mt-2 flex flex-wrap items-center justify-center gap-x-2 text-center text-sm leading-6 text-muted-foreground">
        <span>{message}</span>
        <Link href="/app/atlas?view=fan" className="inline-flex min-h-11 items-center whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline pointer-fine:min-h-0">
          Open Visual Atlas <span aria-hidden="true">→</span>
        </Link>
      </figcaption>
    </figure>
  );
}

/**
 * A live four-generation half-circle fan of the vault's own family. Each
 * wedge links to its person; the root sits at the centre. Sourced people are
 * inked (solid outline); unsourced people and proposed links are pencilled
 * (dashed). Without a readable snapshot it falls back to a quiet sketch.
 */
export function DashboardFanHero({ snapshot }: { snapshot: AtlasSnapshot | null | undefined }) {
  const resolved = resolveDashboardFan(snapshot);
  if (!resolved) {
    return <Fallback message={snapshot ? "Your fan chart appears here as people and parent links are recorded." : "The family fan could not be drawn just now."} />;
  }
  const { fan, includeProposed, ancestorsShown } = resolved;
  const radius = fan.radius;
  const cx = radius + MARGIN;
  const cy = radius + MARGIN;
  const width = radius * 2 + MARGIN * 2;
  const height = radius + MARGIN * 2;
  const root = fan.arcs.find((arc) => arc.generation === 0)?.person ?? null;

  return (
    <figure className="min-w-0" data-dashboard-fan>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={`Family fan chart, ${fan.generations} generations${root ? ` from ${personName(root)}` : ""}${includeProposed ? ", including proposed links" : ""}`}
        className="mx-auto block h-auto w-full max-w-[440px]"
      >
        {fan.arcs.map((arc) => {
          const path = sectorPath(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
          const person = arc.person;
          if (!person) {
            return (
              <path key={arc.ahnentafel} d={path} fill="none" stroke="var(--pencil-stroke)" strokeOpacity={0.45} strokeWidth={0.75} strokeDasharray="2 3" aria-hidden="true" data-fan-empty />
            );
          }
          const hue = lineageHue(arc);
          const sourced = person.sourceCount > 0;
          const pencilled = !sourced || arc.edgeProposed;
          const label = sectorLabel(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
          const fontSize = arc.generation <= 1 ? 11 : arc.generation === 2 ? 9.5 : 8;
          const name = personName(person);
          // The words drawn in the wedge come first when they are shortened, so the name matches what is seen.
          const drawn = arc.generation === 0
            ? [clip(person.given || person.surname || "Unnamed", 13), person.given && clip(person.surname, 13)].filter(Boolean).join(" ")
            : wedgeLabel(arc);
          const spoken = name.includes(drawn) ? name : `${drawn}, ${name}`;
          return (
            <Link
              key={arc.ahnentafel}
              href={personHref(person.id)}
              aria-label={`${spoken}, ${lifespanLabel(person)}${arc.edgeProposed ? ", proposed relationship" : ""}${sourced ? "" : ", unsourced"}`}
              className="group outline-none"
              data-fan-wedge={arc.generation}
            >
              <path d={path} fill="var(--card)" stroke="none" />
              <path
                d={path}
                fill={hue ?? "var(--surface-2)"}
                fillOpacity={hue ? Math.max(0.16, 0.38 - arc.generation * 0.06) : 1}
                stroke={pencilled ? "var(--pencil-stroke)" : "var(--ink)"}
                strokeOpacity={pencilled ? 0.9 : 0.55}
                strokeWidth={arc.generation === 0 ? 1.25 : 1}
                strokeDasharray={pencilled ? "3 2" : undefined}
                className="transition-[fill-opacity] duration-150 group-hover:[fill-opacity:0.55] group-focus-visible:[fill-opacity:0.55] group-focus-visible:[stroke-width:2.5] group-focus-visible:[stroke:var(--foreground)]"
              />
              {arc.generation === 0 ? (
                <text x={cx} y={cy - 30} textAnchor="middle" fill="var(--foreground)" className="pointer-events-none font-sans" fontSize={11.5} fontWeight={600}>
                  <tspan x={cx}>{clip(person.given || person.surname || "Unnamed", 13)}</tspan>
                  <tspan style={{ fontSize: 0 }}>{" "}</tspan>
                  <tspan x={cx} dy={13}>{person.given && clip(person.surname, 13)}</tspan>
                </text>
              ) : arc.generation === 1 ? (
                <text x={label.x} y={label.y + 4} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill="var(--foreground)" className="pointer-events-none font-sans">
                  {wedgeLabel(arc)}
                </text>
              ) : (
                <text
                  transform={`translate(${label.x} ${label.y}) rotate(${label.rotation})`}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={fontSize}
                  fill="var(--foreground)"
                  className="pointer-events-none font-sans"
                >
                  {wedgeLabel(arc)}
                </text>
              )}
            </Link>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          <span className="tabular-nums">{ancestorsShown}</span> of <span className="tabular-nums">{2 ** fan.generations - 2}</span> ancestors recorded
          {includeProposed ? " · includes proposed links" : ""}
          <span className="hidden sm:inline"> · solid ink: sourced · pencil dash: unsourced or proposed</span>
        </span>
        <Link href={resolved.atlasHref} className="inline-flex min-h-11 items-center whitespace-nowrap text-sm font-semibold text-primary underline-offset-4 hover:underline">
          Open Visual Atlas <span aria-hidden="true">&nbsp;→</span>
        </Link>
      </figcaption>
    </figure>
  );
}

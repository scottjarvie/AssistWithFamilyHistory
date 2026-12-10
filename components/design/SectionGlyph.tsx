import type { ComponentProps } from "react";

const paths = {
  people: "M6 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M1 14v-3c0-3 6-3 6 0v3 M13 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M9 14v-3c0-2 5-2 5 0v3",
  context: "M2 2h12v12H2z M5 5h6 M5 8h6 M5 11h4",
  draft: "M2 13l1-4L11 1l4 4-8 8-5 1 M9 3l4 4",
  review: "M3 2h10v12H3z M5 5l1 1 2-2 M9 5h2 M5 10l1 1 2-2 M9 10h2",
  life: "M8 15V7 M8 10L3 6 M8 7l4-4 M8 4c-5 0-6-4-2-3 1-2 4 0 2 3 M8 7c4 1 7-1 5-4",
  history: "M3 3a6 6 0 1 1-1 7 M3 1v4H0 M8 4v4l3 2",
  overview: "M2 2h5v5H2z M9 2h5v5H9z M2 9h5v5H2z M9 9h5v5H9z",
  sources: "M3 2h8l2 2v10H3z M5 6h5 M5 9h3 M5 12h6",
  claims: "M3 2h10v12H3z M5.5 5.5h.01 M7.5 5.5h3.5 M5.5 8.5h.01 M7.5 8.5h3.5 M5.5 11.5h.01 M7.5 11.5h2",
  timeline: "M4 1v14 M4 3h7 M4 8h5 M4 13h8 M2 3h4 M2 8h4 M2 13h4",
  relationships: "M5 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M15 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M10 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M3 6l4 4 M13 6l-4 4",
  family: "M3 2h4v3H3z M9 2h4v3H9z M5 5v2h6V5 M8 7v3 M6 10h4v3H6z",
  places: "M13 6c0 4-5 8-5 8S3 10 3 6a5 5 0 0 1 10 0 M10 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  memories: "M2 3h12v10H2z M3 11l3-3 2 2 3-4 2 5 M5 6h.01",
  documents: "M5 2h7l2 2v9H5z M12 2v3h2 M2 5v10h9 M7 8h5 M7 10h4",
  stories: "M2 3c3-1 4 0 6 1 2-1 3-2 6-1v10c-3-1-4 0-6 1-2-1-3-2-6-1z M8 4v10",
  research: "M11 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M10 9l4 5 M5 6h4 M7 4v4",
  notes: "M3 2h10v12H3z M5 5h6 M5 8h6 M5 11h3",
  queue: "M2 4h12 M2 8h12 M2 12h7 M12 11l1.5 1.5L16 10",
  imports: "M2 9h3l1 3h4l1-3h3v5H2z M8 1v8 M5 6l3 3 3-3",
} as const;

export type SectionGlyphKind = keyof typeof paths;
export const SECTION_GLYPH_KINDS = Object.keys(paths) as SectionGlyphKind[];

type GlyphProps = ComponentProps<"svg"> & { kind: SectionGlyphKind | (string & {}) };

function isKind(kind: string): kind is SectionGlyphKind {
  return Object.prototype.hasOwnProperty.call(paths, kind);
}

/** Crisp 16px line glyphs for dossier sections and record kinds. Visible names always supply the meaning. */
export function SectionGlyph({ kind, ...props }: GlyphProps) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" shapeRendering="geometricPrecision" aria-hidden="true" data-section-glyph={isKind(kind) ? kind : "sources"} {...props}>
      <path d={isKind(kind) ? paths[kind] : paths.sources} />
    </svg>
  );
}

/** Map an activity or entry kind (e.g. "memories.photo", "place_import") onto its section glyph. */
export function activityGlyphKind(kind: string): SectionGlyphKind {
  if (kind === "imports" || kind.includes("import")) return "imports";
  if (kind.includes("memories") || kind.includes("photos")) return "memories";
  if (kind.includes("relationships")) return "relationships";
  if (kind.includes("places") || kind.includes("location") || kind.includes("building")) return "places";
  if (kind.includes("narrative")) return "stories";
  if (kind.includes("research")) return "research";
  return "sources";
}

export function ActivityGlyph({ kind, ...props }: ComponentProps<"svg"> & { kind: string }) {
  return <SectionGlyph kind={activityGlyphKind(kind)} {...props} />;
}

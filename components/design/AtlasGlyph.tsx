import type { ComponentProps, ReactNode } from "react";
import type { AtlasViewId } from "@/components/atlas/atlasViews";

/**
 * Line drawings for every Visual Atlas view, on a 24px grid. The Record type
 * makes the set exhaustive: adding a view without a glyph fails typecheck.
 */
export const ATLAS_GLYPHS: Record<AtlasViewId, ReactNode> = {
  pedigree: (
    <>
      <rect x="2" y="10" width="5" height="4" rx="1" />
      <rect x="10" y="4.5" width="5" height="4" rx="1" />
      <rect x="10" y="15.5" width="5" height="4" rx="1" />
      <path d="M7 12h1.5v-5.5H10 M8.5 12v5.5H10 M15 6.5h2 M17 4v5 M17 4h4 M17 9h4 M15 17.5h2 M17 15v5 M17 15h4 M17 20h4" />
    </>
  ),
  fan: (
    <>
      <path d="M2.5 19a9.5 9.5 0 0 1 19 0z" />
      <path d="M7 19a5 5 0 0 1 10 0" />
      <path d="M12 9.5V14 M5.3 12.3l3.2 3.2 M18.7 12.3l-3.2 3.2" />
      <circle cx="12" cy="19" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  descendancy: (
    <>
      <circle cx="12" cy="4.5" r="2" />
      <path d="M12 6.5V9 M5.5 9h13 M5.5 9v3 M12 9v3 M18.5 9v3 M5.5 16v2.5 M3 18.5h5 M3 18.5v1.5 M8 18.5v1.5" />
      <circle cx="5.5" cy="14" r="2" />
      <circle cx="12" cy="14" r="2" />
      <circle cx="18.5" cy="14" r="2" />
    </>
  ),
  family: (
    <>
      <rect x="4" y="2.5" width="16" height="19" rx="1.5" />
      <path d="M7 6.5h4 M13 6.5h4 M7 9.5h10 M7 13h10 M7 16h10 M7 19h6" />
    </>
  ),
  timeline: (
    <>
      <path d="M3 3v18 M3 21h18" />
      <path d="M6 7h9 M9 12h11 M6 17h7" strokeWidth="2.25" />
      <path d="M17.5 5v4 M7.5 15v4" strokeDasharray="1 1.5" />
    </>
  ),
  map: (
    <>
      <path d="M2.5 6 8.5 4l7 2 6-2v14l-6 2-7-2-6 2z M8.5 4v14 M15.5 6v14" />
      <path d="M5 13.5c2-3 6-1 7.5-4 1.5-2.5 4-2 5.5-1" strokeDasharray="1.5 1.5" />
    </>
  ),
  origins: (
    <>
      <circle cx="12" cy="9" r="6.5" />
      <path d="M5.5 9h13 M12 2.5c2.2 2 2.2 11 0 13 M12 2.5c-2.2 2-2.2 11 0 13" />
      <path d="M12 15.5V19 M12 19l-3.5 2.5 M12 19l3.5 2.5 M12 19v2.5" />
    </>
  ),
  coverage: (
    <>
      <rect x="3" y="3" width="5" height="5" rx=".75" fill="currentColor" stroke="none" />
      <rect x="9.5" y="3" width="5" height="5" rx=".75" fill="currentColor" fillOpacity=".55" stroke="none" />
      <rect x="16" y="3" width="5" height="5" rx=".75" />
      <rect x="3" y="9.5" width="5" height="5" rx=".75" fill="currentColor" fillOpacity=".55" stroke="none" />
      <rect x="9.5" y="9.5" width="5" height="5" rx=".75" />
      <rect x="16" y="9.5" width="5" height="5" rx=".75" fill="currentColor" fillOpacity=".25" stroke="none" />
      <path d="M3 18.5h18 M3 21h11" />
    </>
  ),
  xray: (
    <>
      <path d="M4 2.5h9l3 3V12 M4 2.5v17h7 M13 2.5v3h3 M7 7h5 M7 10h6 M7 13h3" />
      <circle cx="16" cy="16" r="3.5" />
      <path d="m18.5 18.5 3 3" />
    </>
  ),
  fanclub: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="4" cy="6" r="1.75" />
      <circle cx="20" cy="6" r="1.75" />
      <circle cx="4" cy="18" r="1.75" />
      <circle cx="20" cy="18" r="1.75" />
      <circle cx="12" cy="3" r="1.75" />
      <path d="M5.5 7.1 9.9 10.5 M18.5 7.1l-4.4 3.4 M5.5 16.9l4.4-3.4 M18.5 16.9l-4.4-3.4 M12 4.75V9.5 M5.6 5.2l4.7-1.9" />
    </>
  ),
  detective: (
    <>
      <rect x="2.5" y="3.5" width="19" height="17" rx="1.5" />
      <path d="M7 9l5 5 5-3.5" strokeDasharray="1.5 1.25" />
      <circle cx="7" cy="9" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="14" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="17" cy="10.5" r="1.5" fill="currentColor" stroke="none" />
      <path d="M5 17h4" />
    </>
  ),
  place: (
    <>
      <path d="M17 9.5c0 4.5-5 9.5-5 9.5S7 14 7 9.5a5 5 0 0 1 10 0z" />
      <path d="M12 7v2.75l1.75 1" />
      <path d="M3 21.5h18" />
      <path d="M3.5 6.5a9.5 9.5 0 0 1 2.5-3.5 M20.5 6.5A9.5 9.5 0 0 0 18 3" />
    </>
  ),
};

export type AtlasGlyphProps = Omit<ComponentProps<"svg">, "children"> & {
  view: AtlasViewId;
  /** Give a title only when the glyph stands alone; otherwise it is decorative. */
  title?: string;
  size?: number;
};

export function AtlasGlyph({ view, title, size = 24, ...props }: AtlasGlyphProps) {
  const labelled = Boolean(title);
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-atlas-glyph={view}
      {...(labelled ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
      {...props}
    >
      {ATLAS_GLYPHS[view]}
    </svg>
  );
}

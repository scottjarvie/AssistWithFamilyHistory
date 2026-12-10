import type { AtlasViewId } from "@/components/atlas/atlasViews";

/** Line drawings of each Visual Atlas view, drawn in the current text colour. */
const glyphs: Record<AtlasViewId, React.ReactNode> = {
  pedigree: <><rect x="4" y="13" width="9" height="6" rx="1" /><path d="M13 16h4M17 9v14M17 9h4M17 23h4" /><rect x="21" y="6" width="8" height="6" rx="1" /><rect x="21" y="20" width="8" height="6" rx="1" /><path d="M29 9h3M32 5v8M32 5h3M32 13h3M29 23h3M32 19v8M32 19h3M32 27h3" /><path d="M35 5h8M35 13h8M35 19h8M35 27h8" strokeDasharray="2 2" /></>,
  fan: <><path d="M6 28a18 18 0 0 1 36 0" /><path d="M12 28a12 12 0 0 1 24 0" /><path d="M18 28a6 6 0 0 1 12 0" /><path d="M24 10v12M11.3 15.3l8.5 8.5M36.7 15.3l-8.5 8.5" /></>,
  descendancy: <><rect x="19" y="3" width="10" height="6" rx="1" /><path d="M24 9v5M10 14h28M10 14v4M24 14v4M38 14v4" /><rect x="5" y="18" width="10" height="6" rx="1" /><rect x="19" y="18" width="10" height="6" rx="1" /><rect x="33" y="18" width="10" height="6" rx="1" /><path d="M10 24v3M38 24v3" strokeDasharray="2 2" /></>,
  family: <><rect x="8" y="3" width="32" height="26" rx="2" /><path d="M8 11h32M14 7h10M13 16h22M13 20h22M13 24h14" /></>,
  timeline: <><path d="M4 28h40" /><path d="M8 8h22M14 15h26M6 22h16" strokeWidth="3" /><path d="M24 4v24" strokeDasharray="2 2" /></>,
  map: <><path d="M4 7l12-3 16 3 12-3v21l-12 3-16-3-12 3z" /><path d="M10 20c5-1 6-9 12-9s7 6 14 4" strokeDasharray="2 2" /><circle cx="10" cy="20" r="1.8" /><circle cx="36" cy="15" r="1.8" /></>,
  xray: <><rect x="6" y="4" width="22" height="24" rx="2" /><path d="M11 10h12M11 15h12M11 20h7" /><circle cx="32" cy="20" r="6" /><path d="M36.5 24.5L42 30" /></>,
  fanclub: <><circle cx="24" cy="16" r="4" /><path d="M20.5 14L10 8M27.5 14L38 8M20.5 18L10 25M27.5 18L38 25M24 20v7" /><circle cx="8" cy="7" r="2.5" /><circle cx="40" cy="7" r="2.5" /><circle cx="8" cy="26" r="2.5" /><circle cx="40" cy="26" r="2.5" /><circle cx="24" cy="29" r="2" /></>,
  detective: <><rect x="4" y="3" width="40" height="26" rx="2" /><path d="M12 10l12 12 12-9" strokeDasharray="2 2" /><circle cx="12" cy="10" r="2" /><circle cx="24" cy="22" r="2" /><circle cx="36" cy="13" r="2" /></>,
  place: <><path d="M24 27s-8-7.5-8-13a8 8 0 0 1 16 0c0 5.5-8 13-8 13z" /><circle cx="24" cy="14" r="3" /><path d="M6 27h10M32 27h10M6 24v6M42 24v6" /></>,
};

export function AtlasGlyph({ view, className = "" }: { view: AtlasViewId; className?: string }) {
  return <svg viewBox="0 0 48 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>{glyphs[view]}</svg>;
}

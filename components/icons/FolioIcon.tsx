import type { CSSProperties } from "react";
import { GLYPHS, STROKE_OVERRIDES, type FolioIconId } from "./glyphs.generated";

export type { FolioIconId } from "./glyphs.generated";

/**
 * One duotone glyph from the Assist Icon Pack, in Family History's archival
 * navy, sepia and parchment.
 *
 * Draws the same SVG as the pack's `PackIcon`, but only the glyphs listed in
 * `subset.json` exist, so a page never carries all 380. Works in server and
 * client components. Colours come from the `--icon-*` roles that `.folio-icon`
 * sets in `icon-pack.css`.
 *
 * Decorative by default. Pass `label` only when no adjacent text says the same.
 */
export function FolioIcon({ id, size = 24, label, className }: {
  id: FolioIconId;
  size?: number;
  label?: string;
  className?: string;
}) {
  const known = Object.hasOwn(GLYPHS, id);
  const stroke = known ? STROKE_OVERRIDES[id] : undefined;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size}
      fill="none" stroke="var(--icon-ink, currentColor)" strokeWidth="var(--icon-stroke-width, 1.5)"
      strokeLinecap="round" strokeLinejoin="round" focusable="false"
      role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}
      className={className ? `folio-icon ${className}` : "folio-icon"}
      data-icon={id}
      style={stroke === undefined ? undefined : ({ "--icon-stroke-width": stroke } as CSSProperties)}>
      {label && <title>{label}</title>}
      {known ? GLYPHS[id] : <circle cx="12" cy="12" r="7" />}
    </svg>
  );
}

import { SafeLink as Link } from "@/components/layout/SafeLink";
import type { ReactNode } from "react";
import { SectionGlyph, type SectionGlyphKind } from "./SectionGlyph";

export interface SectionHeaderAction {
  href: string;
  label: string;
  /** Spoken name when the visible label is short ("All" → "All people"). */
  ariaLabel?: string;
}

export interface SectionHeaderProps {
  /** Id of the h2; pair it with `aria-labelledby` on the section. */
  id: string;
  title: ReactNode;
  glyph?: SectionGlyphKind;
  /** A count pill. Zero renders as an outlined pill. */
  count?: number;
  /** Spoken label for the count ("6 people"); required whenever `count` is set. */
  countLabel?: string;
  /** Shown as text in the pill instead of the bare number (e.g. "1,200+"). */
  countText?: string;
  action?: SectionHeaderAction;
  /** Further destinations, kept beside the main action (Law 31 fix 1). */
  extraActions?: SectionHeaderAction[];
  /** A custom control after the rule, such as a help toggle. */
  trailing?: ReactNode;
  /** One quiet line under the head, e.g. the time period behind a count. */
  sub?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
}

/**
 * Ledger-line section header (Taste Law 31): glyph · display heading · count
 * pill · hairline that fades right · right-aligned action. No frame or tint;
 * space and type separate sections. At 320px the rule collapses first, then
 * the glyph drops, and only then may the title wrap (see section-header.css).
 */
export function SectionHeader({
  id, title, glyph, count, countLabel, countText, action, extraActions = [], trailing, sub, headingLevel = 2, className = "",
}: SectionHeaderProps) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const actions = action ? [action, ...extraActions] : extraActions;
  return (
    <div className={`fh-sh ${className}`}>
      <div className="fh-sh-head">
        {glyph ? <SectionGlyph kind={glyph} className="fh-sh-glyph" aria-hidden="true" /> : null}
        <Heading id={id} className="fh-sh-title">{title}</Heading>
        {typeof count === "number" ? (
          <span className="fh-sh-count" data-zero={count === 0 ? "" : undefined} role="img" aria-label={countLabel ?? String(count)}>
            {countText ?? count.toLocaleString("en-US")}
          </span>
        ) : null}
        <span className="fh-sh-rule" aria-hidden="true" />
        {actions.map(item => (
          <Link key={item.href} href={item.href} className="fh-sh-act" aria-label={item.ariaLabel}>
            {item.label}<span aria-hidden="true">›</span>
          </Link>
        ))}
        {trailing}
      </div>
      {sub ? <p className="fh-sh-sub">{sub}</p> : null}
    </div>
  );
}

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One titled band of a record workspace. Sections are separated by a rule and
 * whitespace rather than wrapped in a card, so records inside them (sources,
 * relatives, tasks) can be the only boxes on the page.
 */
export function WorkspaceSection({ id, title, description, action, children, className, tone }: {
  id?: string; title: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
  /** "attention" adds a quiet annotation rule for review-needed work. */
  tone?: "attention";
}) {
  return <section id={id} className={cn("min-w-0 scroll-mt-20", tone === "attention" && "border-l-2 border-annotation pl-4", className)}>
    <header className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 className="text-2xl font-semibold leading-tight">{title}</h2>
        {description && <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>}
      </div>
      {action}
    </header>
    {children}
  </section>;
}

/** Sentence-case a stored status such as "needs_review" → "Needs review". */
export function statusLabel(value: string) {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

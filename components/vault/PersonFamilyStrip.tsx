import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import type { Relative } from "@/components/vault/PersonHeader";

const GROUPS = [
  { id: "parent", label: "Parents" },
  { id: "partner", label: "Partners" },
  { id: "child", label: "Children" },
  { id: "sibling", label: "Siblings" },
] as const;
const SHOWN = 3;

/** Immediate family as clickable name pills: parents, spouses, children, then siblings. */
export function PersonFamilyStrip({ relatives }: { relatives: readonly Relative[] }) {
  const live = relatives.filter(relative => !relative.rejected);
  const groups = GROUPS.map(group => {
    // Guardianship is not parenthood: guardians and wards stay in the Relationships tab.
    const people = live.filter(relative => relative.role.group === group.id && relative.role.qualifier !== "guardian");
    // "Spouses" only when every partner is recorded as a spouse; otherwise the neutral "Partners".
    const label = group.id === "partner" && people.length && people.every(relative => /spouse|husband|wife/i.test(relative.role.label)) ? "Spouses" : group.label;
    return { ...group, label, people };
  }).filter(group => group.people.length);
  if (!groups.length) return null;
  return <dl className="mt-3 space-y-1.5" aria-label="Immediate family">
    {groups.map(group => <div key={group.id} className="flex min-w-0 flex-wrap items-baseline gap-1.5">
      <dt className="w-14 shrink-0 text-xs text-muted-foreground">{group.label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap gap-1">
        {group.people.slice(0, SHOWN).map(relative => <SafeLink key={relative.id} href={relative.href} title={relative.role.needsReview ? `${relative.role.label}, waiting for your review` : relative.role.label}
          className={`inline-flex min-h-7 max-w-full items-center truncate rounded-full border px-2 text-xs hover:bg-muted ${relative.role.needsReview ? "border-dashed border-pencil text-muted-foreground" : "border-border text-foreground"}`}>{relative.name}</SafeLink>)}
        {group.people.length > SHOWN ? <SafeAnchor href="#record-section-relationships" className="inline-flex min-h-8 items-center rounded-full px-2 text-xs text-primary hover:underline">+{group.people.length - SHOWN} more</SafeAnchor> : null}
      </dd>
    </div>)}
  </dl>;
}

import { SafeLink as Link } from "@/components/layout/SafeLink";
import { SectionGlyph } from "@/components/design/SectionGlyph";
import { formatAnniversaryDate, formatOffset, type OnThisDayResult } from "@/lib/vault/onThisDay";

const personHref = (id: string) => `/app/people/${encodeURIComponent(id)}`;

/**
 * An editorial ledger of real vault anniversaries. Only confirmed deceased
 * people reach this list (see lib/vault/onThisDay.ts). When nothing matches it
 * says so in one calm line and never invents an anniversary.
 */
export function OnThisDayCard({ result, available = true }: { result: OnThisDayResult; available?: boolean }) {
  const heading = result.mode === "week" ? "Coming up this week" : "On this day";
  return (
    <section aria-labelledby="on-this-day-title" className="border-t border-border pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="on-this-day-title" className="flex items-center gap-2 font-display text-2xl font-semibold leading-tight text-foreground">
          <SectionGlyph kind="history" className="h-4 w-4 text-muted-foreground" />
          {heading}
        </h2>
        <p className="text-xs text-muted-foreground">From exact dates of ancestors recorded as deceased</p>
      </div>
      {result.items.length ? (
        <ol className="mt-2 divide-y divide-border">
          {result.items.map((item) => (
            <li key={item.key} className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[4.25rem_minmax(0,1fr)_auto]">
              <p className="row-span-2 font-display text-3xl leading-none tabular-nums text-foreground sm:row-span-1">{item.year}</p>
              <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                <p className="text-sm text-foreground">
                  <span className="font-semibold">{item.kind}</span>
                  <span className="text-muted-foreground"> · </span>
                  {item.people.map((person, index) => (
                    <span key={person.id}>
                      {index > 0 ? <span className="text-muted-foreground"> &amp; </span> : null}
                      <Link href={personHref(person.id)} className="text-primary underline-offset-4 hover:underline">{person.name}</Link>
                    </span>
                  ))}
                </p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                  {formatAnniversaryDate(item)}
                  {item.place ? <> · {item.place}</> : null}
                </p>
              </div>
              <p className="col-start-2 font-mono text-xs tabular-nums text-muted-foreground sm:col-start-3 sm:self-center sm:text-right">
                {item.yearsAgo} {item.yearsAgo === 1 ? "year" : "years"} ago
                {result.mode === "week" ? <> · {formatOffset(item.offsetDays)}</> : null}
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {available
            ? "No recorded anniversaries fall this week. Exact birth, marriage, death and burial dates of deceased ancestors appear here when they come round."
            : "Anniversaries appear here once your family records can be read."}
        </p>
      )}
    </section>
  );
}

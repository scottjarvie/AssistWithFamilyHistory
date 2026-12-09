"use client";

import { useMemo } from "react";
import { Printer } from "lucide-react";
import { buildFamilyGroupSheet, type SheetPerson } from "@/lib/atlas/family";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import { ProofBadge, type AtlasViewProps } from "./AtlasParts";

const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  .atlas-print-sheet, .atlas-print-sheet * { visibility: visible !important; }
  .atlas-print-sheet { position: absolute; inset: 0 auto auto 0; width: 100%; border: 0 !important; box-shadow: none !important; background: #fff !important; color: #111 !important; }
  .atlas-print-sheet .print-hidden { display: none !important; }
}`;

const CONFIDENCE_LABEL: Record<string, string> = { very_high: "Very high", high: "High", medium: "Medium", low: "Low", very_low: "Very low" };

function Vital({ label, date, place }: { label: string; date: string | null; place: string | null }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr] gap-2 border-t border-border py-1.5 text-sm first:border-t-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{[date, place].filter(Boolean).join(" · ") || <span className="text-muted-foreground">Not recorded</span>}</dd>
    </div>
  );
}

function PersonPanel({ title, row, onSelect, selectedId }: { title: string; row: SheetPerson | null; onSelect: (id: string) => void; selectedId: string | null }) {
  if (!row) {
    return (
      <div className="rounded-md border border-dashed border-border p-3">
        <p className="font-mono text-[11px] text-muted-foreground">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">Not recorded</p>
      </div>
    );
  }
  const { person } = row;
  return (
    <div className={`rounded-md border p-3 ${person.id === selectedId ? "border-primary" : "border-border"}`}>
      <p className="font-mono text-[11px] text-muted-foreground">{title}</p>
      <button type="button" onClick={() => onSelect(person.id)} className="mt-0.5 min-h-9 text-left font-display text-xl font-semibold text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary">
        {personName(person)}
      </button>
      <dl className="mt-1">
        <Vital label="Born" date={person.birthDate ?? (person.birthYear ? String(person.birthYear) : null)} place={row.birthPlace} />
        {person.living ? (
          <div className="grid grid-cols-[4.5rem_1fr] gap-2 border-t border-border py-1.5 text-sm"><dt className="text-muted-foreground">Died</dt><dd className="text-muted-foreground">Living</dd></div>
        ) : (
          <Vital label="Died" date={person.deathDate ?? (person.deathYear ? String(person.deathYear) : null)} place={row.deathPlace} />
        )}
      </dl>
      <div className="mt-2 print-hidden"><ProofBadge state={person.proofState} /></div>
    </div>
  );
}

export function FamilyGroupSheetView({ snapshot, focusId, selectedId, onSelect, onFocus }: AtlasViewProps) {
  const sheet = useMemo(() => buildFamilyGroupSheet(snapshot, focusId), [snapshot, focusId]);
  if (!sheet.focus) return <p className="text-sm text-muted-foreground">Choose a person to open their family group sheet.</p>;
  const father = sheet.parents.find((row) => row.role === "Father") ?? sheet.parents[0] ?? null;
  const mother = sheet.parents.find((row) => row.role === "Mother") ?? sheet.parents.find((row) => row !== father) ?? null;
  return (
    <section aria-labelledby="sheet-heading" className="grid gap-3">
      <style>{PRINT_CSS}</style>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="sheet-heading" className="font-display text-2xl font-semibold text-foreground">Family Group Sheet</h2>
          <p className="text-sm text-muted-foreground">One archival sheet for {personName(sheet.focus.person)}: parents, each marriage, every child in birth order and the citations behind them.</p>
        </div>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted">
          <Printer className="size-4" aria-hidden="true" /> Print sheet
        </button>
      </header>
      <article className="atlas-print-sheet folio-tray p-4 sm:p-6">
        <header className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-foreground/70 pb-2">
          <h3 className="font-display text-3xl font-semibold text-foreground">{personName(sheet.focus.person)}</h3>
          <p className="font-mono text-xs text-muted-foreground">Family group sheet · {lifespanLabel(sheet.focus.person)}</p>
        </header>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <PersonPanel title="Father" row={father} onSelect={onSelect} selectedId={selectedId} />
          <PersonPanel title="Mother" row={mother} onSelect={onSelect} selectedId={selectedId} />
        </div>
        <div className="mt-3">
          <PersonPanel title="Focus person" row={sheet.focus} onSelect={onSelect} selectedId={selectedId} />
          {sheet.siblings.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Siblings: {sheet.siblings.map((sibling, i) => (
                <span key={sibling.id}>{i > 0 && ", "}<button type="button" onClick={() => onSelect(sibling.id)} className="text-foreground hover:underline">{personName(sibling)}</button> <span className="font-mono text-xs">({lifespanLabel(sibling)})</span></span>
              ))}
            </p>
          )}
        </div>
        {sheet.families.length === 0 && <p className="mt-4 text-sm text-muted-foreground">No spouse or children are recorded.</p>}
        {sheet.families.map((family, i) => (
          <section key={family.spouse?.person.id ?? `unknown-${i}`} className="mt-5 break-inside-avoid">
            <h4 className="border-b border-border pb-1 font-display text-xl font-semibold text-foreground">
              {family.spouse ? `Marriage ${i + 1}` : "Children with other parent not recorded"}
            </h4>
            <div className="mt-2 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
              <div>
                {family.spouse && <PersonPanel title="Spouse" row={family.spouse} onSelect={onSelect} selectedId={selectedId} />}
                {family.marriage && (
                  <p className="mt-2 text-sm text-foreground">
                    <span className="text-muted-foreground">Married</span> {[family.marriage.date ?? family.marriage.year, family.marriage.place].filter(Boolean).join(" · ") || "date not recorded"}
                  </p>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] border-collapse text-sm">
                  <caption className="sr-only">Children in birth order</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-1 pr-2 font-medium">#</th>
                      <th scope="col" className="py-1 pr-2 font-medium">Child</th>
                      <th scope="col" className="py-1 pr-2 font-medium">Born</th>
                      <th scope="col" className="py-1 pr-2 font-medium">Died</th>
                      <th scope="col" className="py-1 text-right font-medium">Spouses</th>
                    </tr>
                  </thead>
                  <tbody>
                    {family.children.length === 0 && (
                      <tr><td colSpan={5} className="py-2 text-muted-foreground">No children recorded</td></tr>
                    )}
                    {family.children.map((child, n) => (
                      <tr key={child.person.id} className="border-b border-border/70 align-top">
                        <td className="py-1.5 pr-2 font-mono text-xs text-muted-foreground">{n + 1}</td>
                        <td className="py-1.5 pr-2">
                          <button type="button" onClick={() => onSelect(child.person.id)} onDoubleClick={() => onFocus(child.person.id)} className="text-left font-medium text-foreground hover:underline">{personName(child.person)}</button>
                        </td>
                        <td className="py-1.5 pr-2 text-foreground">{[child.person.birthDate ?? child.person.birthYear, child.birthPlace].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="py-1.5 pr-2 text-foreground">{child.person.living ? "Living" : [child.person.deathDate ?? child.person.deathYear, child.deathPlace].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="py-1.5 text-right font-mono text-xs">{child.spouseCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ))}
        {sheet.events.length > 0 && (
          <section className="mt-5 break-inside-avoid">
            <h4 className="border-b border-border pb-1 font-display text-xl font-semibold text-foreground">Recorded events</h4>
            <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
              {sheet.events.map((event) => (
                <li key={event.id} className="flex gap-2"><span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">{event.year ?? "—"}</span><span className="text-foreground">{event.label}{event.placeName ? ` · ${event.placeName}` : ""}</span></li>
              ))}
            </ul>
          </section>
        )}
        <section className="mt-5 break-inside-avoid">
          <h4 className="border-b border-border pb-1 font-display text-xl font-semibold text-foreground">Citations <span className="font-mono text-sm font-normal text-muted-foreground">{sheet.citations.length}</span></h4>
          {sheet.citations.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No citations are linked to anyone on this sheet yet.</p>
          ) : (
            <ol className="mt-2 grid gap-2 text-sm">
              {sheet.citations.map((row, n) => (
                <li key={row.citation.id} className="grid grid-cols-[1.5rem_1fr] gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{n + 1}.</span>
                  <span>
                    <span className="font-medium text-foreground">{row.sourceTitle}</span>
                    {row.citation.page && <span className="text-muted-foreground">, {row.citation.page}</span>}
                    <span className="ml-2 font-mono text-[11px] text-muted-foreground">{CONFIDENCE_LABEL[row.citation.confidence]} confidence · {row.citation.isEvidence ? "evidence" : "conclusion"}</span>
                    <span className="block text-xs text-muted-foreground">Supports: {row.supports.join("; ")}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </article>
    </section>
  );
}

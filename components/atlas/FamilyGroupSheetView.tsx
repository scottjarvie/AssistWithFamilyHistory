"use client";

import { useMemo } from "react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { HelpToggle, TrustGlyph, TrustMark, type HelpLegendItem } from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { buildFamilyGroupSheet, type SheetPerson } from "@/lib/atlas/family";
import { indexAtlas, lifespanLabel, personName, spousesOf } from "@/lib/atlas/graph";
import type { AtlasPerson, AtlasRelationship } from "@/lib/atlas/types";
import { personHref, type AtlasViewProps } from "./AtlasParts";
import {
  collectFamilyCitations,
  coupleFactsFor,
  familySheetHref,
  findRelationshipById,
  personSourcesHref,
  personTrustLabel,
  personTrustStatus,
  placeParentsInSlots,
  resolveChildRole,
  resolveParentRole,
  resolveSiblingRole,
  resolveSpouseRole,
} from "./FamilySheetPage";

const FAMILY_CARD_LEGEND: HelpLegendItem[] = [
  { mark: <TrustGlyph status="sourced" />, label: "Solid ink: person backed by recorded sources" },
  { mark: <TrustGlyph status="unsourced" />, label: "Dashed pencil: unsourced person or proposed link" },
  { mark: <TrustGlyph status="conflict" />, label: "Red pencil: open conflicting claims" },
  { mark: <TrustGlyph status="hearsay" />, label: "Quotation marks: family memory or hearsay" },
];

function compactLifespan(person: AtlasPerson): string {
  if (person.livingStatusUnknown) {
    if (person.deathYear !== null) return `${person.birthYear ?? "?"}–${person.deathYear} · Living status unknown`;
    return person.birthYear !== null ? `b. ${person.birthYear} · Living status unknown` : "Living status unknown";
  }
  return lifespanLabel(person);
}

function vitalPlaceLine(row: SheetPerson): string | null {
  const birth = row.birthPlace;
  const death = row.person.living || row.person.livingStatusUnknown ? null : row.deathPlace;
  if (birth && death && birth !== death) return `${birth} → ${death}`;
  return birth ?? death ?? null;
}

function plural(count: number, singular: string, pluralWord = `${singular}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? singular : pluralWord}`;
}

function VerticalConnector({ dashed = false, splitTop = false }: { dashed?: boolean; splitTop?: boolean }) {
  return (
    <div aria-hidden="true" className="flex flex-col items-center py-0.5">
      {splitTop && (
        <div className="hidden w-1/2 items-end justify-between sm:flex">
          <span className={`h-2.5 w-1/2 border-b border-l rounded-bl-sm ${dashed ? "border-dashed border-pencil-stroke" : "border-border-strong"}`} />
          <span className={`h-2.5 w-1/2 border-b border-r rounded-br-sm ${dashed ? "border-dashed border-pencil-stroke" : "border-border-strong"}`} />
        </div>
      )}
      <span className={`h-5 border-l ${dashed ? "border-dashed border-pencil-stroke" : "border-border-strong"}`} />
    </div>
  );
}

function FamilyMemberCard({
  roleLabel,
  metaLine,
  row,
  proposed = false,
  isFocus = false,
  isSelected = false,
  onSelect,
  onFocus,
}: {
  roleLabel: string;
  metaLine?: string | null;
  row: SheetPerson | null;
  proposed?: boolean;
  isFocus?: boolean;
  isSelected?: boolean;
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
}) {
  if (!row) {
    return (
      <div className="rounded-md border border-dashed border-border-subtle bg-surface-1/50 p-3">
        <p className="font-mono text-[11px] text-muted-foreground">{roleLabel}</p>
        <p className="mt-1 text-sm text-muted-foreground">Not recorded</p>
      </div>
    );
  }
  const { person } = row;
  const placeSummary = vitalPlaceLine(row);
  const name = personName(person);

  return (
    <div
      className={`group rounded-md border p-3 transition-colors ${
        isSelected
          ? "border-primary bg-surface-2/60"
          : proposed
            ? "border-dashed border-pencil-stroke bg-surface-1/70"
            : isFocus
              ? "border-border-strong bg-surface-1 border-l-2 border-l-primary"
              : "border-border-subtle bg-card hover:border-border"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="font-mono text-[11px] text-muted-foreground">
          <span>{roleLabel}</span>
          {proposed && (
            <span className="ml-1.5 text-pencil">
              <span aria-hidden="true">✎ </span>Proposed
            </span>
          )}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          <TrustMark status={personTrustStatus(person)} label={personTrustLabel(person)} />
          <SafeLink
            href={personHref(person.id)}
            aria-label={`Open dossier for ${name}`}
            className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:size-11"
          >
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </SafeLink>
        </div>
      </div>

      <button
        type="button"
        aria-pressed={isSelected}
        onClick={() => onSelect(person.id)}
        onDoubleClick={() => onFocus(person.id)}
        className={`mt-0.5 flex min-h-11 w-full items-center py-1 text-left font-display font-semibold leading-snug text-foreground hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0 pointer-fine:py-0 ${
          isFocus ? "text-xl" : "text-lg"
        }`}
      >
        {name}
      </button>

      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{compactLifespan(person)}</p>
      {metaLine && <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{metaLine}</p>}
      {placeSummary && <p className="mt-0.5 truncate text-xs text-muted-foreground">{placeSummary}</p>}

      {person.sourceCount > 0 && (
        <div className="mt-2 pt-1.5 border-t border-border-subtle/70">
          <SafeLink
            href={personSourcesHref(person.id)}
            className="inline-flex min-h-11 min-w-11 items-center gap-1 font-mono text-[11px] text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0 pointer-fine:min-w-0"
          >
            <span>{plural(person.sourceCount, "source")}</span>
            <span aria-hidden="true">→</span>
          </SafeLink>
        </div>
      )}
    </div>
  );
}

function ChildRowCard({
  roleLabel,
  row,
  proposed,
  marriageCount,
  childCount,
  isSelected,
  onSelect,
  onFocus,
}: {
  roleLabel: string;
  row: SheetPerson;
  proposed: boolean;
  marriageCount: number;
  childCount: number;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
}) {
  const { person } = row;
  const name = personName(person);
  const familyCues = [
    marriageCount > 0 ? plural(marriageCount, "marriage") : null,
    childCount > 0 ? plural(childCount, "child", "children") : null,
  ].filter(Boolean);

  return (
    <div
      className={`relative rounded-md border px-3 py-2.5 transition-colors ${
        isSelected
          ? "border-primary bg-surface-2/60"
          : proposed
            ? "border-dashed border-pencil-stroke bg-surface-1/70"
            : "border-border-subtle bg-surface-1/40 hover:border-border hover:bg-surface-1"
      }`}
    >
      {/* Full-card sibling select target (avoids nested interactive elements) */}
      <button
        type="button"
        aria-label={`Select ${name} in dossier`}
        aria-pressed={isSelected}
        onClick={() => onSelect(person.id)}
        onDoubleClick={() => onFocus(person.id)}
        className="absolute inset-0 rounded-md focus-visible:outline-2 focus-visible:outline-primary"
      />
      <div className="pointer-events-none relative flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
            <span>{roleLabel}</span>
            {proposed && (
              <span className="text-pencil">
                <span aria-hidden="true">✎ </span>Proposed
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <SafeLink
              href={personHref(person.id)}
              className="pointer-events-auto relative z-10 inline-flex min-h-11 min-w-11 items-center gap-1 py-1 font-display text-base font-semibold leading-snug text-foreground hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0 pointer-fine:min-w-0 pointer-fine:py-0"
            >
              <span>{name}</span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </SafeLink>
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            <span>{compactLifespan(person)}</span>
            {familyCues.length > 0 && <span> · {familyCues.join(" · ")}</span>}
          </p>
        </div>
        <div className="pointer-events-auto relative z-10 flex shrink-0 flex-col items-end gap-1">
          <TrustMark status={personTrustStatus(person)} label={personTrustLabel(person)} />
          {person.sourceCount > 0 && (
            <SafeLink
              href={personSourcesHref(person.id)}
              className="inline-flex min-h-11 min-w-11 items-center justify-end font-mono text-[10px] text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0 pointer-fine:min-w-0"
            >
              {person.sourceCount} src
            </SafeLink>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Compact 3-tier Visual Family Card inside Visual Atlas:
 *   Tier 1: Parents
 *   Tier 2: Focus & Spouse(s) with marriage facts
 *   Tier 3: Children in birth order with true roles and compact cues
 *
 * Full printable Family Group Sheet and marriage/family citations live on
 * `/app/families/[familyId]`, keeping Visual Atlas crisp and scannable.
 */
export function FamilyGroupSheetView({
  snapshot,
  focusId,
  selectedId,
  includeProposed = false,
  onSelect,
  onFocus,
}: AtlasViewProps) {
  const index = useMemo(() => indexAtlas(snapshot, includeProposed), [snapshot, includeProposed]);
  const relById = useMemo(() => findRelationshipById(snapshot), [snapshot]);
  const sheet = useMemo(
    () => buildFamilyGroupSheet(snapshot, focusId, { includeProposed }),
    [snapshot, focusId, includeProposed],
  );
  const familyCitations = useMemo(
    () => collectFamilyCitations(snapshot, sheet, { includeProposed, redactLiving: false }).citations,
    [snapshot, sheet, includeProposed],
  );

  if (!sheet.focus) {
    return <p className="text-sm text-muted-foreground">Choose a person to open their family group sheet.</p>;
  }

  const focus = sheet.focus.person;
  const { leftParent, rightParent, additionalParents } = placeParentsInSlots(sheet.parents);
  const leftRole = leftParent
    ? resolveParentRole(index, relById, focus.id, leftParent.person, leftParent.proposed).label
    : "Father";
  const rightRole = rightParent
    ? resolveParentRole(index, relById, focus.id, rightParent.person, rightParent.proposed).label
    : "Mother";

  const spouseLinks = spousesOf(index, focus.id);
  const spouseRelByPersonId = new Map<string, AtlasRelationship | undefined>(
    spouseLinks.map(({ person: sp, link }) => [sp.id, relById.get(link.relationshipId)]),
  );

  const spouseFamilies = sheet.families.filter((family) => family.spouse !== null);
  const allChildrenCount = sheet.families.reduce((sum, family) => sum + family.children.length, 0);
  const childGroups = sheet.families.filter((family) => family.children.length > 0);
  const sheetLinkHref = familySheetHref(focus.id, includeProposed);
  const allParentsProposed = sheet.parents.length > 0 && sheet.parents.every((parent) => parent.proposed);
  const allChildrenProposed =
    allChildrenCount > 0 &&
    sheet.families.every((family) => family.children.every((child) => child.proposed));

  const establishedParentIds = new Set(sheet.parents.map((p) => p.person.id));
  const establishedSpouseIds = new Set(sheet.families.flatMap((f) => (f.spouse ? [f.spouse.person.id] : [])));
  const establishedChildIds = new Set(sheet.families.flatMap((f) => f.children.map((c) => c.person.id)));
  const pendingParents = sheet.proposedRelatives.parents.filter((p) => !establishedParentIds.has(p.id));
  const pendingSpouses = sheet.proposedRelatives.spouses.filter((p) => !establishedSpouseIds.has(p.id));
  const pendingChildren = sheet.proposedRelatives.children.filter((p) => !establishedChildIds.has(p.id));
  const hasPendingProposed =
    !includeProposed && (pendingParents.length > 0 || pendingSpouses.length > 0 || pendingChildren.length > 0);
  const cappedTables = (Object.entries(snapshot.limits) as [string, { capped: boolean }][])
    .filter(([, state]) => state.capped)
    .map(([table]) => table);
  const partialSnapshot = snapshot.capped || cappedTables.length > 0;
  const allSpouseFamiliesAreMarriages =
    spouseFamilies.length === 0 ||
    spouseFamilies.every((family) => {
      const sp = family.spouse!;
      const rel = spouseRelByPersonId.get(sp.person.id);
      return resolveSpouseRole(rel, sp.person, family.spouseProposed, index, focus.id).label !== "Partner";
    });

  return (
    <section aria-labelledby="family-heading" className="grid gap-3">
      {/* Compact top action row (single sr-only heading — zero duplicate visible <h2>) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="family-heading" className="sr-only">Family Group Sheet</h2>
        <p className="font-mono text-xs text-muted-foreground">
          {personName(focus)} · {compactLifespan(focus)}
          {sheet.includesProposed ? " · includes proposed" : ""}
        </p>
        <div className="flex items-center gap-2">
          <SafeLink
            href={sheetLinkHref}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-subtle bg-card px-3 text-sm font-medium text-primary transition-colors hover:border-border hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
          >
            <span>Full printable sheet</span>
            <span aria-hidden="true">→</span>
          </SafeLink>
          <HelpToggle
            label="About this Family Card and Ink & Pencil marks"
            title="Visual Family Card"
            legend={FAMILY_CARD_LEGEND}
          >
            <p>
              Three-generation family card around {personName(focus)}: parents above, spouse(s) beside, children below.
            </p>
            <p>
              Tap a person to inspect their dossier, double-tap to recenter, or open the full printable sheet for marriage facts, citations and print-ready living redaction.
            </p>
          </HelpToggle>
        </div>
      </div>

      {/* Archival 3-tier Visual Family Card */}
      <article className="rounded-lg border border-border-subtle bg-card p-4 shadow-xs sm:p-6">
        {cappedTables.length > 0 && (
          <p
            role="status"
            className="mb-4 rounded-md border border-dashed border-annotation/70 bg-annotation-surface/50 px-3 py-2 text-xs text-foreground"
          >
            <strong className="font-semibold">Partial snapshot:</strong> loaded records hit the Atlas limit for{" "}
            <span className="font-mono">{cappedTables.join(", ")}</span>, so some relatives, events or citations may not appear here.
          </p>
        )}
        {/* Tier 1: Parents */}
        <section aria-label="Parents">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Parents</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FamilyMemberCard
              roleLabel={leftRole}
              row={leftParent}
              proposed={leftParent?.proposed}
              isSelected={leftParent?.person.id === selectedId}
              onSelect={onSelect}
              onFocus={onFocus}
            />
            <FamilyMemberCard
              roleLabel={rightRole}
              row={rightParent}
              proposed={rightParent?.proposed}
              isSelected={rightParent?.person.id === selectedId}
              onSelect={onSelect}
              onFocus={onFocus}
            />
            {additionalParents.map((row) => (
              <FamilyMemberCard
                key={row.person.id}
                roleLabel={resolveParentRole(index, relById, focus.id, row.person, row.proposed).label}
                row={row}
                proposed={row.proposed}
                isSelected={row.person.id === selectedId}
                onSelect={onSelect}
                onFocus={onFocus}
              />
            ))}
          </div>
        </section>

        <VerticalConnector dashed={allParentsProposed} splitTop={Boolean(leftParent && rightParent)} />

        {/* Tier 2: Focus & Spouse(s) */}
        <section aria-label="Focus person and spouses">
          {spouseFamilies.length === 0 && (
            <div className="mx-auto max-w-md">
              <FamilyMemberCard
                roleLabel="Focus"
                row={sheet.focus}
                isFocus
                isSelected={focus.id === selectedId}
                onSelect={onSelect}
                onFocus={onFocus}
              />
            </div>
          )}

          {spouseFamilies.length === 1 && (() => {
            const family = spouseFamilies[0]!;
            const spouse = family.spouse!;
            const spouseRel = spouseRelByPersonId.get(spouse.person.id);
            const spouseRole = resolveSpouseRole(spouseRel, spouse.person, family.spouseProposed, index, focus.id);
            const facts = coupleFactsFor(index, spouseRel, focus.id, spouse.person.id, family.marriage);
            const marriageFact = facts.find((f) => f.kind === "marriage") ?? null;
            const divorceFact = facts.find((f) => f.kind === "divorce") ?? null;
            const otherFact = facts.find((f) => f.kind === "other") ?? null;
            const marriageSummary = marriageFact
              ? [marriageFact.date, marriageFact.place].filter(Boolean).join(" · ")
              : null;
            const otherSummary = otherFact
              ? [otherFact.label, otherFact.date, otherFact.place].filter(Boolean).join(" · ")
              : null;

            return (
              <div className="grid items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                <FamilyMemberCard
                  roleLabel="Focus"
                  row={sheet.focus}
                  isFocus
                  isSelected={focus.id === selectedId}
                  onSelect={onSelect}
                  onFocus={onFocus}
                />
                <div className="flex flex-row items-center justify-center gap-2 py-1 md:max-w-[11rem] md:flex-col md:px-1">
                  <span
                    aria-hidden="true"
                    className={`h-px w-6 md:w-10 border-t ${
                      family.spouseProposed ? "border-dashed border-pencil-stroke" : "border-border-strong"
                    }`}
                  />
                  <div className="text-center font-mono text-[11px] leading-snug text-muted-foreground">
                    {marriageSummary ? (
                      <span>m. {marriageSummary}</span>
                    ) : otherSummary ? (
                      <span>{otherSummary}</span>
                    ) : divorceFact ? (
                      <span>{divorceFact.label}{divorceFact.date ? ` ${divorceFact.date}` : ""}</span>
                    ) : (
                      <span>{spouseRole.label === "Partner" ? "Partner" : "Married"}</span>
                    )}
                    {(marriageSummary || otherSummary) && divorceFact?.date && <span className="block">div. {divorceFact.date}</span>}
                  </div>
                  <span
                    aria-hidden="true"
                    className={`h-px w-6 md:w-10 border-t ${
                      family.spouseProposed ? "border-dashed border-pencil-stroke" : "border-border-strong"
                    }`}
                  />
                </div>
                <FamilyMemberCard
                  roleLabel={spouseRole.label}
                  row={spouse}
                  proposed={family.spouseProposed}
                  isSelected={spouse.person.id === selectedId}
                  onSelect={onSelect}
                  onFocus={onFocus}
                />
              </div>
            );
          })()}

          {spouseFamilies.length > 1 && (
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <FamilyMemberCard
                roleLabel="Focus"
                row={sheet.focus}
                isFocus
                isSelected={focus.id === selectedId}
                onSelect={onSelect}
                onFocus={onFocus}
              />
              <div className="grid gap-2.5">
                {spouseFamilies.map((family, idx) => {
                  const spouse = family.spouse!;
                  const spouseRel = spouseRelByPersonId.get(spouse.person.id);
                  const spouseRole = resolveSpouseRole(spouseRel, spouse.person, family.spouseProposed, index, focus.id);
                  const facts = coupleFactsFor(index, spouseRel, focus.id, spouse.person.id, family.marriage);
                  const marriageFact = facts.find((f) => f.kind === "marriage") ?? null;
                  const divorceFact = facts.find((f) => f.kind === "divorce") ?? null;
                  const otherFact = facts.find((f) => f.kind === "other") ?? null;
                  const marriageParts = [
                    marriageFact ? `m. ${[marriageFact.date, marriageFact.place].filter(Boolean).join(" · ") || "date unrecorded"}` : null,
                    !marriageFact && otherFact ? [otherFact.label, otherFact.date, otherFact.place].filter(Boolean).join(" · ") : null,
                    divorceFact ? (divorceFact.date ? `div. ${divorceFact.date}` : divorceFact.label) : null,
                  ].filter(Boolean);
                  return (
                    <div key={spouse.person.id} className="grid gap-1">
                      <FamilyMemberCard
                        roleLabel={spouseRole.label}
                        metaLine={
                          marriageParts.length > 0
                            ? marriageParts.join(" · ")
                            : spouseRole.label === "Partner"
                              ? `Partnership ${idx + 1}`
                              : `Marriage ${idx + 1}`
                        }
                        row={spouse}
                        proposed={family.spouseProposed}
                        isSelected={spouse.person.id === selectedId}
                        onSelect={onSelect}
                        onFocus={onFocus}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {sheet.siblings.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Siblings: </span>
              {sheet.siblings.map((sibling, i) => {
                const role = resolveSiblingRole(index, focus.id, sibling);
                return (
                  <span key={sibling.id}>
                    {i > 0 && ", "}
                    <button
                      type="button"
                      onClick={() => onSelect(sibling.id)}
                      onDoubleClick={() => onFocus(sibling.id)}
                      className="inline-flex min-h-11 min-w-11 items-center text-foreground hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0 pointer-fine:min-w-0"
                    >
                      {personName(sibling)}
                    </button>{" "}
                    <span className="font-mono text-[11px]">
                      ({role.label} · {lifespanLabel(sibling)})
                    </span>
                  </span>
                );
              })}
            </p>
          )}
        </section>

        {/* Tier 3: Children */}
        {allChildrenCount > 0 ? (
          <>
            <VerticalConnector dashed={allChildrenProposed} />
            <section aria-label="Children" className="grid gap-4">
              {childGroups.map((family, groupIdx) => {
                const heading =
                  childGroups.length === 1 && !family.spouse
                    ? `Children (other parent not recorded) · ${family.children.length}`
                    : childGroups.length === 1
                      ? `Children · ${family.children.length}`
                      : family.spouse
                        ? `Children with ${personName(family.spouse.person)} · ${family.children.length}`
                        : `Children (other parent not recorded) · ${family.children.length}`;

                return (
                  <div key={family.spouse?.person.id ?? `children-group-${groupIdx}`}>
                    <p className="mb-2 text-xs font-medium text-muted-foreground">{heading}</p>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {family.children.map((child) => {
                        const childRole = resolveChildRole(index, relById, focus.id, child.person, child.proposed);
                        const grandchildrenCount = (index.children.get(child.person.id) ?? []).length;
                        return (
                          <ChildRowCard
                            key={child.person.id}
                            roleLabel={childRole.label}
                            row={child}
                            proposed={child.proposed}
                            marriageCount={child.spouseCount}
                            childCount={grandchildrenCount}
                            isSelected={child.person.id === selectedId}
                            onSelect={onSelect}
                            onFocus={onFocus}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        ) : (
          <p className="mt-4 text-center text-xs text-muted-foreground">
            {spouseFamilies.length === 0
              ? partialSnapshot
                ? "No spouse or children appear in this partial snapshot."
                : "No spouse or children recorded."
              : partialSnapshot
                ? "No children appear for this couple in this partial snapshot."
                : "No children recorded for this couple."}
          </p>
        )}

        {/* Compact recorded events for the focus person */}
        {sheet.events.length > 0 && (
          <section aria-label="Recorded events" className="mt-5 border-t border-border-subtle pt-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Recorded events</p>
            <ul className="grid gap-1 text-xs sm:grid-cols-2">
              {sheet.events.map((event) => (
                <li key={event.id} className="flex gap-2">
                  <span className="w-12 shrink-0 font-mono tabular-nums text-muted-foreground">{event.year ?? "—"}</span>
                  <span className="min-w-0 text-foreground">
                    {event.label}
                    {event.placeName ? ` · ${event.placeName}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Quiet proposed-links hint when excluded */}
        {hasPendingProposed && (
          <div className="mt-4 rounded-md border border-dashed border-pencil-stroke bg-surface-1/60 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-mono text-pencil">
              <span aria-hidden="true">✎ </span>Pending review (excluded above):
            </span>{" "}
            {[
              pendingParents.length > 0 && (
                <span key="p">
                  Parents:{" "}
                  {pendingParents.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ", "}
                      <button type="button" onClick={() => onSelect(p.id)} className="inline-flex min-h-11 items-center text-foreground hover:underline pointer-fine:min-h-0">
                        {personName(p)}
                      </button>
                    </span>
                  ))}
                </span>
              ),
              pendingSpouses.length > 0 && (
                <span key="s">
                  Spouses:{" "}
                  {pendingSpouses.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ", "}
                      <button type="button" onClick={() => onSelect(p.id)} className="inline-flex min-h-11 items-center text-foreground hover:underline pointer-fine:min-h-0">
                        {personName(p)}
                      </button>
                    </span>
                  ))}
                </span>
              ),
              pendingChildren.length > 0 && (
                <span key="c">
                  Children:{" "}
                  {pendingChildren.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ", "}
                      <button type="button" onClick={() => onSelect(p.id)} className="inline-flex min-h-11 items-center text-foreground hover:underline pointer-fine:min-h-0">
                        {personName(p)}
                      </button>
                    </span>
                  ))}
                </span>
              ),
            ]
              .filter(Boolean)
              .map((part, idx) => (
                <span key={idx}>
                  {idx > 0 && " · "}
                  {part}
                </span>
              ))}
          </div>
        )}

        {/* Quiet archival footer summary */}
        <footer className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border-subtle pt-3 text-xs">
          <p className="font-mono tabular-nums text-muted-foreground">
            {plural(sheet.parents.length, "parent")} · {plural(spouseFamilies.length, allSpouseFamiliesAreMarriages ? "marriage" : "union")} ·{" "}
            {plural(allChildrenCount, "child", "children")} · {plural(familyCitations.length, "family citation")}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <SafeLink
              href={personSourcesHref(focus.id)}
              className="inline-flex min-h-11 items-center font-medium text-muted-foreground hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0"
            >
              Person citations
            </SafeLink>
            <SafeLink
              href={sheetLinkHref}
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-0"
            >
              Printable sheet &amp; marriage citations <span aria-hidden="true">→</span>
            </SafeLink>
          </div>
        </footer>
      </article>
    </section>
  );
}

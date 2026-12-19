"use client";

import { statusLabel } from "@/components/records/WorkspaceSection";
import { useId, useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, EyeOff, Printer, ShieldCheck } from "lucide-react";
import { ConfidenceBadge } from "@/components/vault/ConfidenceBadge";
import { SafeLink } from "@/components/layout/SafeLink";
import { TrustMark, type TrustStatus } from "@/components/design";
import { countLivingInPeople, isPrivacyGatedPerson } from "@/lib/atlas/chartExport";
import { buildFamilyGroupSheet, type FamilyGroupSheet, type SheetPerson } from "@/lib/atlas/family";
import { indexAtlas, lifespanLabel, personName, placeLabel, spousesOf, targetKey, type AtlasIndex } from "@/lib/atlas/graph";
import type { AtlasCitation, AtlasPerson, AtlasRelationship, AtlasRelationshipFact, AtlasSnapshot } from "@/lib/atlas/types";
import { relationshipRole, type RelationshipRole } from "@/lib/people/relationshipRole";
import { safeIsoDate } from "@/lib/timestamps";
import { atlasHref } from "./atlasViews";
import { personHref } from "./AtlasParts";

const FAMILY_SHEET_PRINT_CSS = `@media print {
  @page { margin: 14mm; }
  body * { visibility: hidden !important; }
  .family-print-sheet, .family-print-sheet * { visibility: visible !important; }
  .family-print-sheet {
    position: absolute;
    inset: 0 auto auto 0;
    width: 100%;
    max-width: none !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: #fff !important;
    color: #111 !important;
  }
  .family-print-sheet * {
    color-adjust: exact;
    -webkit-print-color-adjust: exact;
    box-shadow: none !important;
  }
  .family-print-sheet h1,
  .family-print-sheet h2,
  .family-print-sheet h3,
  .family-print-sheet h4,
  .family-print-sheet strong,
  .family-print-sheet td,
  .family-print-sheet dd {
    color: #111 !important;
  }
  .family-print-sheet .print-muted {
    color: #4b504c !important;
  }
  .family-print-sheet .print-surface {
    background: #fff !important;
    border-color: #c4c0b8 !important;
  }
  .family-print-sheet .print-dashed {
    border-style: dashed !important;
    border-color: #6b6e68 !important;
  }
  .family-print-sheet .print-hidden {
    display: none !important;
  }
  .family-print-sheet a {
    color: #111 !important;
    text-decoration: none !important;
  }
}`;

export function familySheetHref(personId: string, includeProposed = false): string {
  const base = `/app/families/${encodeURIComponent(personId)}`;
  return includeProposed ? `${base}?proposed=1` : base;
}

export function personSourcesHref(personId: string): string {
  return `${personHref(personId)}#record-section-sources`;
}

/** Map a person's recorded evidence state to the Ink & Pencil trust grammar. */
export function personTrustStatus(person: AtlasPerson): TrustStatus {
  if (person.conflictCount > 0 || person.proofState === "conflicted") return "conflict";
  if (
    person.sourceCount > 0 ||
    person.proofState === "proof_ready" ||
    person.proofState === "accepted" ||
    person.proofState === "audited"
  ) {
    return "sourced";
  }
  return "unsourced";
}

export function personTrustLabel(person: AtlasPerson): string {
  const status = personTrustStatus(person);
  if (status === "conflict") {
    return person.conflictCount === 1 ? "1 conflicting claim" : `${person.conflictCount || "Open"} conflicting claims`;
  }
  if (status === "sourced") {
    return person.sourceCount > 0
      ? `${person.sourceCount} ${person.sourceCount === 1 ? "source" : "sources"}`
      : "Sourced";
  }
  return "Not sourced yet";
}

export type ParentSlotRow = FamilyGroupSheet["parents"][number];

/**
 * Place parents strictly by recorded role, preserving an empty slot when a parent is missing
 * and never duplicating one parent across both blocks.
 */
export function placeParentsInSlots(parents: ParentSlotRow[]): {
  leftParent: ParentSlotRow | null;
  rightParent: ParentSlotRow | null;
  additionalParents: ParentSlotRow[];
} {
  const fatherRow = parents.find((row) => row.role === "Father") ?? null;
  const motherRow = parents.find((row) => row.role === "Mother") ?? null;
  const extras = parents.filter((row) => row !== fatherRow && row !== motherRow);
  const unknownExtras = extras.filter((row) => row.role === "Parent");
  const namedExtras = extras.filter((row) => row.role !== "Parent");
  let leftParent: ParentSlotRow | null = fatherRow;
  let rightParent: ParentSlotRow | null = motherRow;
  if (!leftParent && unknownExtras.length) leftParent = unknownExtras.shift() ?? null;
  if (!rightParent && unknownExtras.length) rightParent = unknownExtras.shift() ?? null;
  const additionalParents = [...namedExtras, ...unknownExtras];
  return { leftParent, rightParent, additionalParents };
}

const UNMARRIED_FACT_RE = /\b(unmarried|unwed|not[- ]?married|never[- ]?married|non[- ]?marital|partner|partnership|cohabit\w*|common[- ]law|domestic|civil[- ]?union|lived[- ]?together|living[- ]?together|engag\w*|fianc\w*|betroth\w*|banns)\b/i;

export function findRelationshipById(snapshot: AtlasSnapshot): Map<string, AtlasRelationship> {
  return new Map(snapshot.relationships.map((row) => [row.id, row]));
}

export function resolveParentRole(
  index: AtlasIndex,
  relById: Map<string, AtlasRelationship>,
  focusId: string,
  parent: AtlasPerson,
  proposed: boolean,
): RelationshipRole {
  const relId = index.parentChildRelationship.get(`${parent.id}>${focusId}`);
  const rel = relId ? relById.get(relId) : undefined;
  return relationshipRole({
    kind: "ParentChild",
    relatedSex: parent.sex,
    relatedPosition: "parent",
    childRelationType: rel?.childRelationType ?? null,
    reviewStatus: rel?.reviewStatus ?? (proposed ? "proposed" : null),
  });
}

export function resolveSpouseRole(
  rel: AtlasRelationship | undefined,
  spouse: AtlasPerson,
  proposed: boolean,
  index?: AtlasIndex,
  focusId?: string,
): RelationshipRole {
  const facts = rel?.facts ?? [];
  const hasMarriageFact = facts.some((fact) => !UNMARRIED_FACT_RE.test(fact.type) && /\bmarri\w*\b/i.test(fact.type));
  const sharedEvents =
    index && focusId
      ? (index.eventsByPerson.get(focusId) ?? [])
          .filter(
            (link) =>
              link.role === "primary" &&
              (index.peopleByEvent.get(link.event.id) ?? []).some((row) => row.personId === spouse.id && row.role === "primary"),
          )
          .map((link) => link.event)
      : [];
  const hasSharedMarriageEvent = sharedEvents.some((ev) => /^marriage$/i.test(ev.type.trim()));
  const hasSharedEngagementEvent = sharedEvents.some((ev) => /^engagement$/i.test(ev.type.trim()));
  const unmarriedFact =
    hasMarriageFact || hasSharedMarriageEvent
      ? undefined
      : facts.find((fact) => UNMARRIED_FACT_RE.test(fact.type));
  const isUnmarried = Boolean(unmarriedFact) || (!hasMarriageFact && !hasSharedMarriageEvent && hasSharedEngagementEvent);
  return relationshipRole({
    kind: "Couple",
    relatedSex: spouse.sex,
    coupleType: isUnmarried ? "unmarried" : null,
    reviewStatus: rel?.reviewStatus ?? (proposed ? "proposed" : null),
  });
}

export function resolveChildRole(
  index: AtlasIndex,
  relById: Map<string, AtlasRelationship>,
  focusId: string,
  child: AtlasPerson,
  proposed: boolean,
): RelationshipRole {
  const relId = index.parentChildRelationship.get(`${focusId}>${child.id}`);
  const rel = relId ? relById.get(relId) : undefined;
  return relationshipRole({
    kind: "ParentChild",
    relatedSex: child.sex,
    relatedPosition: "child",
    childRelationType: rel?.childRelationType ?? null,
    reviewStatus: rel?.reviewStatus ?? (proposed ? "proposed" : null),
  });
}

export function resolveSiblingRole(index: AtlasIndex, focusId: string, sibling: AtlasPerson): RelationshipRole {
  const focusParents = index.parents.get(focusId) ?? [];
  const siblingParents = index.parents.get(sibling.id) ?? [];
  const shared = focusParents.filter((id) => siblingParents.includes(id)).length;
  const half = focusParents.length >= 2 && siblingParents.length >= 2 && shared === 1;
  return relationshipRole({
    kind: "Sibling",
    relatedSex: sibling.sex,
    half,
  });
}

export type CoupleFactDisplay = {
  kind: "marriage" | "divorce" | "other";
  label: string;
  date: string | null;
  place: string | null;
};

/** Extract marriage, divorce and related partnership facts from a couple link and shared events. */
export function coupleFactsFor(
  index: AtlasIndex,
  rel: AtlasRelationship | undefined,
  focusId: string,
  spouseId: string | null,
  fallbackMarriage: { year: number | null; date: string | null; place: string | null } | null,
  options: { redactLiving?: boolean; participantsIncomplete?: boolean } = {},
): CoupleFactDisplay[] {
  const redactLiving = options.redactLiving === true;
  const participantsIncomplete = options.participantsIncomplete === true;
  const out: CoupleFactDisplay[] = [];
  const eventHasGatedParticipant = (eventId: string) => {
    if (!redactLiving) return false;
    if (participantsIncomplete) return true;
    const participants = index.peopleByEvent.get(eventId) ?? [];
    return participants.some((row) => {
      const person = index.people.get(row.personId);
      return !person || isPrivacyGatedPerson(person);
    });
  };
  const sharedPrimaryEvents = spouseId
    ? (index.eventsByPerson.get(focusId) ?? [])
        .filter(
          (link) =>
            link.role === "primary" &&
            (index.peopleByEvent.get(link.event.id) ?? []).some((row) => row.personId === spouseId && row.role === "primary"),
        )
        .map((link) => link.event)
        .sort((a, b) => (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY) || a.id.localeCompare(b.id))
    : [];

  const matchingSharedEventGated = (kind: CoupleFactDisplay["kind"], factType: string) => {
    if (!redactLiving) return false;
    if (participantsIncomplete) return true;
    const normalizedType = factType.trim().toLowerCase();
    return sharedPrimaryEvents.some((ev) => {
      if (!eventHasGatedParticipant(ev.id)) return false;
      const evType = ev.type.trim().toLowerCase();
      if (kind === "marriage") return /^marriage$/i.test(evType);
      if (kind === "divorce") return /divorc|annul|separat/i.test(evType);
      if (/engag/i.test(normalizedType)) return /engag/i.test(evType);
      return evType === normalizedType;
    });
  };

  const addFact = (fact: AtlasRelationshipFact) => {
    const isUnmarried = UNMARRIED_FACT_RE.test(fact.type);
    const isMarriage = !isUnmarried && /\bmarri\w*\b/i.test(fact.type);
    const isDivorce = /divorc|annul|separat/i.test(fact.type);
    const kind: CoupleFactDisplay["kind"] = isMarriage ? "marriage" : isDivorce ? "divorce" : "other";
    if (matchingSharedEventGated(kind, fact.type)) return;
    const label = isMarriage
      ? "Married"
      : /annul/i.test(fact.type)
        ? "Annulled"
        : /separat/i.test(fact.type)
          ? "Separated"
          : isDivorce
            ? "Divorced"
            : fact.type;
    const date = fact.date ?? (fact.year !== null ? String(fact.year) : null);
    const place = placeLabel(index, fact.placeId, fact.placeName);
    out.push({ kind, label, date, place });
  };

  const relFacts = rel?.facts ?? [];
  for (const fact of relFacts) addFact(fact);

  if (!out.some((row) => row.kind === "marriage")) {
    const sharedMarriageEvents = sharedPrimaryEvents.filter((ev) => /^marriage$/i.test(ev.type.trim()));
    const visibleMarriage = sharedMarriageEvents.find((ev) => !eventHasGatedParticipant(ev.id));
    if (visibleMarriage) {
      out.push({
        kind: "marriage",
        label: "Married",
        date: visibleMarriage.date ?? (visibleMarriage.year !== null ? String(visibleMarriage.year) : null),
        place: placeLabel(index, visibleMarriage.placeId, visibleMarriage.placeName),
      });
    } else if (sharedMarriageEvents.length === 0 && relFacts.length === 0 && fallbackMarriage && !(redactLiving && participantsIncomplete)) {
      const date = fallbackMarriage.date ?? (fallbackMarriage.year !== null ? String(fallbackMarriage.year) : null);
      out.push({ kind: "marriage", label: "Married", date, place: fallbackMarriage.place });
    }
  }

  // Also check for shared primary engagement events when not embedded in relationship facts.
  if (!out.some((row) => row.kind === "other" && /engag/i.test(row.label))) {
    const engagement = sharedPrimaryEvents.find(
      (ev) => /^engagement$/i.test(ev.type.trim()) && !eventHasGatedParticipant(ev.id),
    );
    if (engagement) {
      out.push({
        kind: "other",
        label: "Engaged",
        date: engagement.date ?? (engagement.year !== null ? String(engagement.year) : null),
        place: placeLabel(index, engagement.placeId, engagement.placeName),
      });
    }
  }

  // Also check for shared primary divorce events when not embedded in relationship facts.
  if (spouseId && !out.some((row) => row.kind === "divorce")) {
    const divorce = sharedPrimaryEvents.find(
      (ev) => /divorc|annul/i.test(ev.type) && !eventHasGatedParticipant(ev.id),
    );
    if (divorce) {
      out.push({
        kind: "divorce",
        label: /annul/i.test(divorce.type) ? "Annulled" : "Divorced",
        date: divorce.date ?? (divorce.year !== null ? String(divorce.year) : null),
        place: placeLabel(index, divorce.placeId, divorce.placeName),
      });
    }
  }

  return out;
}

export type FamilyCitationRow = {
  citation: AtlasCitation;
  sourceTitle: string;
  sourceType: string;
  repository: string | null;
  supports: string[];
};

const FAMILY_EVENT_RE = /^(marriage|divorce|annulment|engagement|sealing)$/i;

/**
 * Collect ONLY family, couple, marriage, divorce and parent-child relationship citations
 * for this Family Group Sheet — never dumping individual life-event / person citations.
 * When `redactLiving` is true, citations tied to any privacy-gated (`living` or
 * `livingStatusUnknown`) person are withheld and counted in `redactedCount`.
 */
export function collectFamilyCitations(
  snapshot: AtlasSnapshot,
  sheet: FamilyGroupSheet,
  options: { includeProposed?: boolean; redactLiving?: boolean } = {},
): { citations: FamilyCitationRow[]; redactedCount: number } {
  if (!sheet.focus) return { citations: [], redactedCount: 0 };
  const includeProposed = options.includeProposed === true;
  const redactLiving = options.redactLiving === true;
  const index = indexAtlas(snapshot, includeProposed);
  const relById = findRelationshipById(snapshot);
  const focus = sheet.focus.person;
  const supports = new Map<string, Set<string>>();
  const withheldIds = new Set<string>();

  // Fail-closed privacy tainting: any citation linked anywhere in the snapshot to a living,
  // unknown-status, OR unresolved target is withheld whenever `redactLiving` is enabled.
  // Because `assembleAtlasSnapshot` drops links whose endpoints were trimmed by table caps,
  // a capped privacy-relevant table also fails closed while `redactLiving` is enabled.
  const privacyGraphIncomplete = Boolean(
    snapshot.limits.persons.capped ||
      snapshot.limits.relationships.capped ||
      snapshot.limits.events.capped ||
      snapshot.limits.personEvents.capped ||
      snapshot.limits.citationLinks.capped ||
      snapshot.limits.sourceFacts.capped,
  );
  const taintedCitations = new Set<string>();
  if (redactLiving) {
    for (const link of snapshot.citationLinks) {
      if (link.targetType === "person") {
        const person = index.people.get(link.targetId);
        if (!person || isPrivacyGatedPerson(person)) taintedCitations.add(link.citationId);
      } else if (link.targetType === "relationship") {
        const rel = relById.get(link.targetId);
        const p1 = rel ? index.people.get(rel.person1) : undefined;
        const p2 = rel ? index.people.get(rel.person2) : undefined;
        if (!rel || !p1 || !p2 || isPrivacyGatedPerson(p1) || isPrivacyGatedPerson(p2)) {
          taintedCitations.add(link.citationId);
        }
      } else if (link.targetType === "event") {
        const participants = index.peopleByEvent.get(link.targetId) ?? [];
        if (
          !index.events.has(link.targetId) ||
          participants.some((row) => {
            const person = index.people.get(row.personId);
            return !person || isPrivacyGatedPerson(person);
          })
        ) {
          taintedCitations.add(link.citationId);
        }
      }
    }
    for (const claim of snapshot.claims) {
      if (claim.citationId) {
        const person = index.people.get(claim.personId);
        if (!person || isPrivacyGatedPerson(person)) taintedCitations.add(claim.citationId);
      }
    }
  }

  const note = (citationId: string, label: string, gated: boolean) => {
    if (!index.citations.has(citationId)) return;
    if (redactLiving && (gated || privacyGraphIncomplete || taintedCitations.has(citationId) || withheldIds.has(citationId))) {
      withheldIds.add(citationId);
      supports.delete(citationId);
      return;
    }
    const set = supports.get(citationId) ?? new Set<string>();
    set.add(label);
    supports.set(citationId, set);
  };

  // 1. Focus couple / marriage relationship citations.
  const establishedSpouseIds = new Set<string>();
  for (const { person: spouse, link } of spousesOf(index, focus.id)) {
    establishedSpouseIds.add(spouse.id);
    const gated = isPrivacyGatedPerson(focus) || isPrivacyGatedPerson(spouse);
    const label = `Marriage · ${personName(focus)} & ${personName(spouse)}`;
    for (const citationId of index.citationIdsByTarget.get(targetKey("relationship", link.relationshipId)) ?? []) {
      note(citationId, label, gated);
    }
  }
  const proposedOnlySpouseIds = new Set(
    (index.proposedSpouses.get(focus.id) ?? [])
      .map((link) => link.spouseId)
      .filter((id) => !establishedSpouseIds.has(id)),
  );

  // 2. Shared marriage / divorce / engagement event citations involving focus.
  for (const link of index.eventsByPerson.get(focus.id) ?? []) {
    if (link.role !== "primary" || !FAMILY_EVENT_RE.test(link.event.type)) continue;
    const allEventLinks = index.peopleByEvent.get(link.event.id) ?? [];
    const otherPrimaryIds = allEventLinks
      .filter((row) => row.role === "primary" && row.personId !== focus.id)
      .map((row) => row.personId);
    // Do not leak proposed-couple marriage/engagement evidence onto an established-only sheet.
    if (!includeProposed && otherPrimaryIds.some((id) => proposedOnlySpouseIds.has(id))) continue;
    const allParticipants = allEventLinks
      .map((row) => index.people.get(row.personId))
      .filter((p): p is AtlasPerson => Boolean(p));
    const gated = isPrivacyGatedPerson(focus) || allParticipants.some((p) => isPrivacyGatedPerson(p));
    const label = `${link.event.label}${link.event.year !== null ? ` (${link.event.year})` : ""}`;
    for (const citationId of index.citationIdsByTarget.get(targetKey("event", link.event.id)) ?? []) {
      note(citationId, label, gated);
    }
  }

  // 3. Parent-child relationship citations for focus's parents.
  for (const parent of sheet.parents) {
    const relId = index.parentChildRelationship.get(`${parent.person.id}>${focus.id}`);
    if (!relId) continue;
    const gated = isPrivacyGatedPerson(focus) || isPrivacyGatedPerson(parent.person);
    const label = `Parentage · ${personName(parent.person)}`;
    for (const citationId of index.citationIdsByTarget.get(targetKey("relationship", relId)) ?? []) {
      note(citationId, label, gated);
    }
  }

  // 4. Parents' couple relationship citations (when two recorded parents are linked as a couple).
  const parentIds = new Set(sheet.parents.map((p) => p.person.id));
  for (const parent of sheet.parents) {
    for (const { person: otherParent, link } of spousesOf(index, parent.person.id)) {
      if (!parentIds.has(otherParent.id) || parent.person.id > otherParent.id) continue;
      const gated = isPrivacyGatedPerson(parent.person) || isPrivacyGatedPerson(otherParent);
      const label = `Parents' marriage · ${personName(parent.person)} & ${personName(otherParent)}`;
      for (const citationId of index.citationIdsByTarget.get(targetKey("relationship", link.relationshipId)) ?? []) {
        note(citationId, label, gated);
      }
    }
  }

  // 5. Parent-child relationship citations for focus's children (and co-parent links).
  for (const family of sheet.families) {
    for (const child of family.children) {
      const focusRelId = index.parentChildRelationship.get(`${focus.id}>${child.person.id}`);
      if (focusRelId) {
        const gated = isPrivacyGatedPerson(focus) || isPrivacyGatedPerson(child.person);
        const label = `Child link · ${personName(child.person)}`;
        for (const citationId of index.citationIdsByTarget.get(targetKey("relationship", focusRelId)) ?? []) {
          note(citationId, label, gated);
        }
      }
      if (family.spouse) {
        const coRelId = index.parentChildRelationship.get(`${family.spouse.person.id}>${child.person.id}`);
        if (coRelId) {
          const gated = isPrivacyGatedPerson(family.spouse.person) || isPrivacyGatedPerson(child.person);
          const label = `Child link · ${personName(child.person)}`;
          for (const citationId of index.citationIdsByTarget.get(targetKey("relationship", coRelId)) ?? []) {
            note(citationId, label, gated);
          }
        }
      }
    }
  }

  for (const id of withheldIds) supports.delete(id);

  const citations: FamilyCitationRow[] = [...supports.entries()]
    .map(([citationId, labels]) => {
      const citation = index.citations.get(citationId);
      if (!citation) return null;
      const source = index.sources.get(citation.sourceId);
      return {
        citation,
        sourceTitle: source?.title ?? "Unlisted source",
        sourceType: source?.type ?? "other",
        repository: source?.repository ?? null,
        supports: [...labels].sort(),
      };
    })
    .filter((row): row is FamilyCitationRow => row !== null)
    .sort((a, b) => a.sourceTitle.localeCompare(b.sourceTitle) || a.citation.id.localeCompare(b.citation.id));

  const redactedCount = withheldIds.size;

  return { citations, redactedCount };
}

export function deathLineForPerson(row: SheetPerson): string {
  const { person } = row;
  const recorded = [
    person.deathDate ?? (person.deathYear !== null ? String(person.deathYear) : null),
    row.deathPlace,
  ]
    .filter(Boolean)
    .join(" · ");
  if (person.livingStatusUnknown) {
    return recorded ? `Living status unknown (death recorded: ${recorded})` : "Living status unknown";
  }
  if (person.living) {
    return recorded ? `Living (conflicts with death: ${recorded})` : "Living";
  }
  if (!person.deathDate && person.deathYear === null) {
    return ["Deceased, date unknown", row.deathPlace].filter(Boolean).join(" · ");
  }
  return recorded;
}

function birthLineForPerson(row: SheetPerson): string {
  const { person } = row;
  return (
    [person.birthDate ?? (person.birthYear !== null ? String(person.birthYear) : null), row.birthPlace]
      .filter(Boolean)
      .join(" · ") || "Not recorded"
  );
}

function SheetVitalRow({ label, value, muted = false, danger = false }: { label: string; value: string; muted?: boolean; danger?: boolean }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr] gap-2 border-t border-border-subtle py-1.5 text-sm first:border-t-0">
      <dt className="print-muted text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 [overflow-wrap:anywhere] ${danger ? "text-destructive" : muted ? "print-muted text-muted-foreground" : "text-foreground"}`}>
        {value}
      </dd>
    </div>
  );
}

function SheetPersonBlock({
  roleLabel,
  row,
  proposed = false,
  highlight = false,
  redactLiving,
}: {
  roleLabel: string;
  row: SheetPerson | null;
  proposed?: boolean;
  highlight?: boolean;
  redactLiving: boolean;
}) {
  if (!row) {
    return (
      <div className="print-surface rounded-md border border-dashed border-border-subtle bg-surface-1/60 p-3.5">
        <p className="print-muted font-mono text-[11px] text-muted-foreground">{roleLabel}</p>
        <p className="print-muted mt-1 text-sm text-muted-foreground">Not recorded</p>
      </div>
    );
  }
  const { person } = row;
  const redacted = redactLiving && isPrivacyGatedPerson(person);
  const displayName = redacted ? "Living" : personName(person);
  const bornText = redacted ? "Withheld (living)" : birthLineForPerson(row);
  const diedText = redacted ? "Living" : deathLineForPerson(row);
  const deathConflict = !redacted && person.living && person.deathYear !== null;

  return (
    <div
      className={`print-surface rounded-md border p-3.5 ${
        proposed
          ? "print-dashed border-dashed border-pencil-stroke bg-surface-1/70"
          : highlight
            ? "border-border-strong bg-surface-1 border-l-2 border-l-primary"
            : "border-border-subtle bg-card"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="print-muted font-mono text-[11px] text-muted-foreground">
          <span>{roleLabel}</span>
          {proposed && (
            <span className="ml-1.5 text-pencil">
              <span aria-hidden="true">✎ </span>Proposed
            </span>
          )}
          {!redacted && person.fsId && <span className="ml-1.5">· {person.fsId}</span>}
        </p>
        {!redacted && (
          <div className="print-hidden flex shrink-0 items-center gap-1.5">
            <TrustMark status={personTrustStatus(person)} label={personTrustLabel(person)} />
          </div>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
        {redacted ? (
          <p className="font-display text-xl font-semibold leading-snug text-foreground">{displayName}</p>
        ) : (
          <SafeLink
            href={personHref(person.id)}
            className="font-display text-xl font-semibold leading-snug text-foreground hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          >
            {displayName}
          </SafeLink>
        )}
        {!redacted && (
          <SafeLink
            href={personSourcesHref(person.id)}
            className="print-hidden font-mono text-[11px] text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          >
            {person.sourceCount} {person.sourceCount === 1 ? "source" : "sources"}
          </SafeLink>
        )}
      </div>
      <dl className="mt-2">
        <SheetVitalRow label="Born" value={bornText} muted={redacted || bornText === "Not recorded"} />
        <SheetVitalRow
          label={redacted || person.living || person.livingStatusUnknown ? "Status" : "Died"}
          value={diedText}
          muted={redacted || diedText === "Not recorded" || (!deathConflict && (person.living || person.livingStatusUnknown))}
          danger={deathConflict}
        />
      </dl>
    </div>
  );
}

export type FamilySheetPageProps = {
  snapshot: AtlasSnapshot;
  focusId: string;
  includeProposed?: boolean;
  /** Living and unknown-status relatives stay hidden by default for print safety. */
  defaultRedactLiving?: boolean;
};

/**
 * Dedicated printable archival Family Group Sheet (`/app/families/[familyId]`).
 * Keeps living and living-status-unknown details redacted by default, shows true
 * relationship roles, marriage/divorce facts, birth-order children table, and
 * strictly family/marriage citations with links out to individual person sources.
 */
export function FamilySheetPage({
  snapshot,
  focusId,
  includeProposed = false,
  defaultRedactLiving = true,
}: FamilySheetPageProps) {
  const [redactLiving, setRedactLiving] = useState(defaultRedactLiving);
  const privacyExplainId = useId();

  const index = useMemo(() => indexAtlas(snapshot, includeProposed), [snapshot, includeProposed]);
  const relById = useMemo(() => findRelationshipById(snapshot), [snapshot]);
  const sheet = useMemo(
    () => buildFamilyGroupSheet(snapshot, focusId, { includeProposed }),
    [snapshot, focusId, includeProposed],
  );

  const familyCitationsResult = useMemo(
    () => collectFamilyCitations(snapshot, sheet, { includeProposed, redactLiving }),
    [snapshot, sheet, includeProposed, redactLiving],
  );

  if (!sheet.focus) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <p className="text-sm text-muted-foreground">This person could not be found in the loaded vault.</p>
        <SafeLink href="/app/atlas?view=family" className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to Visual Atlas
        </SafeLink>
      </div>
    );
  }

  const focus = sheet.focus.person;
  const focusRedacted = redactLiving && isPrivacyGatedPerson(focus);
  // An established-only sheet names what it leaves out, so "none recorded" never hides pending links.
  const pendingLinkCount = sheet.includesProposed
    ? 0
    : snapshot.relationships.filter((row) => row.reviewStatus === "proposed" && (row.person1 === focus.id || row.person2 === focus.id)).length;

  const allSheetPeople: AtlasPerson[] = [
    focus,
    ...sheet.parents.map((p) => p.person),
    ...sheet.siblings,
    ...sheet.families.flatMap((f) => [
      ...(f.spouse ? [f.spouse.person] : []),
      ...f.children.map((c) => c.person),
    ]),
  ];
  const livingCount = countLivingInPeople(allSheetPeople);

  const { leftParent, rightParent, additionalParents } = placeParentsInSlots(sheet.parents);
  const leftParentRole = leftParent
    ? resolveParentRole(index, relById, focus.id, leftParent.person, leftParent.proposed).label
    : "Father";
  const rightParentRole = rightParent
    ? resolveParentRole(index, relById, focus.id, rightParent.person, rightParent.proposed).label
    : "Mother";

  const spouseLinks = spousesOf(index, focus.id);
  const spouseRelByPersonId = new Map<string, AtlasRelationship | undefined>(
    spouseLinks.map(({ person: sp, link }) => [sp.id, relById.get(link.relationshipId)]),
  );

  const uniqueDirectoryPeople = new Map<string, { person: AtlasPerson; role: string }>();
  const addDirectory = (person: AtlasPerson, role: string) => {
    if (uniqueDirectoryPeople.has(person.id)) return;
    uniqueDirectoryPeople.set(person.id, { person, role });
  };
  addDirectory(focus, "Principal");
  if (leftParent) addDirectory(leftParent.person, leftParentRole);
  if (rightParent) addDirectory(rightParent.person, rightParentRole);
  for (const extra of additionalParents) {
    addDirectory(extra.person, resolveParentRole(index, relById, focus.id, extra.person, extra.proposed).label);
  }
  for (const family of sheet.families) {
    if (family.spouse) {
      const spouseRel = spouseRelByPersonId.get(family.spouse.person.id);
      const spouseRole = resolveSpouseRole(spouseRel, family.spouse.person, family.spouseProposed, index, focus.id).label;
      addDirectory(family.spouse.person, spouseRole);
    }
    for (const child of family.children) {
      const childRole = resolveChildRole(index, relById, focus.id, child.person, child.proposed).label;
      addDirectory(child.person, childRole);
    }
  }
  const visibleDirectory = [...uniqueDirectoryPeople.values()].filter(
    ({ person }) => !(redactLiving && isPrivacyGatedPerson(person)),
  );

  const privacyLabel = redactLiving ? "Living hidden in print" : "Living shown in print";
  const preparedDate = safeIsoDate(snapshot.generatedAt);

  return (
    <div className="mx-auto max-w-4xl px-4 pb-10 pt-4 sm:px-6 sm:pt-6">
      <style>{FAMILY_SHEET_PRINT_CSS}</style>

      {/* Top navigation & print controls (hidden when printing) */}
      <nav aria-label="Family group sheet actions" className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <SafeLink
            href={atlasHref("family", focus.id, { includeProposed })}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-subtle bg-card px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
          >
            <ArrowLeft className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>Visual Atlas</span>
          </SafeLink>
          <SafeLink
            href={personHref(focus.id)}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
          >
            <span>{focusRedacted ? "Open person dossier" : `${personName(focus)}'s dossier`}</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </SafeLink>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={redactLiving}
            aria-label={livingCount > 0 ? `${privacyLabel} (${livingCount} living)` : privacyLabel}
            aria-describedby={privacyExplainId}
            onClick={() => setRedactLiving((prev) => !prev)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${
              redactLiving
                ? "border-evidence/40 bg-evidence-surface text-evidence hover:bg-evidence-surface/80"
                : "border-dashed border-annotation/70 bg-annotation-surface text-annotation"
            }`}
          >
            {redactLiving ? (
              <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <EyeOff className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span>{privacyLabel}</span>
            {livingCount > 0 && <span className="font-mono text-[11px] tabular-nums">({livingCount})</span>}
          </button>
          <span id={privacyExplainId} className="sr-only">
            {redactLiving
              ? "Living people and people with unknown living status are redacted to Living with birth dates, places, and FamilySearch IDs withheld. Press to include living details for a private copy."
              : "This sheet currently includes living people for your private copy. Press to redact living details before printing or sharing."}
          </span>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
          >
            <Printer className="size-4" aria-hidden="true" />
            <span>Print sheet</span>
          </button>
        </div>
      </nav>

      {/* Archival Printable Family Group Sheet */}
      <article className="family-print-sheet rounded-lg border border-border bg-card p-5 shadow-xs sm:p-8">
        <header className="border-b-2 border-foreground/75 pb-4">
          <p className="print-muted text-xs font-medium text-muted-foreground">Family Group Sheet</p>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h1 className="font-display text-3xl font-semibold leading-tight text-foreground sm:text-4xl">
              {focusRedacted ? "Living" : personName(focus)}
            </h1>
            <p className="print-muted font-mono text-xs text-muted-foreground">
              {focusRedacted
                ? "Living (private details withheld)"
                : `${lifespanLabel(focus)}${focus.fsId ? ` · ${focus.fsId}` : ""}`}
            </p>
          </div>
          <p className="print-muted mt-1.5 font-mono text-[11px] text-muted-foreground">
            {sheet.includesProposed
              ? "Includes proposed links"
              : `Established family links only${pendingLinkCount ? ` · ${pendingLinkCount} proposed ${pendingLinkCount === 1 ? "link" : "links"} not shown` : ""}`}
            {redactLiving && livingCount > 0
              ? ` · ${livingCount} living ${livingCount === 1 ? "relative" : "relatives"} redacted`
              : ""}
          </p>
        </header>

        {(() => {
          const cappedTables = (Object.entries(snapshot.limits) as [string, { capped: boolean }][])
            .filter(([, state]) => state.capped)
            .map(([table]) => table);
          if (cappedTables.length === 0) return null;
          return (
            <p
              role="status"
              className="print-surface mt-4 rounded-md border border-dashed border-annotation/70 bg-annotation-surface/50 px-3.5 py-2.5 text-xs text-foreground"
            >
              <strong className="font-semibold">Partial snapshot:</strong> this vault exceeded the Atlas read limit for{" "}
              <span className="font-mono">{cappedTables.join(", ")}</span>, so some relatives, events or citations may be omitted from this sheet.
            </p>
          );
        })()}

        {/* Parents */}
        <section aria-labelledby="sheet-parents-heading" className="mt-6 break-inside-avoid">
          <h2 id="sheet-parents-heading" className="border-b border-border-subtle pb-1.5 font-display text-xl font-semibold text-foreground">
            Parents
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <SheetPersonBlock
              roleLabel={leftParentRole}
              row={leftParent}
              proposed={leftParent?.proposed}
              redactLiving={redactLiving}
            />
            <SheetPersonBlock
              roleLabel={rightParentRole}
              row={rightParent}
              proposed={rightParent?.proposed}
              redactLiving={redactLiving}
            />
            {additionalParents.map((row) => (
              <SheetPersonBlock
                key={row.person.id}
                roleLabel={resolveParentRole(index, relById, focus.id, row.person, row.proposed).label}
                row={row}
                proposed={row.proposed}
                redactLiving={redactLiving}
              />
            ))}
          </div>
        </section>

        {/* Principal */}
        <section aria-labelledby="sheet-principal-heading" className="mt-6 break-inside-avoid">
          <h2 id="sheet-principal-heading" className="border-b border-border-subtle pb-1.5 font-display text-xl font-semibold text-foreground">
            Principal
          </h2>
          <div className="mt-3">
            <SheetPersonBlock
              roleLabel="Principal"
              row={sheet.focus}
              highlight
              redactLiving={redactLiving}
            />
          </div>
          {sheet.siblings.length > 0 && (
            <p className="print-muted mt-2.5 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Siblings: </span>
              {sheet.siblings.map((sibling, idx) => {
                const sibRedacted = redactLiving && isPrivacyGatedPerson(sibling);
                const sibRole = resolveSiblingRole(index, focus.id, sibling);
                return (
                  <span key={sibling.id}>
                    {idx > 0 && ", "}
                    {sibRedacted ? (
                      <span className="text-foreground">Living ({sibRole.label})</span>
                    ) : (
                      <>
                        <SafeLink href={personHref(sibling.id)} className="text-foreground hover:text-primary hover:underline">
                          {personName(sibling)}
                        </SafeLink>{" "}
                        <span className="font-mono text-xs">
                          ({sibRole.label} · {lifespanLabel(sibling)})
                        </span>
                      </>
                    )}
                  </span>
                );
              })}
            </p>
          )}
        </section>

        {/* Marriages / Partnerships & Children */}
        <section aria-labelledby="sheet-families-heading" className="mt-6">
          <h2 id="sheet-families-heading" className="border-b border-border-subtle pb-1.5 font-display text-xl font-semibold text-foreground">
            {sheet.families.some((f) => f.spouse) ? "Marriages & Children" : "Children"}
          </h2>

          {sheet.families.length === 0 && (
            <p className="print-muted mt-3 text-sm text-muted-foreground">
              {snapshot.limits.relationships.capped || snapshot.limits.persons.capped
                ? "No spouse or children appear in this partial snapshot (loaded records were capped)."
                : pendingLinkCount
                  ? `No established spouse or children. ${pendingLinkCount} proposed ${pendingLinkCount === 1 ? "link is" : "links are"} pending review and left off this sheet.`
                  : "No spouse or children are recorded."}
            </p>
          )}

          {sheet.families.map((family, i) => {
            const spouse = family.spouse?.person ?? null;
            const spouseRel = spouse ? spouseRelByPersonId.get(spouse.id) : undefined;
            const spouseRole = spouse ? resolveSpouseRole(spouseRel, spouse, family.spouseProposed, index, focus.id) : null;
            const participantsIncomplete = Boolean(snapshot.limits.personEvents.capped || snapshot.limits.persons.capped);
            const facts = spouse
              ? coupleFactsFor(index, spouseRel, focus.id, spouse.id, family.marriage, { redactLiving, participantsIncomplete })
              : [];
            const unredactedFacts =
              redactLiving && spouse
                ? coupleFactsFor(index, spouseRel, focus.id, spouse.id, family.marriage, { redactLiving: false })
                : facts;
            const redactedUnionFactsCount = Math.max(0, unredactedFacts.length - facts.length);
            const coupleGated = redactLiving && (isPrivacyGatedPerson(focus) || isPrivacyGatedPerson(spouse));
            const sectionTitle = spouse
              ? spouseRole?.label === "Partner"
                ? `Partnership ${i + 1}`
                : `Marriage ${i + 1}`
              : "Children · other parent not recorded";

            return (
              <section
                key={spouse?.id ?? `unknown-family-${i}`}
                className="mt-4 break-inside-avoid rounded-md border border-border-subtle bg-surface-1/40 p-4 print-surface"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border-subtle pb-2">
                  <h3 className="font-display text-lg font-semibold text-foreground">{sectionTitle}</h3>
                  {family.spouseProposed && (
                    <span className="print-muted font-mono text-[11px] text-pencil">
                      <span aria-hidden="true">✎ </span>Proposed link
                    </span>
                  )}
                </div>

                {family.spouse && spouseRole && (
                  <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
                    <SheetPersonBlock
                      roleLabel={spouseRole.label}
                      row={family.spouse}
                      proposed={family.spouseProposed}
                      redactLiving={redactLiving}
                    />
                    <div className="print-surface rounded-md border border-border-subtle bg-card p-3.5">
                      <p className="print-muted font-mono text-[11px] text-muted-foreground">Union facts</p>
                      {coupleGated ? (
                        <p className="print-muted mt-2 text-sm text-muted-foreground">Details withheld (living)</p>
                      ) : facts.length === 0 ? (
                        <p className="print-muted mt-2 text-sm text-muted-foreground">
                          {redactedUnionFactsCount > 0
                            ? "Details withheld while living details are hidden"
                            : spouseRole.label === "Partner"
                              ? "Partnership date and place not recorded"
                              : "Marriage date and place not recorded"}
                        </p>
                      ) : (
                        <>
                          <dl className="mt-2">
                            {facts.map((fact, idx) => (
                              <SheetVitalRow
                                key={`${fact.label}-${idx}`}
                                label={fact.label}
                                value={[fact.date, fact.place].filter(Boolean).join(" · ") || "Date not recorded"}
                                muted={!fact.date && !fact.place}
                              />
                            ))}
                          </dl>
                          {redactedUnionFactsCount > 0 && (
                            <p className="print-muted mt-1.5 font-mono text-[11px] text-muted-foreground">
                              {redactedUnionFactsCount} additional union {redactedUnionFactsCount === 1 ? "fact" : "facts"} involving living relatives withheld.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Children table */}
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[480px] border-collapse text-sm">
                    <caption className="sr-only">Children in birth order</caption>
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground print-muted">
                        <th scope="col" className="w-8 py-1.5 pr-2 font-medium">#</th>
                        <th scope="col" className="py-1.5 pr-3 font-medium">Child</th>
                        <th scope="col" className="py-1.5 pr-3 font-medium">Role</th>
                        <th scope="col" className="py-1.5 pr-3 font-medium">Born</th>
                        <th scope="col" className="py-1.5 pr-3 font-medium">Died / Status</th>
                        <th scope="col" className="print-hidden py-1.5 text-right font-medium">Record</th>
                      </tr>
                    </thead>
                    <tbody>
                      {family.children.length === 0 && (
                        <tr>
                          <td colSpan={6} className="print-muted py-2.5 text-muted-foreground">
                            No children recorded
                          </td>
                        </tr>
                      )}
                      {family.children.map((child, idx) => {
                        const childRedacted = redactLiving && isPrivacyGatedPerson(child.person);
                        const childRole = resolveChildRole(index, relById, focus.id, child.person, child.proposed);
                        const bornText = childRedacted
                          ? "Withheld"
                          : [child.person.birthDate ?? (child.person.birthYear !== null ? String(child.person.birthYear) : null), child.birthPlace]
                              .filter(Boolean)
                              .join(" · ") || "—";
                        const diedText = childRedacted
                          ? "Living"
                          : child.person.living || child.person.livingStatusUnknown
                            ? deathLineForPerson(child)
                            : [child.person.deathDate ?? (child.person.deathYear !== null ? String(child.person.deathYear) : null), child.deathPlace]
                                .filter(Boolean)
                                .join(" · ") || "—";

                        return (
                          <tr key={child.person.id} className="border-b border-border-subtle/80 align-top last:border-b-0">
                            <td className="print-muted py-2 pr-2 font-mono text-xs text-muted-foreground">{idx + 1}</td>
                            <td className="py-2 pr-3 font-medium text-foreground">
                              {childRedacted ? (
                                <span>Living</span>
                              ) : (
                                <SafeLink href={personHref(child.person.id)} className="hover:text-primary hover:underline">
                                  {personName(child.person)}
                                </SafeLink>
                              )}
                              {child.proposed && (
                                <span className="print-muted ml-1.5 font-mono text-[10px] text-pencil">
                                  <span aria-hidden="true">✎ </span>Proposed
                                </span>
                              )}
                            </td>
                            <td className="print-muted py-2 pr-3 text-muted-foreground">{childRole.label}</td>
                            <td className="py-2 pr-3 text-foreground">{bornText}</td>
                            <td className="py-2 pr-3 text-foreground">{diedText}</td>
                            <td className="print-hidden py-2 text-right whitespace-nowrap">
                              {childRedacted ? (
                                <span className="font-mono text-[11px] text-muted-foreground">Private</span>
                              ) : (
                                <span className="inline-flex items-center gap-2 font-mono text-[11px]">
                                  <SafeLink href={personHref(child.person.id)} className="text-primary hover:underline">
                                    Person
                                  </SafeLink>
                                  <SafeLink href={personSourcesHref(child.person.id)} className="text-muted-foreground hover:text-primary hover:underline">
                                    Sources
                                  </SafeLink>
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </section>

        {/* Recorded events for the principal */}
        {sheet.events.length > 0 && (() => {
          const eventParticipantsIncomplete = Boolean(snapshot.limits.personEvents.capped || snapshot.limits.persons.capped);
          const visibleEvents = focusRedacted
            ? []
            : redactLiving
              ? eventParticipantsIncomplete
                ? []
                : sheet.events.filter((event) => {
                    const participants = index.peopleByEvent.get(event.id) ?? [];
                    return !participants.some((row) => {
                      const participant = index.people.get(row.personId);
                      return !participant || isPrivacyGatedPerson(participant);
                    });
                  })
              : sheet.events;
          const withheldEventsCount = sheet.events.length - visibleEvents.length;
          return (
            <section aria-labelledby="sheet-events-heading" className="mt-6 break-inside-avoid">
              <h2 id="sheet-events-heading" className="border-b border-border-subtle pb-1.5 font-display text-xl font-semibold text-foreground">
                Recorded events
              </h2>
              {focusRedacted ? (
                <p className="print-muted mt-2.5 text-sm text-muted-foreground">
                  Recorded events are withheld while living details are hidden.
                </p>
              ) : (
                <>
                  {visibleEvents.length > 0 && (
                    <ul className="mt-2.5 grid gap-1.5 text-sm sm:grid-cols-2">
                      {visibleEvents.map((event) => (
                        <li key={event.id} className="flex gap-2">
                          <span className="print-muted w-14 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                            {event.date ?? (event.year !== null ? String(event.year) : "—")}
                          </span>
                          <span className="min-w-0 text-foreground">
                            {event.label}
                            {event.placeName ? ` · ${event.placeName}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {withheldEventsCount > 0 && (
                    <p className="print-muted mt-2 font-mono text-xs text-muted-foreground">
                      {withheldEventsCount} recorded {withheldEventsCount === 1 ? "event" : "events"} involving living relatives withheld.
                    </p>
                  )}
                </>
              )}
            </section>
          );
        })()}

        {/* Family & Marriage Citations (strictly couple, marriage/divorce & parent-child citations) */}
        <section aria-labelledby="sheet-citations-heading" className="mt-7 break-inside-avoid">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border-subtle pb-1.5">
            <h2 id="sheet-citations-heading" className="font-display text-xl font-semibold text-foreground">
              Family &amp; Marriage Citations
            </h2>
            <span className="print-muted font-mono text-xs tabular-nums text-muted-foreground">
              {familyCitationsResult.citations.length}{" "}
              {familyCitationsResult.citations.length === 1 ? "citation" : "citations"}
            </span>
          </div>

          {familyCitationsResult.citations.length === 0 ? (
            <p className="print-muted mt-2.5 text-sm text-muted-foreground">
              {familyCitationsResult.redactedCount > 0
                ? `${familyCitationsResult.redactedCount} family ${familyCitationsResult.redactedCount === 1 ? "citation is" : "citations are"} withheld while living details are hidden.`
                : "No marriage or family-link citations are recorded on this sheet yet."}
            </p>
          ) : (
            <>
              <ol className="mt-3 grid gap-2.5 text-sm">
                {familyCitationsResult.citations.map((row, idx) => (
                  <li key={row.citation.id} className="grid grid-cols-[1.5rem_1fr] gap-2">
                    <span className="print-muted font-mono text-xs text-muted-foreground">{idx + 1}.</span>
                    <div className="min-w-0">
                      <span className="font-medium text-foreground">{row.sourceTitle}</span>
                      <span className="text-muted-foreground"> · {statusLabel(row.sourceType)}</span>
                      {row.citation.page && <span className="print-muted text-muted-foreground">, {row.citation.page}</span>}
                      {row.repository && <span className="print-muted text-muted-foreground"> · {row.repository}</span>}
                      <span className="print-hidden ml-2 inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                        <ConfidenceBadge {...row.citation} />
                        <span>· {row.citation.isEvidence ? "evidence" : "conclusion"}</span>
                      </span>
                      <span className="print-muted block text-xs text-muted-foreground">
                        Supports: {row.supports.join("; ")}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
              {familyCitationsResult.redactedCount > 0 && (
                <p className="print-muted mt-2 font-mono text-xs text-muted-foreground">
                  {familyCitationsResult.redactedCount} additional family{" "}
                  {familyCitationsResult.redactedCount === 1 ? "citation" : "citations"} withheld while living details are hidden.
                </p>
              )}
            </>
          )}

          {/* Direct links to each person's individual source record (hidden in print) */}
          <div className="print-hidden mt-5 rounded-md border border-border-subtle bg-surface-1/60 p-3.5">
            <p className="text-xs font-medium text-foreground">Individual life-record citations</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Birth, census, residence and death citations live on each person&apos;s record so this sheet stays focused on the family unit.
            </p>
            {visibleDirectory.length > 0 ? (
              <ul className="mt-2.5 flex flex-wrap gap-2">
                {visibleDirectory.map(({ person, role }) => (
                  <li key={person.id}>
                    <SafeLink
                      href={personSourcesHref(person.id)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border-subtle bg-card px-2.5 py-1 text-xs text-foreground hover:border-border hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:min-h-11"
                    >
                      <span className="text-muted-foreground">{role}:</span>
                      <span className="font-medium">{personName(person)}</span>
                      <span className="font-mono text-[11px] tabular-nums text-primary">
                        {person.sourceCount} {person.sourceCount === 1 ? "source" : "sources"}
                      </span>
                    </SafeLink>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 font-mono text-xs text-muted-foreground">
                Individual source links are hidden while living details are redacted.
              </p>
            )}
          </div>
        </section>

        <footer className="print-muted mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 font-mono text-[11px] text-muted-foreground">
          <span>Assist With Family History · Family Group Sheet</span>
          <span>{preparedDate ? `Prepared ${preparedDate} UTC` : "Prepared date not recorded"}</span>
        </footer>
      </article>
    </div>
  );
}

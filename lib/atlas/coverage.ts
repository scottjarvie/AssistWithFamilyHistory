/**
 * Research-Coverage Heat Grid (8 evidence facets × generation-by-generation
 * ancestors) and "Who Could Have Met?" Generational Overlap Lens over an
 * allowlisted AtlasSnapshot.
 *
 * Pure, deterministic, zero network calls, and strictly privacy-safe:
 * - Respects `includeProposed` consistently across pedigree and relationship checks.
 * - Living and unknown-status people never have dates leaked in facet details
 *   and are strictly excluded from the Generational Overlap timeline.
 */
import { buildPedigreeTree, MAX_FAN_GENERATIONS } from "./family";
import { indexAtlas, personName, placeLabel, spousesOf, targetKey, type AtlasIndex } from "./graph";
import { generationLabel, type LineageTag, type OriginLineageFilter } from "./origins";
import type { AtlasPerson, AtlasSnapshot } from "./types";

export const COVERAGE_FACETS = [
  { id: "birth", label: "Birth", shortLabel: "Birth", section: "sources" },
  { id: "death", label: "Death", shortLabel: "Death", section: "sources" },
  { id: "parents", label: "Parents", shortLabel: "Parents", section: "research" },
  { id: "spouses", label: "Spouses", shortLabel: "Spouses", section: "research" },
  { id: "census", label: "Census", shortLabel: "Census", section: "research" },
  { id: "burial", label: "Burial", shortLabel: "Burial", section: "research" },
  { id: "places", label: "Places", shortLabel: "Places", section: "research" },
  { id: "sources", label: "Sources", shortLabel: "Sources", section: "sources" },
] as const;

export type CoverageFacetId = (typeof COVERAGE_FACETS)[number]["id"];

/**
 * Cell status for each of the 8 evidence facets:
 * - `verified`: backed by accepted/AI-accepted evidence, cited event, accepted relationship, or catalogued place
 * - `recorded`: recorded on profile/event/relationship/candidate claim, awaiting verification or acceptance
 * - `missing`: no evidence recorded yet
 * - `conflict`: open conflicting claim or vital contradiction (e.g., living flag vs recorded death)
 * - `exempt`: intentionally not expected (e.g., death/burial/census for a living or unknown-status person)
 */
export type CoverageCellStatus = "verified" | "recorded" | "missing" | "conflict" | "exempt";

export const COVERAGE_STATUS_LABELS: Record<CoverageCellStatus, string> = {
  verified: "Verified",
  recorded: "Recorded",
  missing: "Missing",
  conflict: "Conflict",
  exempt: "Living · N/A",
};

export type CoverageCell = {
  facet: CoverageFacetId;
  status: CoverageCellStatus;
  detail: string;
  targetSection: "sources" | "research";
};

export type CoverageRow = {
  person: AtlasPerson;
  name: string;
  ahnentafel: number;
  /** 1-based generation (1 = Focus, 2 = Parents, ..., 6 = 3× Great-grandparents). */
  generation: number;
  lineages: LineageTag[];
  edgeProposed: boolean;
  cells: Record<CoverageFacetId, CoverageCell>;
  verifiedCount: number;
  recordedCount: number;
  missingCount: number;
  conflictCount: number;
  applicableCount: number;
  /** Percentage of applicable facets that are Verified (0..100). */
  verifiedPct: number;
  /** Percentage of applicable facets that are Verified or Recorded (0..100). */
  coveredPct: number;
};

export type CoverageGenerationGroup = {
  generation: number;
  label: string;
  rows: CoverageRow[];
  verifiedCells: number;
  recordedCells: number;
  missingCells: number;
  conflictCells: number;
  applicableCells: number;
  verifiedPct: number;
  coveredPct: number;
};

export type CoverageFacetSummary = {
  facet: CoverageFacetId;
  label: string;
  verified: number;
  recorded: number;
  missing: number;
  conflict: number;
  exempt: number;
};

export type CoverageMatrix = {
  focusPerson: AtlasPerson | null;
  maxGenerations: number;
  lineage: OriginLineageFilter;
  includeProposed: boolean;
  rows: CoverageRow[];
  groups: CoverageGenerationGroup[];
  facetSummaries: CoverageFacetSummary[];
  totals: {
    people: number;
    verified: number;
    recorded: number;
    missing: number;
    conflict: number;
    exempt: number;
    applicable: number;
    verifiedPct: number;
    coveredPct: number;
  };
};

export type BuildCoverageOptions = {
  maxGenerations?: number;
  lineage?: OriginLineageFilter;
  includeProposed?: boolean;
};

const MAX_COVERAGE_GENERATIONS = MAX_FAN_GENERATIONS; // Gen 1–6

function isLivingPrivate(person: Pick<AtlasPerson, "living" | "livingStatusUnknown">): boolean {
  return person.living || person.livingStatusUnknown;
}

function hasCitedEvent(index: AtlasIndex, personId: string, eventTypes: readonly string[]): boolean {
  for (const link of index.eventsByPerson.get(personId) ?? []) {
    if (link.role !== "primary") continue;
    if (!eventTypes.includes(link.event.type)) continue;
    if ((index.citationIdsByTarget.get(targetKey("event", link.event.id)) ?? []).length > 0) {
      return true;
    }
  }
  return false;
}

function hasEvent(index: AtlasIndex, personId: string, eventTypes: readonly string[]): boolean {
  for (const link of index.eventsByPerson.get(personId) ?? []) {
    if (link.role !== "primary") continue;
    if (eventTypes.includes(link.event.type)) return true;
  }
  return false;
}

function evaluatePersonFacets(
  index: AtlasIndex,
  person: AtlasPerson,
  relReviewById: Map<string, "proposed" | "accepted" | "ai_accepted" | null>,
): Record<CoverageFacetId, CoverageCell> {
  const living = isLivingPrivate(person);
  const claims = (index.claimsByPerson.get(person.id) ?? []).filter((c) => c.status !== "rejected");
  const primaryEvents = (index.eventsByPerson.get(person.id) ?? []).filter((link) => link.role === "primary");

  const evalClaimFacet = (
    facet: CoverageFacetId,
    targetSection: "sources" | "research",
    matcher: (claim: (typeof claims)[number]) => boolean,
    eventTypes: readonly string[],
    hasRecordedProfile: boolean,
    labels: { verified: string; recorded: string; missing: string; conflict: string },
  ): CoverageCell => {
    const matching = claims.filter(matcher);
    const conflictCount = matching.filter((c) => c.status === "conflict").length;
    if (conflictCount > 0) {
      return {
        facet,
        status: "conflict",
        detail: `${conflictCount} conflicting ${labels.conflict}`,
        targetSection,
      };
    }
    const accepted = matching.some((c) => c.status === "accepted" || c.status === "ai_accepted");
    if (accepted || hasCitedEvent(index, person.id, eventTypes)) {
      return { facet, status: "verified", detail: labels.verified, targetSection };
    }
    if (hasRecordedProfile || matching.length > 0 || hasEvent(index, person.id, eventTypes)) {
      return { facet, status: "recorded", detail: labels.recorded, targetSection };
    }
    return { facet, status: "missing", detail: labels.missing, targetSection };
  };

  // 1. Birth
  const hasBirthProfile = Boolean(
    person.birthYear !== null || person.birthDate || person.birthPlaceId || person.birthPlaceName,
  );
  const birthYearHint = !living && person.birthYear !== null ? ` (${person.birthYear})` : "";
  const birthCell = evalClaimFacet(
    "birth",
    "sources",
    (c) => c.factType === "birth",
    ["birth"],
    hasBirthProfile,
    {
      verified: living ? "Birth verified (details private)" : `Birth verified${birthYearHint}`,
      recorded: living ? "Birth recorded (details private)" : `Birth recorded${birthYearHint} — awaiting source verification`,
      missing: "No birth date, place or claim recorded",
      conflict: "birth claim(s)",
    },
  );

  // 2. Death
  const hasDeathProfile = Boolean(
    person.deathYear !== null || person.deathDate || person.deathPlaceId || person.deathPlaceName,
  );
  let deathCell: CoverageCell;
  if (living) {
    if (hasDeathProfile || hasEvent(index, person.id, ["death"])) {
      deathCell = {
        facet: "death",
        status: "conflict",
        detail: `Recorded death conflicts with ${person.livingStatusUnknown ? "unknown living status" : "living flag"}`,
        targetSection: "sources",
      };
    } else {
      deathCell = {
        facet: "death",
        status: "exempt",
        detail: person.livingStatusUnknown ? "Living status unknown" : "Living person",
        targetSection: "sources",
      };
    }
  } else {
    const deathYearHint = person.deathYear !== null ? ` (${person.deathYear})` : "";
    deathCell = evalClaimFacet(
      "death",
      "sources",
      (c) => c.factType === "death",
      ["death"],
      hasDeathProfile,
      {
        verified: `Death verified${deathYearHint}`,
        recorded: `Death recorded${deathYearHint} — awaiting source verification`,
        missing: "No death date, place or claim recorded",
        conflict: "death claim(s)",
      },
    );
  }

  // 3. Parents
  const parentIds = index.parents.get(person.id) ?? [];
  const parentClaims = claims.filter((c) => c.factType === "parent" || c.factType === "parents");
  const parentConflicts = parentClaims.filter((c) => c.status === "conflict").length;
  let acceptedParents = 0;
  let proposedParents = 0;
  for (const pid of parentIds) {
    const key = `${pid}>${person.id}`;
    const relId = index.parentChildRelationship.get(key);
    const relStatus = relId ? relReviewById.get(relId) ?? null : null;
    const hasRelCitation = relId ? (index.citationIdsByTarget.get(targetKey("relationship", relId)) ?? []).length > 0 : false;
    if (index.parentChildProposed.has(key)) {
      proposedParents += 1;
    } else if (relStatus === "accepted" || relStatus === "ai_accepted" || index.parentChildAccepted.has(key) || hasRelCitation) {
      acceptedParents += 1;
    }
  }
  let parentsCell: CoverageCell;
  if (parentConflicts > 0) {
    parentsCell = {
      facet: "parents",
      status: "conflict",
      detail: `${parentConflicts} conflicting parent claim(s)`,
      targetSection: "research",
    };
  } else if (acceptedParents >= 2) {
    parentsCell = {
      facet: "parents",
      status: "verified",
      detail: `${acceptedParents} accepted/cited parents linked`,
      targetSection: "research",
    };
  } else if (parentIds.length > 0 || parentClaims.length > 0) {
    const note =
      proposedParents > 0 && acceptedParents === 0
        ? `${parentIds.length} parent(s) linked (proposed — pending review)`
        : parentIds.length >= 2
          ? `${parentIds.length} parents recorded (${acceptedParents} verified)`
          : `${parentIds.length} of 2 parents recorded`;
    parentsCell = { facet: "parents", status: "recorded", detail: note, targetSection: "research" };
  } else {
    parentsCell = {
      facet: "parents",
      status: "missing",
      detail: "No parents linked in this view",
      targetSection: "research",
    };
  }

  // 4. Spouses
  const spouseLinks = spousesOf(index, person.id);
  const marriageClaims = claims.filter((c) => c.factType === "marriage" || c.factType === "spouse");
  const marriageConflicts = marriageClaims.filter((c) => c.status === "conflict").length;
  let verifiedSpouseCount = 0;
  let establishedSpouseCount = 0;
  let proposedSpouseCount = 0;
  for (const { link } of spouseLinks) {
    if (link.proposed) {
      proposedSpouseCount += 1;
      continue;
    }
    establishedSpouseCount += 1;
    const relStatus = relReviewById.get(link.relationshipId) ?? null;
    const hasCitation = (index.citationIdsByTarget.get(targetKey("relationship", link.relationshipId)) ?? []).length > 0;
    if (relStatus === "accepted" || relStatus === "ai_accepted" || hasCitation) {
      verifiedSpouseCount += 1;
    }
  }
  const acceptedMarriageClaim = marriageClaims.some((c) => c.status === "accepted" || c.status === "ai_accepted");
  const citedMarriageEvent = hasCitedEvent(index, person.id, ["marriage"]);
  let spousesCell: CoverageCell;
  if (marriageConflicts > 0) {
    spousesCell = {
      facet: "spouses",
      status: "conflict",
      detail: `${marriageConflicts} conflicting marriage/spouse claim(s)`,
      targetSection: "research",
    };
  } else if (verifiedSpouseCount > 0 || acceptedMarriageClaim || citedMarriageEvent) {
    const verifiedDetail =
      verifiedSpouseCount > 0
        ? proposedSpouseCount > 0
          ? `${verifiedSpouseCount} verified spouse link${verifiedSpouseCount === 1 ? "" : "s"} (${proposedSpouseCount} proposed pending review)`
          : `${verifiedSpouseCount} verified spouse link${verifiedSpouseCount === 1 ? "" : "s"}`
        : "Marriage evidence verified";
    spousesCell = {
      facet: "spouses",
      status: "verified",
      detail: verifiedDetail,
      targetSection: "research",
    };
  } else if (spouseLinks.length > 0 || marriageClaims.length > 0 || hasEvent(index, person.id, ["marriage"])) {
    const recordedDetail =
      establishedSpouseCount > 0
        ? proposedSpouseCount > 0
          ? `${establishedSpouseCount} spouse link${establishedSpouseCount === 1 ? "" : "s"} recorded (${proposedSpouseCount} proposed) — add marriage citation`
          : `${establishedSpouseCount} spouse link${establishedSpouseCount === 1 ? "" : "s"} recorded — add marriage citation`
        : proposedSpouseCount > 0
          ? `${proposedSpouseCount} proposed spouse link${proposedSpouseCount === 1 ? "" : "s"} pending review`
          : "Marriage event or claim recorded — awaiting verification";
    spousesCell = {
      facet: "spouses",
      status: "recorded",
      detail: recordedDetail,
      targetSection: "research",
    };
  } else {
    spousesCell = {
      facet: "spouses",
      status: "missing",
      detail: "No spouse or marriage recorded",
      targetSection: "research",
    };
  }

  // 5. Census
  let censusCell: CoverageCell;
  if (living) {
    censusCell = {
      facet: "census",
      status: "exempt",
      detail: person.livingStatusUnknown ? "Living status unknown" : "Living person",
      targetSection: "research",
    };
  } else {
    const preCensus = person.deathYear !== null && person.deathYear < 1790;
    censusCell = evalClaimFacet(
      "census",
      "research",
      (c) => c.factType === "census_residence" || c.factType === "census",
      ["census"],
      false,
      {
        verified: "Census record cited or accepted",
        recorded: "Census event/claim recorded — awaiting verification",
        missing: preCensus ? "No census recorded (died before 1790)" : "No census event or claim recorded",
        conflict: "census claim(s)",
      },
    );
  }

  // 6. Burial
  let burialCell: CoverageCell;
  if (living) {
    if (hasEvent(index, person.id, ["burial"])) {
      burialCell = {
        facet: "burial",
        status: "conflict",
        detail: "Recorded burial conflicts with living/unknown status",
        targetSection: "research",
      };
    } else {
      burialCell = {
        facet: "burial",
        status: "exempt",
        detail: person.livingStatusUnknown ? "Living status unknown" : "Living person",
        targetSection: "research",
      };
    }
  } else {
    burialCell = evalClaimFacet(
      "burial",
      "research",
      (c) =>
        c.factType === "burial" ||
        (c.factType === "other" && /^(burial|interment)$/i.test(c.label.trim())),
      ["burial"],
      false,
      {
        verified: "Burial verified by source or citation",
        recorded: "Burial recorded — awaiting source verification",
        missing: "No burial record linked yet",
        conflict: "burial claim(s)",
      },
    );
  }

  // 7. Places
  const hasLinkedPlace = Boolean(
    person.birthPlaceId ||
      person.deathPlaceId ||
      primaryEvents.some((link) => Boolean(link.event.placeId)),
  );
  const hasTextPlace = Boolean(
    person.birthPlaceName ||
      person.deathPlaceName ||
      primaryEvents.some((link) => Boolean(link.event.placeName)),
  );
  const samplePlace = living
    ? null
    : placeLabel(index, person.birthPlaceId, person.birthPlaceName) ??
      placeLabel(index, person.deathPlaceId, person.deathPlaceName);
  const placesCell: CoverageCell = hasLinkedPlace
    ? {
        facet: "places",
        status: "verified",
        detail: samplePlace ? `Catalogued place linked (${samplePlace})` : "Catalogued place linked",
        targetSection: "research",
      }
    : hasTextPlace
      ? {
          facet: "places",
          status: "recorded",
          detail: samplePlace
            ? `Text-only place (${samplePlace}) — link to Places`
            : "Text-only place recorded — link to Places",
          targetSection: "research",
        }
      : {
          facet: "places",
          status: "missing",
          detail: "No birth, death or event places recorded",
          targetSection: "research",
        };

  // 8. Sources
  let sourcesCell: CoverageCell;
  if (person.conflictCount > 0) {
    sourcesCell = {
      facet: "sources",
      status: "conflict",
      detail: `${person.conflictCount} open claim conflict(s) across ${person.sourceCount} source(s)`,
      targetSection: "sources",
    };
  } else if (
    person.sourceCount > 0 &&
    (person.proofState === "proof_ready" || person.proofState === "accepted" || person.proofState === "audited")
  ) {
    sourcesCell = {
      facet: "sources",
      status: "verified",
      detail: `${person.sourceCount} linked source(s) · ${person.proofState.replaceAll("_", " ")}`,
      targetSection: "sources",
    };
  } else if (person.sourceCount > 0 || person.claimCount > 0) {
    sourcesCell = {
      facet: "sources",
      status: "recorded",
      detail: `${person.sourceCount} source(s), ${person.claimCount} claim(s) — harvested / awaiting review`,
      targetSection: "sources",
    };
  } else {
    sourcesCell = {
      facet: "sources",
      status: "missing",
      detail: "No sources or claims linked yet",
      targetSection: "sources",
    };
  }

  return {
    birth: birthCell,
    death: deathCell,
    parents: parentsCell,
    spouses: spousesCell,
    census: censusCell,
    burial: burialCell,
    places: placesCell,
    sources: sourcesCell,
  };
}

/**
 * Build the generation-by-generation 8-facet Ancestor Proof & Evidence Heat Grid.
 */
export function buildCoverageMatrix(
  snapshot: AtlasSnapshot,
  focusPersonId: string | null,
  options: BuildCoverageOptions = {},
): CoverageMatrix {
  const maxGenerations = Math.max(
    1,
    Math.min(
      MAX_COVERAGE_GENERATIONS,
      Number.isFinite(options.maxGenerations) ? Math.trunc(options.maxGenerations!) : 4,
    ),
  );
  const lineage: OriginLineageFilter = options.lineage ?? "all";
  const includeProposed = options.includeProposed === true;
  const index = indexAtlas(snapshot, includeProposed);
  const focusPerson = focusPersonId ? index.people.get(focusPersonId) ?? null : null;

  const emptySummaries: CoverageFacetSummary[] = COVERAGE_FACETS.map((f) => ({
    facet: f.id,
    label: f.label,
    verified: 0,
    recorded: 0,
    missing: 0,
    conflict: 0,
    exempt: 0,
  }));

  if (!focusPerson) {
    return {
      focusPerson: null,
      maxGenerations,
      lineage,
      includeProposed,
      rows: [],
      groups: [],
      facetSummaries: emptySummaries,
      totals: {
        people: 0,
        verified: 0,
        recorded: 0,
        missing: 0,
        conflict: 0,
        exempt: 0,
        applicable: 0,
        verifiedPct: 0,
        coveredPct: 0,
      },
    };
  }

  const tree = buildPedigreeTree(snapshot, focusPerson.id, maxGenerations, { includeProposed });

  // Deduplicate pedigree collapse by keeping the shallowest (lowest Ahnentafel) occurrence,
  // while collecting all lineages and marking edgeProposed true only if all matching paths are proposed.
  const seen = new Map<
    string,
    {
      person: AtlasPerson;
      ahnentafel: number;
      generation: number;
      lineages: Set<LineageTag>;
      anyEstablished: boolean;
    }
  >();

  const pathProposedByAhn = new Set<number>();

  for (const node of tree.nodes) {
    const pathProposed =
      node.edgeProposed ||
      (node.ahnentafel > 1 && pathProposedByAhn.has(Math.floor(node.ahnentafel / 2)));
    if (pathProposed) pathProposedByAhn.add(node.ahnentafel);
    if (!node.person || node.cyclic) continue;
    const tag: LineageTag =
      node.generation === 0
        ? "focus"
        : node.slot < 2 ** (node.generation - 1)
          ? "paternal"
          : "maternal";
    if (lineage !== "all" && tag !== lineage) continue;

    const existing = seen.get(node.person.id);
    if (!existing) {
      seen.set(node.person.id, {
        person: node.person,
        ahnentafel: node.ahnentafel,
        generation: node.generation + 1,
        lineages: new Set([tag]),
        anyEstablished: !pathProposed,
      });
    } else {
      existing.lineages.add(tag);
      if (!pathProposed) existing.anyEstablished = true;
    }
  }

  const orderedEntries = [...seen.values()].sort((a, b) => a.ahnentafel - b.ahnentafel);
  const facetCounts = new Map<CoverageFacetId, CoverageFacetSummary>(
    COVERAGE_FACETS.map((f) => [
      f.id,
      { facet: f.id, label: f.label, verified: 0, recorded: 0, missing: 0, conflict: 0, exempt: 0 },
    ]),
  );

  const rows: CoverageRow[] = [];
  let totalVerified = 0;
  let totalRecorded = 0;
  let totalMissing = 0;
  let totalConflict = 0;
  let totalExempt = 0;

  const relReviewById = new Map(snapshot.relationships.map((rel) => [rel.id, rel.reviewStatus]));

  for (const entry of orderedEntries) {
    const cells = evaluatePersonFacets(index, entry.person, relReviewById);
    let verifiedCount = 0;
    let recordedCount = 0;
    let missingCount = 0;
    let conflictCount = 0;
    let exemptCount = 0;

    for (const facet of COVERAGE_FACETS) {
      const status = cells[facet.id].status;
      const summary = facetCounts.get(facet.id)!;
      summary[status] += 1;
      if (status === "verified") verifiedCount += 1;
      else if (status === "recorded") recordedCount += 1;
      else if (status === "missing") missingCount += 1;
      else if (status === "conflict") conflictCount += 1;
      else exemptCount += 1;
    }

    const applicableCount = COVERAGE_FACETS.length - exemptCount;
    totalVerified += verifiedCount;
    totalRecorded += recordedCount;
    totalMissing += missingCount;
    totalConflict += conflictCount;
    totalExempt += exemptCount;

    rows.push({
      person: entry.person,
      name: personName(entry.person),
      ahnentafel: entry.ahnentafel,
      generation: entry.generation,
      lineages: [...entry.lineages].sort() as LineageTag[],
      edgeProposed: !entry.anyEstablished,
      cells,
      verifiedCount,
      recordedCount,
      missingCount,
      conflictCount,
      applicableCount,
      verifiedPct: applicableCount > 0 ? Math.round((verifiedCount / applicableCount) * 100) : 0,
      coveredPct: applicableCount > 0 ? Math.round(((verifiedCount + recordedCount) / applicableCount) * 100) : 0,
    });
  }

  const groups: CoverageGenerationGroup[] = [];
  for (let gen = 1; gen <= maxGenerations; gen++) {
    const genRows = rows.filter((row) => row.generation === gen);
    if (!genRows.length) continue;
    const verifiedCells = genRows.reduce((s, r) => s + r.verifiedCount, 0);
    const recordedCells = genRows.reduce((s, r) => s + r.recordedCount, 0);
    const missingCells = genRows.reduce((s, r) => s + r.missingCount, 0);
    const conflictCells = genRows.reduce((s, r) => s + r.conflictCount, 0);
    const applicableCells = genRows.reduce((s, r) => s + r.applicableCount, 0);
    groups.push({
      generation: gen,
      label: generationLabel(gen),
      rows: genRows,
      verifiedCells,
      recordedCells,
      missingCells,
      conflictCells,
      applicableCells,
      verifiedPct: applicableCells > 0 ? Math.round((verifiedCells / applicableCells) * 100) : 0,
      coveredPct: applicableCells > 0 ? Math.round(((verifiedCells + recordedCells) / applicableCells) * 100) : 0,
    });
  }

  const totalApplicable = totalVerified + totalRecorded + totalMissing + totalConflict;

  return {
    focusPerson,
    maxGenerations,
    lineage,
    includeProposed,
    rows,
    groups,
    facetSummaries: COVERAGE_FACETS.map((f) => facetCounts.get(f.id)!),
    totals: {
      people: rows.length,
      verified: totalVerified,
      recorded: totalRecorded,
      missing: totalMissing,
      conflict: totalConflict,
      exempt: totalExempt,
      applicable: totalApplicable,
      verifiedPct: totalApplicable > 0 ? Math.round((totalVerified / totalApplicable) * 100) : 0,
      coveredPct: totalApplicable > 0 ? Math.round(((totalVerified + totalRecorded) / totalApplicable) * 100) : 0,
    },
  };
}

/* ------------------------------------------- "Who Could Have Met?" Overlap */

export type HistoricalEraMarker = {
  id: string;
  label: string;
  shortLabel: string;
  /** True historical start/end years shown in legend and tooltips. */
  startYear: number;
  endYear: number;
  /** Clamped years for drawing inside the visible timeline axis. */
  drawStartYear: number;
  drawEndYear: number;
  kind: "historical" | "vault";
};

export const BUILTIN_HISTORICAL_ERAS: readonly Omit<HistoricalEraMarker, "drawStartYear" | "drawEndYear">[] = [
  { id: "era-am-rev", label: "American Revolution", shortLabel: "Rev. War", startYear: 1775, endYear: 1783, kind: "historical" },
  { id: "era-irish-famine", label: "Great Irish Famine", shortLabel: "Irish Famine", startYear: 1845, endYear: 1852, kind: "historical" },
  { id: "era-civil-war", label: "U.S. Civil War", shortLabel: "Civil War", startYear: 1861, endYear: 1865, kind: "historical" },
  { id: "era-ww1", label: "World War I", shortLabel: "WWI", startYear: 1914, endYear: 1918, kind: "historical" },
  { id: "era-1918-flu", label: "1918 Flu Pandemic", shortLabel: "1918 Flu", startYear: 1918, endYear: 1920, kind: "historical" },
  { id: "era-depression", label: "Great Depression", shortLabel: "Depression", startYear: 1929, endYear: 1939, kind: "historical" },
  { id: "era-ww2", label: "World War II", shortLabel: "WWII", startYear: 1939, endYear: 1945, kind: "historical" },
  { id: "era-moon", label: "Apollo 11 Moon Landing", shortLabel: "1969", startYear: 1969, endYear: 1969, kind: "historical" },
];

export type OverlapSpan = {
  person: AtlasPerson;
  name: string;
  generation: number;
  generationLabel: string;
  lineages: LineageTag[];
  edgeProposed: boolean;
  startYear: number;
  endYear: number;
  startEstimated: boolean;
  endEstimated: boolean;
  isAnchor: boolean;
  overlapped: boolean;
  overlapStart: number | null;
  overlapEnd: number | null;
  /** Overlapping years (>= 0 when overlapped, null when no overlap). */
  overlapYears: number | null;
  /** Years separating non-overlapping lifespans (positive integer when not overlapped). */
  gapYears: number | null;
  /** Human-readable relationship timing note (e.g., "Overlapped 1900–1910 · 10 yrs" or "Died 12 yrs before"). */
  overlapSummary: string;
  /** Anchor's age range during the overlap when the anchor has an exact recorded birth year. */
  anchorAgeRange: string | null;
};

export type GenerationalOverlap = {
  focusPerson: AtlasPerson | null;
  anchor: OverlapSpan | null;
  /** True when the requested anchor was living/unknown-status, so a deceased ancestor was chosen instead. */
  anchorFallbackFromLiving: boolean;
  /** All dated deceased people in the active tree eligible to serve as the overlap anchor. */
  anchorCandidates: { id: string; name: string; generation: number; lifespan: string }[];
  rows: OverlapSpan[];
  overlappedCount: number;
  nonOverlappedCount: number;
  excludedLivingCount: number;
  undatedDeceasedCount: number;
  timelineStart: number;
  timelineEnd: number;
  ticks: number[];
  eras: HistoricalEraMarker[];
};

const ESTIMATED_LIFESPAN = 72;
const MAX_SENSIBLE_LIFESPAN = 115;

function eventTouchesLivingPerson(index: AtlasIndex, eventId: string): boolean {
  for (const participant of index.peopleByEvent.get(eventId) ?? []) {
    const other = index.people.get(participant.personId);
    if (other && isLivingPrivate(other)) return true;
  }
  return false;
}

function resolveDeceasedSpan(
  index: AtlasIndex,
  person: AtlasPerson,
  currentYear: number,
  allowEventFallback: boolean,
): { startYear: number; endYear: number; startEstimated: boolean; endEstimated: boolean } | null {
  if (isLivingPrivate(person)) return null;

  // Never borrow dates from events shared with any living or unknown-status participant.
  // When persons or personEvents were capped, skip event fallback altogether so a truncated
  // living co-participant cannot hide behind a retained event.
  const eventYears = allowEventFallback
    ? (index.eventsByPerson.get(person.id) ?? [])
        .filter((link) => link.role === "primary" && link.event.year !== null && !eventTouchesLivingPerson(index, link.event.id))
        .map((link) => link.event.year as number)
    : [];

  let startYear = person.birthYear;
  let endYear = person.deathYear;
  let startEstimated = false;
  let endEstimated = false;

  // Reject impossible negative spans or >115yr exact spans as undated rather than plotting garbage.
  if (startYear !== null && endYear !== null && (endYear < startYear || endYear - startYear > MAX_SENSIBLE_LIFESPAN)) {
    return null;
  }

  if (startYear === null && endYear === null) {
    if (!eventYears.length) return null;
    startYear = Math.min(...eventYears);
    endYear = Math.max(...eventYears);
    startEstimated = true;
    endEstimated = true;
  } else if (startYear !== null && endYear === null) {
    const latestEvent = eventYears.length ? Math.max(...eventYears) : startYear;
    endYear = Math.min(currentYear, Math.max(latestEvent, startYear + ESTIMATED_LIFESPAN));
    if (endYear < startYear) endYear = startYear;
    endEstimated = true;
  } else if (startYear === null && endYear !== null) {
    const earliestEvent = eventYears.length ? Math.min(...eventYears) : endYear;
    startYear = Math.min(earliestEvent, endYear - ESTIMATED_LIFESPAN);
    if (startYear > endYear) startYear = endYear;
    startEstimated = true;
  }

  if (startYear === null || endYear === null) return null;
  return { startYear, endYear, startEstimated, endEstimated };
}

function overlapTicks(start: number, end: number): number[] {
  const span = Math.max(1, end - start);
  const step = span > 250 ? 50 : span > 120 ? 25 : span > 50 ? 10 : 5;
  const first = Math.ceil(start / step) * step;
  const ticks: number[] = [];
  for (let year = first; year <= end && ticks.length < 20; year += step) {
    ticks.push(year);
  }
  return ticks;
}

export type BuildOverlapOptions = {
  /** Person ID to compare everyone against (defaults to focusPersonId; must be deceased to anchor). */
  anchorPersonId?: string | null;
  maxGenerations?: number;
  lineage?: OriginLineageFilter;
  includeProposed?: boolean;
  currentYear?: number;
};

/**
 * Build the "Who Could Have Met?" Generational Overlap Lens.
 * Strictly excludes living and unknown-status people so no living dates ever appear.
 */
export function buildGenerationalOverlap(
  snapshot: AtlasSnapshot,
  focusPersonId: string | null,
  options: BuildOverlapOptions = {},
): GenerationalOverlap {
  const maxGenerations = Math.max(
    1,
    Math.min(
      MAX_COVERAGE_GENERATIONS,
      Number.isFinite(options.maxGenerations) ? Math.trunc(options.maxGenerations!) : 6,
    ),
  );
  const lineage: OriginLineageFilter = options.lineage ?? "all";
  const includeProposed = options.includeProposed === true;
  const currentYear = options.currentYear ?? new Date().getUTCFullYear();
  const index = indexAtlas(snapshot, includeProposed);
  const focusPerson = focusPersonId ? index.people.get(focusPersonId) ?? null : null;

  const empty: GenerationalOverlap = {
    focusPerson,
    anchor: null,
    anchorFallbackFromLiving: false,
    anchorCandidates: [],
    rows: [],
    overlappedCount: 0,
    nonOverlappedCount: 0,
    excludedLivingCount: 0,
    undatedDeceasedCount: 0,
    timelineStart: currentYear - 150,
    timelineEnd: currentYear,
    ticks: overlapTicks(currentYear - 150, currentYear),
    eras: [],
  };
  if (!focusPerson) return empty;

  const tree = buildPedigreeTree(snapshot, focusPerson.id, maxGenerations, { includeProposed });

  type Collected = {
    person: AtlasPerson;
    ahnentafel: number;
    generation: number;
    lineages: Set<LineageTag>;
    anyEstablished: boolean;
  };
  const seen = new Map<string, Collected>();

  const pathProposedByAhn = new Set<number>();

  for (const node of tree.nodes) {
    const pathProposed =
      node.edgeProposed ||
      (node.ahnentafel > 1 && pathProposedByAhn.has(Math.floor(node.ahnentafel / 2)));
    if (pathProposed) pathProposedByAhn.add(node.ahnentafel);
    if (!node.person || node.cyclic) continue;
    const tag: LineageTag =
      node.generation === 0
        ? "focus"
        : node.slot < 2 ** (node.generation - 1)
          ? "paternal"
          : "maternal";
    if (lineage !== "all" && tag !== lineage) continue;
    const existing = seen.get(node.person.id);
    if (!existing) {
      seen.set(node.person.id, {
        person: node.person,
        ahnentafel: node.ahnentafel,
        generation: node.generation + 1,
        lineages: new Set([tag]),
        anyEstablished: !pathProposed,
      });
    } else {
      existing.lineages.add(tag);
      if (!pathProposed) existing.anyEstablished = true;
    }
  }

  let excludedLivingCount = 0;
  let undatedDeceasedCount = 0;
  const datedEntries: (Collected & {
    startYear: number;
    endYear: number;
    startEstimated: boolean;
    endEstimated: boolean;
  })[] = [];

  const allowEventFallback = !snapshot.limits.persons.capped && !snapshot.limits.personEvents.capped;

  for (const entry of [...seen.values()].sort((a, b) => a.ahnentafel - b.ahnentafel)) {
    if (isLivingPrivate(entry.person)) {
      excludedLivingCount += 1;
      continue;
    }
    const span = resolveDeceasedSpan(index, entry.person, currentYear, allowEventFallback);
    if (!span) {
      undatedDeceasedCount += 1;
      continue;
    }
    datedEntries.push({ ...entry, ...span });
  }

  if (!datedEntries.length) {
    return {
      ...empty,
      excludedLivingCount,
      undatedDeceasedCount,
    };
  }

  const requestedAnchorId = options.anchorPersonId ?? focusPerson.id;
  const requestedPerson = index.people.get(requestedAnchorId) ?? null;
  const requestedIsLiving = requestedPerson ? isLivingPrivate(requestedPerson) : false;

  // Anchor strictly from the active filtered `datedEntries` so turning off proposed links
  // or changing lineage/generation filters can never reinsert an excluded person.
  let anchorEntry = datedEntries.find((e) => e.person.id === requestedAnchorId) ?? null;
  let anchorFallbackFromLiving = false;

  if (!anchorEntry) {
    anchorEntry = datedEntries[0];
    if (requestedIsLiving) anchorFallbackFromLiving = true;
  }

  const anchorCandidates = datedEntries.map((entry) => ({
    id: entry.person.id,
    name: personName(entry.person),
    generation: entry.generation,
    lifespan: `${entry.startYear}${entry.startEstimated ? "?" : ""}–${entry.endYear}${entry.endEstimated ? "?" : ""}`,
  }));

  const anchorExactBirth = !anchorEntry.startEstimated ? anchorEntry.startYear : null;
  const anchorFirstName = anchorEntry.person.given.trim() || personName(anchorEntry.person);

  const rows: OverlapSpan[] = datedEntries.map((entry) => {
    const isAnchor = entry.person.id === anchorEntry!.person.id;
    const overlapStart = Math.max(anchorEntry!.startYear, entry.startYear);
    const overlapEnd = Math.min(anchorEntry!.endYear, entry.endYear);
    const overlapped = overlapEnd >= overlapStart;
    const overlapYears = overlapped ? overlapEnd - overlapStart : null;
    const gapYears = overlapped ? null : overlapStart - overlapEnd;
    const estimatedAny = anchorEntry!.startEstimated || anchorEntry!.endEstimated || entry.startEstimated || entry.endEstimated;

    let anchorAgeRange: string | null = null;
    if (!isAnchor && overlapped && anchorExactBirth !== null) {
      const ageFrom = Math.max(0, overlapStart - anchorExactBirth);
      const ageTo = Math.max(ageFrom, overlapEnd - anchorExactBirth);
      anchorAgeRange = ageFrom === ageTo ? `${anchorFirstName} age ${ageFrom}` : `${anchorFirstName} age ${ageFrom}–${ageTo}`;
    }

    let overlapSummary: string;
    if (isAnchor) {
      overlapSummary = "Comparison anchor";
    } else if (overlapped) {
      const approx = estimatedAny ? "est. " : "";
      if (overlapYears === 0) {
        overlapSummary = `Same year (${approx}${overlapStart})`;
      } else {
        overlapSummary = `Could have met · ${approx}${overlapStart}–${overlapEnd} (${overlapYears} yr${overlapYears === 1 ? "" : "s"})`;
      }
    } else if (entry.endYear < anchorEntry!.startYear) {
      overlapSummary = `Died ${gapYears} yr${gapYears === 1 ? "" : "s"} before ${anchorFirstName} was born`;
    } else {
      overlapSummary = `Born ${gapYears} yr${gapYears === 1 ? "" : "s"} after ${anchorFirstName} died`;
    }

    return {
      person: entry.person,
      name: personName(entry.person),
      generation: entry.generation,
      generationLabel: generationLabel(entry.generation),
      lineages: [...entry.lineages].sort() as LineageTag[],
      edgeProposed: !entry.anyEstablished,
      startYear: entry.startYear,
      endYear: entry.endYear,
      startEstimated: entry.startEstimated,
      endEstimated: entry.endEstimated,
      isAnchor,
      overlapped,
      overlapStart: overlapped ? overlapStart : null,
      overlapEnd: overlapped ? overlapEnd : null,
      overlapYears,
      gapYears,
      overlapSummary,
      anchorAgeRange,
    };
  });

  // Sort: anchor first, then generation ascending, then overlapping before non-overlapping, then startYear.
  rows.sort(
    (a, b) =>
      Number(b.isAnchor) - Number(a.isAnchor) ||
      a.generation - b.generation ||
      Number(b.overlapped) - Number(a.overlapped) ||
      a.startYear - b.startYear ||
      a.name.localeCompare(b.name),
  );

  const anchorRow = rows.find((r) => r.isAnchor) ?? null;
  const nonAnchor = rows.filter((r) => !r.isAnchor);
  const overlappedCount = nonAnchor.filter((r) => r.overlapped).length;
  const nonOverlappedCount = nonAnchor.length - overlappedCount;

  const minYear = Math.min(...rows.map((r) => r.startYear));
  const maxYear = Math.max(...rows.map((r) => r.endYear));
  const timelineStart = Math.floor((minYear - 5) / 10) * 10;
  const rawEnd = Math.ceil((maxYear + 5) / 10) * 10;
  const timelineEnd = Math.max(
    timelineStart + 10,
    maxYear <= currentYear ? Math.min(currentYear + 5, rawEnd) : rawEnd,
  );

  // Merge built-in historical markers with strictly owner-reviewed vault historical contexts inside the window.
  const vaultEras: HistoricalEraMarker[] = snapshot.contexts
    .filter((ctx) => ctx.reviewStatus === "reviewed" && ctx.endYear >= timelineStart && ctx.startYear <= timelineEnd)
    .slice(0, 6)
    .map((ctx) => ({
      id: `ctx-${ctx.id}`,
      label: ctx.title,
      shortLabel: ctx.title.length > 18 ? `${ctx.title.slice(0, 17)}…` : ctx.title,
      startYear: ctx.startYear,
      endYear: ctx.endYear,
      drawStartYear: Math.max(ctx.startYear, timelineStart),
      drawEndYear: Math.min(ctx.endYear, timelineEnd),
      kind: "vault",
    }));

  const builtinEras: HistoricalEraMarker[] = BUILTIN_HISTORICAL_ERAS.filter(
    (era) => era.endYear >= timelineStart && era.startYear <= timelineEnd,
  ).map((era) => ({
    ...era,
    drawStartYear: Math.max(era.startYear, timelineStart),
    drawEndYear: Math.min(era.endYear, timelineEnd),
  }));

  const eras = [...builtinEras, ...vaultEras].sort(
    (a, b) => a.startYear - b.startYear || a.label.localeCompare(b.label),
  );

  return {
    focusPerson,
    anchor: anchorRow,
    anchorFallbackFromLiving,
    anchorCandidates,
    rows,
    overlappedCount,
    nonOverlappedCount,
    excludedLivingCount,
    undatedDeceasedCount,
    timelineStart,
    timelineEnd,
    ticks: overlapTicks(timelineStart, timelineEnd),
    eras,
  };
}

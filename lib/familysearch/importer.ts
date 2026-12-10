import type { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import type { CaptureMemory, CapturePackage, CaptureSource } from "@/lib/familysearch/capture";
import { extractFactsFromSource, findSourceFactConflicts } from "@/lib/familysearch/sourceFacts";

type ImportArtifactPaths = {
  capturePackagePath?: string;
  evidencePackPath?: string;
  rawDocumentPath?: string;
  contextualizedPath?: string;
};

export interface ImportCaptureOptions {
  client: ConvexHttpClient;
  vaultOwnerId: string;
  capture: CapturePackage;
  compatibilityMode: boolean;
  artifactPaths: ImportArtifactPaths;
}

export interface ImportCaptureResult {
  personId: string;
  personFsId: string;
  personName: string;
  counts: {
    sources: number;
    citations: number;
    memories: number;
    relationships: number;
    places: number;
    events: number;
    warnings: number;
  };
  warnings: string[];
  importRunId: string;
  mergeStatus: "created" | "merged" | "updated" | "partial";
}

type NormalizedPlace = {
  placeId: string;
  name: string;
  fullName: string;
};

export async function importCapturePackageToConvex({
  client,
  vaultOwnerId,
  capture,
  compatibilityMode,
  artifactPaths,
}: ImportCaptureOptions): Promise<ImportCaptureResult> {
  const personName = splitName(capture.person.name);
  const warnings = [
    ...capture.diagnostics.warnings.map((warning) => warning.message),
    ...capture.diagnostics.errors.map((error) => error.message),
  ];

  const personResult = await client.mutation(api.vaultMutations.upsertPerson, {
    vaultOwnerId,
    fsId: capture.person.familySearchId,
    name: personName,
    sex: inferSex(capture.sources),
    living: capture.person.deathDate ? false : undefined,
    birth: buildLifeFact(capture.person.birthDate),
    death: buildLifeFact(capture.person.deathDate),
    tags: ["familysearch-import"],
    notes: compatibilityMode
      ? "Imported via legacy evidence-pack compatibility flow."
      : `Imported from FamilySearch ${capture.pageType} capture.`,
  });

  const personId = String(personResult.personId);
  const counts = {
    sources: 0,
    citations: 0,
    memories: 0,
    relationships: 0,
    places: 0,
    events: 0,
    warnings: warnings.length,
  };

  const placeCache = new Map<string, NormalizedPlace>();
  const factConflicts = new Map(
    findSourceFactConflicts(
      capture,
      capture.sources.flatMap((source) => extractFactsFromSource(source))
    ).map((conflict) => [conflict.factKey, conflict])
  );

  for (const source of capture.sources) {
    counts.sources += 1;

    const sourceType = classifySourceType(source.title, source.sourceType);
    const sourceResult = await client.mutation(api.vaultMutations.upsertSource, {
      vaultOwnerId,
      title: source.title,
      type: sourceType,
      repository: "FamilySearch",
      url: source.webPageUrl,
      fsId: source.id,
      importKey: `fs-source:${capture.person.familySearchId}:${source.sourceKey}`,
      notes: [source.citation, source.rawText].filter(Boolean).join("\n\n") || undefined,
    });

    const citationResult = await client.mutation(api.vaultMutations.upsertCitation, {
      vaultOwnerId,
      sourceId: sourceResult.sourceId,
      isEvidence: true,
      importKey: `fs-citation:${capture.person.familySearchId}:${source.sourceKey}`,
      page: source.date,
      confidence: inferCitationConfidence(source),
      extractedText: source.citation || source.rawText || undefined,
      editedText: source.rawText || undefined,
      url: source.webPageUrl,
      accessDate: capture.capturedAt.slice(0, 10),
      notes: source.tags.length > 0 ? `Tags: ${source.tags.join(", ")}` : undefined,
    });
    counts.citations += 1;

    await client.mutation(api.citations.linkToTarget, {
      vaultOwnerId,
      citationId: citationResult.citationId,
      targetType: "person",
      targetId: personId,
      field: "imported_source",
    });

    for (const fact of extractFactsFromSource(source)) {
      const conflict = factConflicts.get(fact.factKey);
      await client.mutation(api.vaultMutations.upsertSourceFact, {
        vaultOwnerId,
        personId: personResult.personId,
        sourceId: sourceResult.sourceId,
        citationId: citationResult.citationId,
        importKey: `fs-fact:${capture.person.familySearchId}:${fact.factKey}`,
        factType: fact.factType,
        label: fact.label,
        value: fact.value,
        date: fact.date,
        place: fact.place,
        confidence: conflict ? "low" : fact.confidence,
        status: conflict ? "conflict" : "candidate",
        conflictReason: conflict?.reason,
      });
    }

    const sourcePlaces = source.placeMentions.length > 0 ? source.placeMentions : extractPlaceMentions(source);
    for (const placeMention of sourcePlaces) {
      const normalizedPlace = await ensurePlace(
        client,
        vaultOwnerId,
        placeCache,
        placeMention.name,
        "fullName" in placeMention ? placeMention.fullName : undefined
      );
      counts.places += normalizedPlace.created ? 1 : 0;
      await client.mutation(api.citations.linkToTarget, {
        vaultOwnerId,
        citationId: citationResult.citationId,
        targetType: "place",
        targetId: normalizedPlace.place.placeId,
        field: placeMention.role || "mentioned_in_source",
      });
    }

    const eventInput = await buildEventFromSource(client, vaultOwnerId, placeCache, source);
    if (eventInput) {
      const eventResult = await client.mutation(api.vaultMutations.upsertEvent, {
        vaultOwnerId,
        ...eventInput,
      });
      counts.events += eventResult.created ? 1 : 0;
      await client.mutation(api.vaultMutations.upsertPersonEvent, {
        vaultOwnerId,
        personId: personResult.personId,
        eventId: eventResult.eventId,
        role: "primary",
      });
      await client.mutation(api.citations.linkToTarget, {
        vaultOwnerId,
        citationId: citationResult.citationId,
        targetType: "event",
        targetId: String(eventResult.eventId),
        field: source.title,
      });
    }

    const relatedPeople = source.relatedPeople.length > 0 ? source.relatedPeople : extractRelatedPeople(source);
    for (const related of relatedPeople) {
      if (isPrimaryPersonReference(related.name, related.role, capture.person.name)) {
        continue;
      }

      const relatedFamilySearchId = "familySearchId" in related ? related.familySearchId : undefined;
      if (relatedFamilySearchId) {
        const relatedPersonName = splitName(related.name);
        const relatedPerson = await client.mutation(api.vaultMutations.upsertPerson, {
          vaultOwnerId,
          fsId: relatedFamilySearchId,
          name: relatedPersonName,
          sex: inferSexFromRole(related.role),
          notes: `Discovered from ${source.title}`,
        });

        const relation = await maybeCreateRelationship(client, vaultOwnerId, {
          personId: personResult.personId,
          anchorPersonFsId: capture.person.familySearchId,
          relatedPersonId: relatedPerson.personId,
          relatedPersonFsId: relatedFamilySearchId,
          relatedName: related.name,
          role: related.role,
          sourceKey: source.sourceKey,
        });

        if (relation) {
          counts.relationships += relation.created ? 1 : 0;
          await client.mutation(api.citations.linkToTarget, {
            vaultOwnerId,
            citationId: citationResult.citationId,
            targetType: "relationship",
            targetId: relation.relationshipId,
            field: related.role || "related_person",
          });
        }
      } else {
        await client.mutation(api.vaultMutations.upsertProvisionalRelative, {
          vaultOwnerId,
          anchorPersonId: personResult.personId,
          anchorPersonFsId: capture.person.familySearchId,
          displayName: related.name,
          relationshipHint: related.role,
          sourceKey: source.sourceKey,
          sourceTitle: source.title,
          possiblePlaces: sourcePlaces.map((place) =>
            "fullName" in place ? place.fullName || place.name : place.name
          ),
          notes: `Extracted from ${source.title}`,
        });
      }
    }
  }

  for (const memory of capture.memories) {
    const memoryResult = await importMemory(client, {
      vaultOwnerId,
      memory,
      personId: personResult.personId,
      personFsId: capture.person.familySearchId,
    });
    counts.memories += memoryResult.created ? 1 : 0;

    for (const placeMention of memory.placeMentions) {
      const normalizedPlace = await ensurePlace(
        client,
        vaultOwnerId,
        placeCache,
        placeMention.name,
        placeMention.fullName
      );
      counts.places += normalizedPlace.created ? 1 : 0;
    }
  }

  if (warnings.length > 0) {
    await client.mutation(api.vaultMutations.ensureResearchTask, {
      vaultOwnerId,
      personId: personResult.personId,
      type: "verification",
      title: "Review import warnings",
      description: warnings.join(" "),
      priority: "high",
    });
  }

  if (factConflicts.size > 0) {
    await client.mutation(api.vaultMutations.ensureResearchTask, {
      vaultOwnerId,
      personId: personResult.personId,
      type: "conflict_resolution",
      title: "Review source-backed fact conflicts",
      description: Array.from(factConflicts.values())
        .map((conflict) =>
          `${conflict.factType}: source says "${conflict.importedValue}" while the current person fact is "${conflict.canonicalValue || "unknown"}".`
        )
        .join(" "),
      priority: "high",
    });
  }

  if (capture.sources.length > 0) {
    await client.mutation(api.vaultMutations.ensureResearchTask, {
      vaultOwnerId,
      personId: personResult.personId,
      type: "story_writing",
      title: "Draft a contextualized person sheet",
      description: "Use the imported sources, memories, and places to draft a narrative summary.",
      priority: "medium",
    });
  }

  await client.mutation(api.researchLog.upsert, {
    vaultOwnerId,
    entityType: "person",
    entityId: personResult.personId,
    activityType: capture.pageType === "memories" ? "tier2_memories" : "tier2_sources",
    status: "done",
    summary: `Imported FamilySearch ${capture.pageType} capture`,
    details: `Imported ${capture.sources.length} sources and ${capture.memories.length} memories.`,
    outputRefs: Object.values(artifactPaths).filter(Boolean),
  });

  const importRunId = await client.mutation(api.importRuns.record, {
    vaultOwnerId,
    personId: personResult.personId,
    personFsId: capture.person.familySearchId,
    personName: capture.person.name,
    captureId: capture.captureId,
    captureVersion: capture.schemaVersion,
    pageTypes: [capture.pageType],
    sourceUrls: [capture.pageUrl],
    capturedAt: Date.parse(capture.capturedAt),
    compatibilityMode,
    mergeStatus:
      warnings.length > 0
        ? "partial"
        : personResult.created
          ? "created"
          : capture.memories.length > 0 && capture.sources.length === 0
            ? "updated"
            : "merged",
    counts,
    warnings,
    artifactPaths,
    metadata: {
      extractorVersion: capture.extractorVersion,
      mode: capture.diagnostics.mode,
      pageTitle: capture.pageTitle,
    },
  });

  await client.mutation(api.vaultMutations.bulkRefreshResearchChecks, {
    vaultOwnerId,
    personId: personResult.personId,
    source: "import",
  });

  return {
    personId,
    personFsId: capture.person.familySearchId,
    personName: capture.person.name,
    counts,
    warnings,
    importRunId: String(importRunId),
    mergeStatus:
      warnings.length > 0
        ? "partial"
        : personResult.created
          ? "created"
          : capture.memories.length > 0 && capture.sources.length === 0
            ? "updated"
            : "merged",
  };
}

function splitName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return {
      given: fullName.trim() || "Unknown",
      surname: fullName.trim() || "Unknown",
    };
  }

  const surname = parts.pop() || "Unknown";
  return {
    given: parts.join(" "),
    surname,
  };
}

function buildLifeFact(date?: string) {
  if (!date) return undefined;
  const parsed = parseDate(date);
  return {
    date: parsed,
  };
}

function parseDate(value?: string) {
  if (!value) return undefined;
  const yearMatch = value.match(/(\d{4})/);
  return {
    original: value,
    year: yearMatch ? Number(yearMatch[1]) : undefined,
  };
}

function inferSex(sources: CaptureSource[]) {
  const labels = sources.flatMap((source) => source.indexed.fields);
  const sexField = labels.find((field) => /sex/i.test(field.label));
  return inferSexFromValue(sexField?.value);
}

function inferSexFromRole(role?: string) {
  return inferSexFromValue(role);
}

function inferSexFromValue(value?: string) {
  const normalized = value?.toLowerCase() || "";
  if (normalized.includes("female") || normalized.includes("mother") || normalized.includes("wife")) {
    return "female" as const;
  }
  if (normalized.includes("male") || normalized.includes("father") || normalized.includes("husband")) {
    return "male" as const;
  }
  return "unknown" as const;
}

function classifySourceType(title: string, sourceType: CaptureSource["sourceType"]) {
  const normalized = title.toLowerCase();
  if (normalized.includes("census")) return "census" as const;
  if (normalized.includes("church") || normalized.includes("parish") || normalized.includes("bapt")) {
    return "church_record" as const;
  }
  if (normalized.includes("death") || normalized.includes("birth") || normalized.includes("marriage")) {
    return "vital_record" as const;
  }
  if (normalized.includes("immigration") || normalized.includes("naturalization")) {
    return "immigration" as const;
  }
  if (normalized.includes("obituary")) return "obituary" as const;
  if (normalized.includes("newspaper")) return "newspaper" as const;
  if (normalized.includes("photo")) return "photograph" as const;
  if (normalized.includes("letter")) return "letter" as const;
  if (normalized.includes("book")) return "book" as const;
  if (sourceType === "memory" || normalized.includes("find a grave") || normalized.includes("familysearch.org")) {
    return "website" as const;
  }
  return "other" as const;
}

function inferCitationConfidence(source: CaptureSource) {
  if (source.expanded && source.rawText.length > 150) return "high" as const;
  if (source.indexed.fields.length > 0) return "medium" as const;
  return "low" as const;
}

function extractRelatedPeople(source: CaptureSource) {
  return source.indexed.fields
    .filter((field) => /name|spouse|father|mother|child|son|daughter/i.test(field.label))
    .map((field) => ({
      name: field.value.trim(),
      role: field.label,
    }))
    .filter((person) => person.name.length > 0);
}

function normalizePersonLabel(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function isPrimaryPersonReference(name: string, role: string | undefined, subjectName: string) {
  const normalizedName = normalizePersonLabel(name);
  const normalizedSubject = normalizePersonLabel(subjectName);

  if (normalizedName !== normalizedSubject) {
    return false;
  }

  const normalizedRole = normalizePersonLabel(role || "");
  return normalizedRole === "" || normalizedRole === "name";
}

function extractPlaceMentions(source: CaptureSource) {
  return source.indexed.fields
    .filter((field) => /place|location|residence|parish|county|city|town/i.test(field.label))
    .map((field) => ({
      name: field.value.trim(),
      role: field.label,
    }))
    .filter((place) => place.name.length > 0);
}

async function ensurePlace(
  client: ConvexHttpClient,
  vaultOwnerId: string,
  cache: Map<string, NormalizedPlace>,
  rawName: string,
  fullName?: string
) {
  const normalizedFullName = fullName || rawName;
  const cacheKey = normalizedFullName.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached) {
    return {
      place: cached,
      created: false,
    };
  }

  const parts = normalizedFullName.split(",").map((part) => part.trim()).filter(Boolean);
  const place = await client.mutation(api.places.upsert, {
    vaultOwnerId,
    name: parts[0] || normalizedFullName,
    fullName: normalizedFullName,
    type: inferPlaceType(parts),
  });

  const normalized = {
    placeId: String(place.placeId),
    name: parts[0] || normalizedFullName,
    fullName: normalizedFullName,
  };
  cache.set(cacheKey, normalized);
  return {
    place: normalized,
    created: !place.updated,
  };
}

function inferPlaceType(parts: string[]) {
  if (parts.length >= 4) return "address" as const;
  if (parts.length === 3) return "city" as const;
  if (parts.length === 2) return "state" as const;
  return "other" as const;
}

async function buildEventFromSource(
  client: ConvexHttpClient,
  vaultOwnerId: string,
  cache: Map<string, NormalizedPlace>,
  source: CaptureSource
) {
  const eventType = inferEventType(source);
  if (!eventType) return null;

  const eventDateField =
    (eventType.type === "burial"
      ? source.indexed.fields.find((field) => /burial date|interment date/i.test(field.label))
      : eventType.type === "death"
        ? source.indexed.fields.find((field) => /death date/i.test(field.label))
        : eventType.type === "birth"
          ? source.indexed.fields.find((field) => /birth date/i.test(field.label))
          : undefined) ??
    source.indexed.fields.find((field) => /event date|^date$/i.test(field.label)) ??
    source.indexed.fields.find((field) =>
      /date/i.test(field.label) &&
      !(eventType.type === "death" && /burial|interment|birth|marriage/i.test(field.label)) &&
      !(eventType.type === "burial" && /death|birth|marriage/i.test(field.label)) &&
      !(eventType.type === "birth" && /death|burial|interment|marriage/i.test(field.label)),
    );
  const eventPlaceField =
    (eventType.type === "burial"
      ? source.indexed.fields.find((field) => /burial place|cemetery/i.test(field.label))
      : eventType.type === "death"
        ? source.indexed.fields.find((field) => /death place/i.test(field.label))
        : eventType.type === "birth"
          ? source.indexed.fields.find((field) => /birth place/i.test(field.label))
          : undefined) ??
    source.indexed.fields.find((field) => /event place|^place$/i.test(field.label)) ??
    source.indexed.fields.find((field) =>
      /place|location/i.test(field.label) &&
      !(eventType.type === "death" && /burial|interment|cemetery|birth|marriage/i.test(field.label)) &&
      !(eventType.type === "burial" && /death|birth|marriage/i.test(field.label)) &&
      !(eventType.type === "birth" && /death|burial|interment|cemetery|marriage/i.test(field.label)),
    );

  const normalizedPlace = eventPlaceField?.value
    ? await ensurePlace(client, vaultOwnerId, cache, eventPlaceField.value.trim())
    : null;

  const hasDeathDateField = source.indexed.fields.some((field) => /death date/i.test(field.label));
  const rawDate =
    eventDateField?.value ||
    (eventType.type === "burial" && hasDeathDateField ? undefined : source.date);

  return {
    importKey: `fs-event:${source.sourceKey}`,
    type: eventType.type,
    customType:
      "customType" in eventType && typeof eventType.customType === "string"
        ? eventType.customType
        : undefined,
    date: parseDate(rawDate),
    place: normalizedPlace
      ? {
          original: normalizedPlace.place.fullName,
          placeId: normalizedPlace.place.placeId as never,
        }
      : undefined,
    description: source.title,
    notes: source.rawText || undefined,
  };
}

export function inferEventType(source: CaptureSource) {
  const title = source.title.toLowerCase();
  const eventTypeField = source.indexed.fields.find((field) => /event type/i.test(field.label));
  const explicitType = (eventTypeField?.value || "").toLowerCase();
  const normalized = `${title} ${explicitType}`.toLowerCase();
  const hasBurialField = source.indexed.fields.some((field) => /burial|interment|cemetery/i.test(field.label));
  const hasDeathField = source.indexed.fields.some((field) => /death/i.test(field.label));
  const hasGenericDateField = source.indexed.fields.some((field) => /^event date$|^date$/i.test(field.label));
  if (/burial|interment|cemetery/.test(explicitType)) return { type: "burial" as const };
  if (explicitType.includes("death")) return { type: "death" as const };
  if (normalized.includes("marriage")) return { type: "marriage" as const };
  if (normalized.includes("census")) return { type: "census" as const };
  if (/burial|interment|cemetery/.test(title) && !title.includes("death")) {
    if (hasDeathField && !hasBurialField && !hasGenericDateField) return { type: "death" as const };
    return { type: "burial" as const };
  }
  if (normalized.includes("death")) return { type: "death" as const };
  if (normalized.includes("birth")) return { type: "birth" as const };
  if (normalized.includes("immigration") || normalized.includes("arrival")) return { type: "immigration" as const };
  if (normalized.includes("residence")) return { type: "residence" as const };
  if (normalized.includes("bapt")) return { type: "baptism" as const };
  if (hasBurialField && !hasDeathField) return { type: "burial" as const };
  return null;
}

export type ImportedRelationshipClassification =
  | {
      kind: "spouse";
      type: "Couple";
      direction: "anchor_first";
      reviewStatus: "proposed";
    }
  | {
      kind: "parent" | "child";
      type: "ParentChild";
      direction: "related_is_parent" | "anchor_is_parent";
      childRelationType: "Biological" | "Adopted" | "Step" | "Foster" | "Guardianship" | "Unknown";
      reviewStatus: "proposed";
    }
  | {
      kind: "godparent";
      type: "Godparent";
      direction: "related_is_parent";
      reviewStatus: "proposed";
    }
  | {
      kind: "guardian";
      type: "Guardian";
      direction: "related_is_parent";
      reviewStatus: "proposed";
    };

export function buildImportedRelationshipKey(args: {
  anchorPersonKey: string;
  sourceKey: string;
  kind: ImportedRelationshipClassification["kind"];
  relatedPersonKey: string;
}): string {
  const anchor = args.anchorPersonKey.trim().toLowerCase();
  const source = args.sourceKey.trim().toLowerCase();
  const related = args.relatedPersonKey.trim().toLowerCase();
  return `fs-rel:${anchor}:${source}:${args.kind}:${related}`;
}

function inferExplicitChildRelationType(
  normalizedRole: string,
): "Biological" | "Adopted" | "Step" | "Foster" | "Guardianship" | "Unknown" {
  // Issue #104: never treat raw source role text ("Father", "Mother", "Son",
  // "Daughter") as an accepted Biological claim. Only assign a specific
  // ParentChild subtype when the captured role explicitly states it.
  if (/\bstep[-\s]?(?:father|mother|parent|son|daughter|child)\b/.test(normalizedRole)) {
    return "Step";
  }
  if (/\badopt(?:ed|ive)?\b/.test(normalizedRole)) {
    return "Adopted";
  }
  if (/\bfoster\b/.test(normalizedRole)) {
    return "Foster";
  }
  if (/\bguardianship\b/.test(normalizedRole)) {
    return "Guardianship";
  }
  if (
    /\bbiological\b|\bbirth\s+(?:father|mother|parent)\b|\bnatural\s+(?:father|mother|parent|son|daughter|child)\b/.test(
      normalizedRole,
    )
  ) {
    return "Biological";
  }
  return "Unknown";
}

export function classifyImportedRelationshipRole(
  role?: string,
): ImportedRelationshipClassification | null {
  const normalized = role?.trim().toLowerCase() ?? "";
  if (!normalized) return null;

  // Compound/indirect roles must not be flattened into direct ParentChild or Couple links.
  if (
    /\bgrand(?:father|mother|parent|son|daughter|child)\b/.test(normalized) ||
    /\bgreat[-\s]/.test(normalized) ||
    /\bin[-\s]law\b/.test(normalized) ||
    /\b(?:father|mother|parent|son|daughter|child|brother|sister|uncle|aunt)['’]s\s+(?:wife|husband|spouse|brother|sister|father|mother|son|daughter)\b/.test(
      normalized,
    )
  ) {
    return null;
  }

  if (/\bgod(?:father|mother|parent)\b/.test(normalized)) {
    return {
      kind: "godparent",
      type: "Godparent",
      direction: "related_is_parent",
      reviewStatus: "proposed",
    };
  }

  if (
    /\bguardian\b/.test(normalized) &&
    !/\b(?:step[-\s]?)?(?:father|mother|parent|son|daughter|child)\b/.test(normalized)
  ) {
    return {
      kind: "guardian",
      type: "Guardian",
      direction: "related_is_parent",
      reviewStatus: "proposed",
    };
  }

  if (/\b(?:spouse|wife|husband)\b/.test(normalized)) {
    return {
      kind: "spouse",
      type: "Couple",
      direction: "anchor_first",
      reviewStatus: "proposed",
    };
  }

  if (/\b(?:step[-\s]?)?(?:father|mother|parent)\b/.test(normalized)) {
    return {
      kind: "parent",
      type: "ParentChild",
      direction: "related_is_parent",
      childRelationType: inferExplicitChildRelationType(normalized),
      reviewStatus: "proposed",
    };
  }

  if (/\b(?:step[-\s]?)?(?:child|son|daughter)\b/.test(normalized)) {
    return {
      kind: "child",
      type: "ParentChild",
      direction: "anchor_is_parent",
      childRelationType: inferExplicitChildRelationType(normalized),
      reviewStatus: "proposed",
    };
  }

  return null;
}

async function maybeCreateRelationship(
  client: ConvexHttpClient,
  vaultOwnerId: string,
  args: {
    personId: unknown;
    anchorPersonFsId?: string;
    relatedPersonId: unknown;
    relatedPersonFsId?: string;
    relatedName: string;
    role?: string;
    sourceKey: string;
  }
) {
  const classified = classifyImportedRelationshipRole(args.role);
  if (!classified) return null;

  // FH-R003: include both the anchor person and the related person in the
  // relationship importKey so two children from the same source record never
  // collide and overwrite each other's parent link.
  const anchorPersonKey = args.anchorPersonFsId?.trim() || String(args.personId);
  const relatedPersonKey = args.relatedPersonFsId?.trim() || args.relatedName.trim();
  const importKey = buildImportedRelationshipKey({
    anchorPersonKey,
    sourceKey: args.sourceKey,
    kind: classified.kind,
    relatedPersonKey,
  });

  const person1 =
    classified.direction === "related_is_parent"
      ? (args.relatedPersonId as never)
      : (args.personId as never);
  const person2 =
    classified.direction === "related_is_parent"
      ? (args.personId as never)
      : (args.relatedPersonId as never);

  const result = await client.mutation(api.vaultMutations.upsertRelationship, {
    vaultOwnerId,
    type: classified.type,
    childRelationType: classified.type === "ParentChild" ? classified.childRelationType : undefined,
    reviewStatus: classified.reviewStatus,
    person1,
    person2,
    importKey,
  });
  return { relationshipId: String(result.relationshipId), created: result.created };
}

async function importMemory(
  client: ConvexHttpClient,
  args: {
    vaultOwnerId: string;
    memory: CaptureMemory;
    personId: unknown;
    personFsId: string;
  }
) {
  return await client.mutation(api.vaultMutations.upsertMedia, {
    vaultOwnerId: args.vaultOwnerId,
    type: classifyMemoryType(args.memory.mediaType),
    title: args.memory.title,
    description: args.memory.description,
    url: args.memory.imageUrl || args.memory.thumbnailUrl,
    mimeType: args.memory.mediaType,
    date: args.memory.createdAt ? parseMemoryDate(args.memory.createdAt) : undefined,
    personIds: [args.personId as never],
    familySearchUrl: args.memory.familySearchUrl || args.memory.memoryUrl,
    importKey: `fs-memory:${args.personFsId}:${args.memory.id}`,
    privacyLevel: "private",
    reviewStatus: "unreviewed",
    rightsStatus: "unknown",
    aiUseAllowed: false,
    privacyReviewNote:
      "Imported from FamilySearch memories. Review contributor/privacy signals and rights before AI use or publication.",
  });
}

function classifyMemoryType(mediaType?: string) {
  const normalized = mediaType?.toLowerCase() || "";
  if (normalized.startsWith("image/")) return "photo" as const;
  if (normalized.startsWith("video/")) return "video" as const;
  if (normalized.startsWith("audio/")) return "audio" as const;
  if (normalized.includes("pdf")) return "document" as const;
  return "other" as const;
}

function parseMemoryDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

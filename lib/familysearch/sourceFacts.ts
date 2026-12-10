import type { CapturePackage, CaptureSource } from "@/lib/familysearch/capture";

export type SourceFactType =
  | "name"
  | "sex"
  | "birth"
  | "death"
  | "burial"
  | "marriage"
  | "census_residence"
  | "residence"
  | "occupation"
  | "other";

export type SourceBackedFact = {
  factKey: string;
  factType: SourceFactType;
  label: string;
  value: string;
  date?: string;
  place?: string;
  sourceKey: string;
  sourceTitle: string;
  confidence: "high" | "medium" | "low";
};

export type SourceFactConflict = {
  factKey: string;
  factType: SourceFactType;
  importedValue: string;
  canonicalValue?: string;
  reason: string;
};

type IndexedField = CaptureSource["indexed"]["fields"][number];

export function extractSourceBackedFacts(capture: CapturePackage): SourceBackedFact[] {
  return capture.sources.flatMap((source) => extractFactsFromSource(source));
}

export function extractFactsFromSource(source: CaptureSource): SourceBackedFact[] {
  const genericDateField = source.indexed.fields.find((field) => /^event date$|^date$/i.test(field.label));
  const genericPlaceField = source.indexed.fields.find((field) => /^event place$|^place$/i.test(field.label));
  const genericDate = genericDateField?.value.trim() || undefined;
  const genericPlace = genericPlaceField?.value.trim() || undefined;
  const genericDateType = genericDateField ? classifyFactField(genericDateField, source) : null;
  const genericPlaceType = genericPlaceField ? classifyFactField(genericPlaceField, source) : null;
  const typedDate: Partial<Record<SourceFactType, string>> = {
    birth: firstFieldValue(source, [/birth date/i]),
    death: firstFieldValue(source, [/death date/i]),
    burial: firstFieldValue(source, [/burial date|interment date/i]),
    marriage: firstFieldValue(source, [/marriage date/i]),
  };
  const typedPlace: Partial<Record<SourceFactType, string>> = {
    birth: firstFieldValue(source, [/birth place/i]),
    death: firstFieldValue(source, [/death place/i]),
    burial: firstFieldValue(source, [/burial place|cemetery/i]),
    marriage: firstFieldValue(source, [/marriage place/i]),
    residence: firstFieldValue(source, [/residence/i]),
  };
  const fallbackDate = genericDate ?? typedDate.birth ?? typedDate.death ?? typedDate.burial ?? typedDate.marriage;
  const fallbackPlace = genericPlace ?? typedPlace.birth ?? typedPlace.death ?? typedPlace.burial ?? typedPlace.marriage ?? typedPlace.residence;

  return source.indexed.fields
    .map((field, index) => {
      const value = field.value.trim();
      if (!value) return null;

      const factType = classifyFactField(field, source);
      if (!factType) return null;

      return {
        factKey: `${source.sourceKey}:${normalizeFieldLabel(field.label)}:${index}`,
        factType,
        label: field.label,
        value,
        date: pickFieldDate(field, factType, typedDate, typedPlace, genericDate, genericDateType, fallbackDate, source.date),
        place: pickFieldPlace(field, factType, typedDate, typedPlace, genericPlace, genericPlaceType, fallbackPlace),
        sourceKey: source.sourceKey,
        sourceTitle: source.title,
        confidence: inferFactConfidence(source, field),
      } satisfies SourceBackedFact;
    })
    .filter(Boolean) as SourceBackedFact[];
}

function isDateComparableFact(fact: SourceBackedFact, kind: "birth" | "death"): boolean {
  if (/place|location|cemetery|hospital|parish|county|city|state|country/i.test(fact.label)) {
    return false;
  }
  const normalizedLabel = fact.label.trim().toLowerCase();
  return normalizedLabel === kind || /date|year/i.test(fact.label) || /\b\d{4}\b/.test(fact.value);
}

export function findSourceFactConflicts(
  capture: CapturePackage,
  facts: SourceBackedFact[]
): SourceFactConflict[] {
  const canonicalName = normalizeComparable(capture.person.name);
  const canonicalBirth = normalizeComparable(capture.person.birthDate);
  const canonicalDeath = normalizeComparable(capture.person.deathDate);

  const conflicts: SourceFactConflict[] = [];

  for (const fact of facts) {
    if (fact.factType === "name" && canonicalName && !sameLooseName(fact.value, capture.person.name)) {
      conflicts.push({
        factKey: fact.factKey,
        factType: fact.factType,
        importedValue: fact.value,
        canonicalValue: capture.person.name,
        reason: "Indexed source name differs from the capture header name.",
      });
      continue;
    }

    if (
      fact.factType === "birth" &&
      canonicalBirth &&
      isDateComparableFact(fact, "birth") &&
      !sameYearOrText(fact.value, capture.person.birthDate)
    ) {
      conflicts.push({
        factKey: fact.factKey,
        factType: fact.factType,
        importedValue: fact.value,
        canonicalValue: capture.person.birthDate,
        reason: "Indexed source birth value differs from the capture header birth fact.",
      });
      continue;
    }

    if (
      fact.factType === "death" &&
      canonicalDeath &&
      isDateComparableFact(fact, "death") &&
      !sameYearOrText(fact.value, capture.person.deathDate)
    ) {
      conflicts.push({
        factKey: fact.factKey,
        factType: fact.factType,
        importedValue: fact.value,
        canonicalValue: capture.person.deathDate,
        reason: "Indexed source death value differs from the capture header death fact.",
      });
    }
  }

  return conflicts;
}

function classifyFactField(field: IndexedField, source: CaptureSource): SourceFactType | null {
  const label = field.label.toLowerCase();
  const title = source.title.toLowerCase();
  const eventType = firstFieldValue(source, [/event type/i])?.toLowerCase() ?? "";
  const combined = `${label} ${title} ${eventType}`;

  if (/^(name|principal|deceased|bride|groom)$/i.test(field.label)) return "name";
  if (/sex|gender/i.test(label)) return "sex";
  if (/burial|interment|cemetery/i.test(label)) return "burial";
  if (/death/i.test(label)) return "death";
  if (/birth/i.test(label)) return "birth";
  if (/marriage/i.test(label)) return "marriage";
  if (/burial|interment|cemetery/i.test(eventType) && /date|place/i.test(label)) return "burial";
  if (/death/i.test(eventType) && /date|place/i.test(label)) return "death";
  if (/birth/i.test(eventType) && /date|place/i.test(label)) return "birth";
  if (/marriage/i.test(eventType) && /date|place|spouse|bride|groom/i.test(label)) return "marriage";
  if (/burial|interment|cemetery/i.test(title) && !/death/i.test(title) && /date|place/i.test(label)) return "burial";
  if (/birth/i.test(title) && /date|place/i.test(label)) return "birth";
  if (/death/i.test(title) && /date|place/i.test(label)) return "death";
  if (/marriage/i.test(title) && /date|place|spouse|bride|groom/i.test(label)) {
    return "marriage";
  }
  if (/census/i.test(combined) && /place|residence|location|date|age|occupation/i.test(label)) {
    return "census_residence";
  }
  if (/residence|event place|location|place/i.test(label)) return "residence";
  if (/occupation/i.test(label)) return "occupation";
  return null;
}

function firstFieldValue(source: CaptureSource, patterns: RegExp[]) {
  return source.indexed.fields.find((field) => patterns.some((pattern) => pattern.test(field.label)))?.value.trim();
}

function isDistinctVitalType(genericType: SourceFactType | null, factType: SourceFactType) {
  return (
    genericType !== null &&
    genericType !== factType &&
    (genericType === "birth" || genericType === "death" || genericType === "burial" || genericType === "marriage")
  );
}

function pickFieldDate(
  field: IndexedField,
  factType: SourceFactType,
  typedDate: Partial<Record<SourceFactType, string>>,
  typedPlace: Partial<Record<SourceFactType, string>>,
  genericDate: string | undefined,
  genericDateType: SourceFactType | null,
  fallbackDate?: string,
  sourceDate?: string,
) {
  if (/date/i.test(field.label)) return field.value.trim();
  if (factType === "birth" || factType === "death" || factType === "burial" || factType === "marriage") {
    if (genericDate && genericDateType === factType) return genericDate;
    if (typedDate[factType]) return typedDate[factType];
    if (factType === "burial" && (typedDate.death || typedPlace.death || genericDateType === "death")) return undefined;
    if (factType === "death" && (typedDate.burial || typedPlace.burial || genericDateType === "burial")) return undefined;
    if (genericDate && !isDistinctVitalType(genericDateType, factType)) return genericDate;
    return sourceDate;
  }
  return fallbackDate || sourceDate;
}

function pickFieldPlace(
  field: IndexedField,
  factType: SourceFactType,
  typedDate: Partial<Record<SourceFactType, string>>,
  typedPlace: Partial<Record<SourceFactType, string>>,
  genericPlace: string | undefined,
  genericPlaceType: SourceFactType | null,
  fallbackPlace?: string,
) {
  if (/place|location|residence|cemetery/i.test(field.label)) return field.value.trim();
  if (factType === "birth" || factType === "death" || factType === "burial" || factType === "marriage") {
    if (genericPlace && genericPlaceType === factType) return genericPlace;
    if (typedPlace[factType]) return typedPlace[factType];
    if (factType === "burial" && (typedDate.death || typedPlace.death || genericPlaceType === "death")) return undefined;
    if (factType === "death" && (typedDate.burial || typedPlace.burial || genericPlaceType === "burial")) return undefined;
    if (genericPlace && !isDistinctVitalType(genericPlaceType, factType)) return genericPlace;
    return undefined;
  }
  return fallbackPlace;
}

function inferFactConfidence(source: CaptureSource, field: IndexedField) {
  if (source.expanded && source.rawText.length > 150 && field.labelRaw) return "high" as const;
  if (source.expanded || source.indexed.fields.length >= 3) return "medium" as const;
  return "low" as const;
}

function normalizeFieldLabel(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "field";
}

function normalizeComparable(value?: string) {
  return value?.trim().toLowerCase().replace(/\s+/g, " ") || "";
}

function sameLooseName(candidate: string, canonical: string) {
  const candidateParts = new Set(normalizeComparable(candidate).split(" ").filter(Boolean));
  const canonicalParts = normalizeComparable(canonical).split(" ").filter(Boolean);
  return canonicalParts.every((part) => candidateParts.has(part));
}

function sameYearOrText(candidate: string, canonical?: string) {
  const candidateYear = extractYear(candidate);
  const canonicalYear = extractYear(canonical);
  if (candidateYear && canonicalYear) return candidateYear === canonicalYear;
  return normalizeComparable(candidate) === normalizeComparable(canonical);
}

function extractYear(value?: string) {
  return value?.match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[1] ?? null;
}

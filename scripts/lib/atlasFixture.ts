/** One invented family for the Visual Atlas tests. No real people or places. */
import { assembleAtlasSnapshot, yearFromText, type AtlasPersonBase } from "../../lib/atlas/snapshot";
import type { AtlasClaim, AtlasEvent, AtlasSnapshot } from "../../lib/atlas/types";

export function person(id: string, given: string, surname: string, extra: Partial<AtlasPersonBase> = {}): AtlasPersonBase {
  return {
    id, fsId: null, given, surname, alternateNames: [], spellingVariants: [], sex: "unknown", living: false, livingStatusUnknown: false,
    birthYear: null, birthDate: null, birthPlaceName: null, birthPlaceId: null,
    deathYear: null, deathDate: null, deathPlaceName: null, deathPlaceId: null,
    researchStatus: "basic", proofLevel: null, evidenceStatus: null, ...extra,
  };
}

const event = (id: string, type: string, year: number | null, placeId: string | null, extra: Partial<AtlasEvent> = {}): AtlasEvent => ({
  id, type, label: type.charAt(0).toUpperCase() + type.slice(1), year, date: year ? String(year) : null, endYear: null,
  placeId, placeName: null, description: null, ...extra,
});

const claim = (id: string, personId: string, sourceId: string, citationId: string, value: string, status: AtlasClaim["status"], factType = "birth"): AtlasClaim => ({
  id, personId, sourceId, citationId, factType, label: "Birth", value, date: value, year: yearFromText(value), place: null, confidence: "medium", status,
});

export function fixture(): AtlasSnapshot {
  return assembleAtlasSnapshot(
    {
      persons: [
        person("ada", "Ada", "Reed", { sex: "female", birthYear: 1900, birthPlaceId: "boston", fsId: "ABCD-123" }),
        person("tom", "Tom", "Reed", { sex: "male", birthYear: 1870, deathYear: 1940, birthPlaceId: "leeds", deathPlaceId: "boston", spellingVariants: ["Reid", "Read"] }),
        person("mary", "Mary", "Lane", { sex: "female", birthYear: 1875, deathYear: 1950, spellingVariants: ["Layne"] }),
        person("john", "John", "Reed", { sex: "male", birthYear: 1840, deathYear: 1910, researchStatus: "complete" }),
        person("jane", "Jane", "Doe", { sex: "female", birthYear: 1845 }),
        person("ben", "Ben", "Hall", { sex: "male", birthYear: 1898, deathYear: 1970 }),
        person("dora", "Dora", "Hall", { sex: "female", birthYear: 1923 }),
        person("carl", "Carl", "Hall", { sex: "male", birthYear: 1925 }),
        person("eve", "Eve", "Reed", { sex: "female", birthYear: 1930, birthPlaceName: "Unmapped Parish, Somewhere" }),
        person("fred", "Fred", "Reed", { sex: "male", birthYear: 1903 }),
        person("gus", "Gus", "Penn", { birthYear: 1902, birthPlaceId: "boston" }),
        person("hank", "Hank", "Ward", { birthYear: 1890 }),
        person("john2", "John", "Reed", { sex: "male", birthYear: 1841 }),
        person("mary2", "Mary", "Lane", { sex: "female" }),
        person("zed", "Zed", "Hall", { living: true, birthYear: 1960 }),
      ],
      relationships: [
        ["tom", "ada"], ["mary", "ada"], ["tom", "fred"], ["mary", "fred"], ["john", "tom"], ["jane", "tom"],
        ["ada", "dora"], ["ben", "dora"], ["ada", "carl"], ["ben", "carl"], ["ada", "eve"], ["carl", "zed"],
      ].map(([parent, child], i) => ({ id: `pc${i}`, type: "ParentChild" as const, person1: parent, person2: child, childRelationType: null, reviewStatus: null, facts: [] }))
        .concat([
          { id: "m1", type: "Couple" as const, person1: "ada", person2: "ben", childRelationType: null, reviewStatus: null, facts: [{ type: "Marriage", year: 1922, date: "1922", placeId: "boston", placeName: null }] },
          { id: "m0", type: "Couple" as const, person1: "tom", person2: "mary", childRelationType: null, reviewStatus: null, facts: [] },
          { id: "orphan", type: "Couple" as const, person1: "ada", person2: "missing-person", childRelationType: null, reviewStatus: null, facts: [] },
        ]),
      events: [
        event("e-marriage", "marriage", 1922, "boston"),
        event("e-immig", "immigration", 1895, "boston"),
        event("e-res", "residence", 1880, "leeds"),
        event("e-census", "census", 1910, "boston"),
        event("e-parish", "baptism", 1931, "parish"),
      ],
      personEvents: [
        { personId: "ada", eventId: "e-marriage", role: "primary" },
        { personId: "ben", eventId: "e-marriage", role: "primary" },
        { personId: "hank", eventId: "e-marriage", role: "witness" },
        { personId: "tom", eventId: "e-immig", role: "primary" },
        { personId: "tom", eventId: "e-res", role: "primary" },
        { personId: "ada", eventId: "e-census", role: "primary" },
        { personId: "eve", eventId: "e-parish", role: "primary" },
        { personId: "ghost", eventId: "e-census", role: "primary" },
      ],
      places: [
        { id: "mass", name: "Massachusetts", fullName: "Massachusetts, United States", type: "state", latitude: null, longitude: null, parentId: null },
        { id: "boston", name: "Boston", fullName: "Boston, Massachusetts, United States", type: "city", latitude: 42.36, longitude: -71.06, parentId: "mass" },
        { id: "leeds", name: "Leeds", fullName: "Leeds, Yorkshire, England", type: "city", latitude: 53.8, longitude: -1.55, parentId: null },
        { id: "parish", name: "Unmapped Parish", fullName: "Unmapped Parish, Somewhere", type: "parish", latitude: null, longitude: null, parentId: null },
      ],
      sources: [
        { id: "s1", title: "Invented census 1910", type: "census", repository: null, recordDate: "1910", recordYear: 1910, startYear: null, endYear: null, recordPlaceId: null },
        { id: "s2", title: "Invented parish register", type: "church_record", repository: null, recordDate: null, recordYear: null, startYear: 1860, endYear: 1880, recordPlaceId: null },
      ],
      citations: [
        { id: "c1", sourceId: "s1", page: "Sheet 4", confidence: "high", isEvidence: true, conflictsWith: [] },
        { id: "c2", sourceId: "s2", page: null, confidence: "medium", isEvidence: true, conflictsWith: [] },
        { id: "c-orphan", sourceId: "missing-source", page: null, confidence: "low", isEvidence: false, conflictsWith: [] },
      ],
      citationLinks: [
        { citationId: "c1", targetType: "event", targetId: "e-census" },
        { citationId: "c2", targetType: "person", targetId: "tom" },
        { citationId: "c-orphan", targetType: "person", targetId: "ada" },
      ],
      sourceFacts: [
        claim("f1", "tom", "s2", "c2", "1870", "accepted"),
        claim("f2", "tom", "s1", "c1", "1872", "conflict"),
        claim("f3", "john", "s2", "c2", "1840", "accepted"),
      ],
      connections: [
        { id: "k1", fromKind: "person", fromId: "mary", toKind: "person", toId: "mary2", relation: "possibly_same_as", state: "proposed" },
        { id: "k2", fromKind: "person", fromId: "ada", toKind: "person", toId: "gus", relation: "related", state: "accepted" },
      ],
      historicalContext: [
        { id: "h1", title: "Boston industrial era", topic: "economy", startYear: 1890, endYear: 1930, placeId: "boston", reviewStatus: "reviewed" },
        { id: "h2", title: "Global war", topic: "war", startYear: 1914, endYear: 1918, placeId: null, reviewStatus: null },
      ],
    },
    { events: false },
    1,
  );
}

export function emptySlices() {
  return { persons: [], relationships: [], events: [], personEvents: [], places: [], sources: [], citations: [], citationLinks: [], sourceFacts: [], connections: [], historicalContext: [] };
}


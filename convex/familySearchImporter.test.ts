/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import type { ConvexHttpClient } from "convex/browser";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { CapturePackage } from "../lib/familysearch/capture";
import {
  buildImportedRelationshipKey,
  classifyImportedRelationshipRole,
  importCapturePackageToConvex,
} from "../lib/familysearch/importer";

const modules = import.meta.glob("./**/*.ts");
const OWNER = "user_importerSafety";

function makeTestClient(t: ReturnType<typeof convexTest>): ConvexHttpClient {
  const authed = t.withIdentity({ subject: OWNER });
  return {
    mutation: (fn: never, args: never) => authed.mutation(fn, args),
  } as unknown as ConvexHttpClient;
}

function makeSyntheticCapture(overrides: {
  captureId: string;
  person: CapturePackage["person"];
  sources: CapturePackage["sources"];
}): CapturePackage {
  return {
    schemaVersion: "2.0",
    captureId: overrides.captureId,
    capturedAt: "2026-12-04T12:00:00.000Z",
    extractorVersion: "2.0.0-test",
    extractionDurationMs: 120,
    pageType: "sources",
    pageUrl: `https://www.familysearch.org/tree/person/sources/${overrides.person.familySearchId}`,
    pageTitle: `${overrides.person.name} — FamilySearch`,
    uiLocale: "en",
    person: overrides.person,
    sources: overrides.sources,
    memories: [],
    placeMentions: [],
    diagnostics: {
      mode: "standard",
      totalSources: overrides.sources.length,
      totalMemories: 0,
      expandedSections: overrides.sources.length,
      failedExpansions: 0,
      warnings: [],
      errors: [],
    },
  };
}

function makeCensusSource(args: {
  sourceKey: string;
  title?: string;
  relatedPeople: Array<{ familySearchId?: string; name: string; role?: string }>;
}): CapturePackage["sources"][number] {
  return {
    id: `src-${args.sourceKey}`,
    sourceKey: args.sourceKey,
    orderIndex: 0,
    title: args.title ?? "1880 Synthetic Valley Census",
    sourceType: "record",
    date: "1880",
    webPageUrl: `https://www.familysearch.org/ark:/61903/1:1:${args.sourceKey}`,
    citation: `1880 Synthetic Valley Census (${args.sourceKey})`,
    notes: "",
    reasonAttached: "",
    tags: ["census"],
    rawText: "Household enumerated in Synthetic Valley, 1880.",
    indexed: {
      fields: [{ label: "Event Date", value: "1880" }],
      text: "Event Date: 1880",
    },
    expanded: true,
    relatedPeople: args.relatedPeople,
    placeMentions: [],
    outboundUrls: [],
  };
}

describe("FH-R001: upsertPerson never merges two people with distinct non-empty fsIds", () => {
  test.each([false, true] as const)(
    "distinct non-empty fsIds with identical name and birth year create separate people (namesReady=%s)",
    async (namesReady) => {
      const t = convexTest(schema, modules);
      const owner = t.withIdentity({ subject: OWNER });

      if (namesReady) {
        while (!(await t.mutation(internal.searchBackfill.step, { table: "persons" }))) {
          /* complete persons search/name backfill */
        }
      }

      const first = await owner.mutation(api.vaultMutations.upsertPerson, {
        vaultOwnerId: OWNER,
        fsId: "SYN1-AAA",
        name: { given: "John", surname: "Alder" },
        sex: "male",
        living: false,
        birth: { date: { original: "1850", year: 1850 } },
      });
      const second = await owner.mutation(api.vaultMutations.upsertPerson, {
        vaultOwnerId: OWNER,
        fsId: "SYN2-BBB",
        name: { given: "John", surname: "Alder" },
        sex: "male",
        living: false,
        birth: { date: { original: "1850", year: 1850 } },
      });

      expect(first.created).toBe(true);
      expect(second.created).toBe(true);
      expect(second.personId).not.toBe(first.personId);

      const firstRow = await t.run((ctx) => ctx.db.get(first.personId));
      const secondRow = await t.run((ctx) => ctx.db.get(second.personId));
      expect(firstRow?.fsId).toBe("SYN1-AAA");
      expect(secondRow?.fsId).toBe("SYN2-BBB");

      // Re-importing the same fsId still updates in place.
      const updatedFirst = await owner.mutation(api.vaultMutations.upsertPerson, {
        vaultOwnerId: OWNER,
        fsId: "SYN1-AAA",
        name: { given: "John", surname: "Alder" },
        sex: "male",
        living: false,
        birth: { date: { original: "1850", year: 1850 } },
        notes: "Updated synthetic note",
      });
      expect(updatedFirst).toEqual({ personId: first.personId, created: false });
      expect((await t.run((ctx) => ctx.db.get(first.personId)))?.fsId).toBe("SYN1-AAA");

      // Importing without an fsId never overwrites an existing fsId.
      const noFsIdUpdate = await owner.mutation(api.vaultMutations.upsertPerson, {
        vaultOwnerId: OWNER,
        name: { given: "John", surname: "Alder" },
        sex: "male",
        living: false,
        birth: { date: { original: "1850", year: 1850 } },
      });
      expect(noFsIdUpdate.created).toBe(false);
      expect((await t.run((ctx) => ctx.db.get(noFsIdUpdate.personId)))?.fsId).toBe("SYN1-AAA");
    },
  );

  test("an existing person with a different fsId does not shadow an unlinked homonym when namesReady is complete", async () => {
    const t = convexTest(schema, modules);
    const owner = t.withIdentity({ subject: OWNER });

    while (!(await t.mutation(internal.searchBackfill.step, { table: "persons" }))) {
      /* complete backfill */
    }

    const existingWithFsId = await owner.mutation(api.vaultMutations.upsertPerson, {
      vaultOwnerId: OWNER,
      fsId: "SYN1-111",
      name: { given: "Mary", surname: "Birch" },
      sex: "female",
      living: false,
      birth: { date: { original: "1862", year: 1862 } },
    });
    const manualWithoutFsId = await t.run((ctx) =>
      ctx.db.insert("persons", {
        vaultOwnerId: OWNER,
        name: { given: "Mary", surname: "Birch" },
        nameGivenKey: "mary",
        searchText: "Mary Birch",
        sex: "female",
        living: false,
        birth: { date: { original: "1862", year: 1862 } },
        researchStatus: "basic",
        createdAt: 2,
        updatedAt: 2,
      }),
    );

    const incoming = await owner.mutation(api.vaultMutations.upsertPerson, {
      vaultOwnerId: OWNER,
      fsId: "SYN2-222",
      name: { given: "Mary", surname: "Birch" },
      sex: "female",
      living: false,
      birth: { date: { original: "1862", year: 1862 } },
    });

    expect(incoming.personId).toBe(manualWithoutFsId);
    expect(incoming.personId).not.toBe(existingWithFsId.personId);
    expect((await t.run((ctx) => ctx.db.get(existingWithFsId.personId)))?.fsId).toBe("SYN1-111");
    expect((await t.run((ctx) => ctx.db.get(manualWithoutFsId)))?.fsId).toBe("SYN2-222");
  });

  test("importing two capture packages with same name/birth year and distinct fsIds keeps both people", async () => {
    const t = convexTest(schema, modules);
    const client = makeTestClient(t);

    const captureA = makeSyntheticCapture({
      captureId: "cap-person-a",
      person: {
        familySearchId: "SYNA-001",
        name: "William Cedar",
        birthDate: "1845",
        deathDate: "1912",
      },
      sources: [makeCensusSource({ sourceKey: "census-a", relatedPeople: [] })],
    });
    const captureB = makeSyntheticCapture({
      captureId: "cap-person-b",
      person: {
        familySearchId: "SYNB-002",
        name: "William Cedar",
        birthDate: "1845",
        deathDate: "1915",
      },
      sources: [makeCensusSource({ sourceKey: "census-b", relatedPeople: [] })],
    });

    const resultA = await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture: captureA,
      compatibilityMode: false,
      artifactPaths: {},
    });
    const resultB = await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture: captureB,
      compatibilityMode: false,
      artifactPaths: {},
    });

    expect(resultA.personId).not.toBe(resultB.personId);
    const people = await t.run((ctx) => ctx.db.query("persons").collect());
    expect(people.map((person) => person.fsId).sort()).toEqual(["SYNA-001", "SYNB-002"]);
  });
});

describe("FH-R003: relationship importKeys include the anchor person so siblings never overwrite parent links", () => {
  test("buildImportedRelationshipKey scopes by anchor person, source, kind, and related person", () => {
    const keyA = buildImportedRelationshipKey({
      anchorPersonKey: "CHLD-001",
      sourceKey: "1880-census",
      kind: "parent",
      relatedPersonKey: "FATH-001",
    });
    const keyB = buildImportedRelationshipKey({
      anchorPersonKey: "CHLD-002",
      sourceKey: "1880-census",
      kind: "parent",
      relatedPersonKey: "FATH-001",
    });
    expect(keyA).not.toBe(keyB);
    expect(keyA).toContain("chld-001");
    expect(keyB).toContain("chld-002");
  });

  test("importing two children from the same census record preserves both parent-child links", async () => {
    const t = convexTest(schema, modules);
    const client = makeTestClient(t);

    const sharedSourceKey = "1880-synthetic-household-42";
    const father = { familySearchId: "FATH-100", name: "Thomas Alder", role: "Father" };

    const childACapture = makeSyntheticCapture({
      captureId: "cap-child-a",
      person: {
        familySearchId: "CHLD-101",
        name: "Clara Alder",
        birthDate: "1872",
        deathDate: "1945",
      },
      sources: [makeCensusSource({ sourceKey: sharedSourceKey, relatedPeople: [father] })],
    });
    const childBCapture = makeSyntheticCapture({
      captureId: "cap-child-b",
      person: {
        familySearchId: "CHLD-102",
        name: "Henry Alder",
        birthDate: "1875",
        deathDate: "1951",
      },
      sources: [makeCensusSource({ sourceKey: sharedSourceKey, relatedPeople: [father] })],
    });

    const resA = await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture: childACapture,
      compatibilityMode: false,
      artifactPaths: {},
    });
    const resB = await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture: childBCapture,
      compatibilityMode: false,
      artifactPaths: {},
    });

    // Re-importing Child A should be idempotent and not duplicate relationships.
    await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture: childACapture,
      compatibilityMode: false,
      artifactPaths: {},
    });

    const people = await t.run((ctx) => ctx.db.query("persons").collect());
    const fatherRow = people.find((person) => person.fsId === "FATH-100");
    expect(fatherRow).toBeDefined();

    const relationships = await t.run((ctx) => ctx.db.query("relationships").collect());
    expect(relationships).toHaveLength(2);
    expect(relationships.every((rel) => rel.type === "ParentChild")).toBe(true);
    expect(relationships.every((rel) => rel.person1 === fatherRow!._id)).toBe(true);
    expect(relationships.map((rel) => String(rel.person2)).sort()).toEqual(
      [resA.personId, resB.personId].sort(),
    );
    expect(new Set(relationships.map((rel) => rel.importKey)).size).toBe(2);
  });

  test("upsertRelationship never re-points an existing relationship even if an importKey collides", async () => {
    const t = convexTest(schema, modules);
    const owner = t.withIdentity({ subject: OWNER });

    const { fatherId, childAId, childBId } = await t.run(async (ctx) => {
      const base = {
        vaultOwnerId: OWNER,
        sex: "unknown" as const,
        living: false,
        researchStatus: "basic" as const,
        createdAt: 1,
        updatedAt: 1,
      };
      return {
        fatherId: await ctx.db.insert("persons", { ...base, name: { given: "Thomas", surname: "Alder" } }),
        childAId: await ctx.db.insert("persons", { ...base, name: { given: "Clara", surname: "Alder" } }),
        childBId: await ctx.db.insert("persons", { ...base, name: { given: "Henry", surname: "Alder" } }),
      };
    });

    const relA = await owner.mutation(api.vaultMutations.upsertRelationship, {
      vaultOwnerId: OWNER,
      type: "ParentChild",
      childRelationType: "Unknown",
      reviewStatus: "proposed",
      person1: fatherId,
      person2: childAId,
      importKey: "fs-rel:legacy-shared-key",
    });
    const relB = await owner.mutation(api.vaultMutations.upsertRelationship, {
      vaultOwnerId: OWNER,
      type: "ParentChild",
      childRelationType: "Unknown",
      reviewStatus: "proposed",
      person1: fatherId,
      person2: childBId,
      importKey: "fs-rel:legacy-shared-key",
    });

    expect(relA.created).toBe(true);
    expect(relB.created).toBe(true);
    expect(relB.relationshipId).not.toBe(relA.relationshipId);
    expect((await t.run((ctx) => ctx.db.get(relA.relationshipId)))?.person2).toBe(childAId);
    expect((await t.run((ctx) => ctx.db.get(relB.relationshipId)))?.person2).toBe(childBId);
  });
});

describe("Issue #104: raw role text is never stored as an accepted Biological relationship", () => {
  test("classifyImportedRelationshipRole handles raw roles, explicit subtypes, and compound indirect roles", () => {
    expect(classifyImportedRelationshipRole("Father")).toEqual({
      kind: "parent",
      type: "ParentChild",
      direction: "related_is_parent",
      childRelationType: "Unknown",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Mother's Name")).toEqual({
      kind: "parent",
      type: "ParentChild",
      direction: "related_is_parent",
      childRelationType: "Unknown",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Daughter")).toEqual({
      kind: "child",
      type: "ParentChild",
      direction: "anchor_is_parent",
      childRelationType: "Unknown",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Stepfather")).toMatchObject({
      type: "ParentChild",
      childRelationType: "Step",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Adopted Daughter")).toMatchObject({
      type: "ParentChild",
      childRelationType: "Adopted",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Foster Son")).toMatchObject({
      type: "ParentChild",
      childRelationType: "Foster",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Biological Father")).toMatchObject({
      type: "ParentChild",
      childRelationType: "Biological",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Wife")).toEqual({
      kind: "spouse",
      type: "Couple",
      direction: "anchor_first",
      reviewStatus: "proposed",
    });
    expect(classifyImportedRelationshipRole("Godfather")).toEqual({
      kind: "godparent",
      type: "Godparent",
      direction: "related_is_parent",
      reviewStatus: "proposed",
    });
    // Indirect/compound roles must never produce direct ParentChild or Couple links.
    for (const indirect of [
      "Grandfather",
      "Grandmother",
      "Grandson",
      "Father-in-law",
      "Mother in law",
      "Son-in-law",
      "Son's Wife",
      "Brother",
    ]) {
      expect(classifyImportedRelationshipRole(indirect), indirect).toBeNull();
    }
  });

  test("importer saves raw source roles as proposed Unknown relationships and preserves human-accepted links", async () => {
    const t = convexTest(schema, modules);
    const client = makeTestClient(t);
    const owner = t.withIdentity({ subject: OWNER });

    const capture = makeSyntheticCapture({
      captureId: "cap-roles",
      person: {
        familySearchId: "SUBJ-200",
        name: "Eleanor Birch",
        birthDate: "1860",
        deathDate: "1932",
      },
      sources: [
        makeCensusSource({
          sourceKey: "1870-census-birch",
          relatedPeople: [
            { familySearchId: "FATH-201", name: "Arthur Birch", role: "Father" },
            { familySearchId: "STEP-202", name: "Martha Birch", role: "Stepmother" },
            { familySearchId: "ADPT-203", name: "Nora Birch", role: "Adopted Daughter" },
            { familySearchId: "GFAT-204", name: "Edward Birch", role: "Grandfather" },
            { familySearchId: "INLW-205", name: "George Elm", role: "Father-in-law" },
          ],
        }),
      ],
    });

    await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture,
      compatibilityMode: false,
      artifactPaths: {},
    });

    const people = await t.run((ctx) => ctx.db.query("persons").collect());
    const byFsId = new Map(people.map((person) => [person.fsId, person]));
    const relationships = await t.run((ctx) => ctx.db.query("relationships").collect());

    // Grandfather and Father-in-law must NOT become ParentChild links.
    expect(relationships).toHaveLength(3);
    expect(relationships.every((rel) => rel.reviewStatus === "proposed")).toBe(true);

    const fatherRel = relationships.find((rel) => rel.person1 === byFsId.get("FATH-201")!._id);
    const stepmotherRel = relationships.find((rel) => rel.person1 === byFsId.get("STEP-202")!._id);
    const adoptedDaughterRel = relationships.find((rel) => rel.person2 === byFsId.get("ADPT-203")!._id);

    expect(fatherRel?.childRelationType).toBe("Unknown");
    expect(stepmotherRel?.childRelationType).toBe("Step");
    expect(adoptedDaughterRel?.childRelationType).toBe("Adopted");

    // Once a human accepts the relationship and confirms Biological, re-importing
    // raw role text must NOT downgrade reviewStatus or erase childRelationType.
    await owner.mutation(api.vaultMutations.upsertRelationship, {
      vaultOwnerId: OWNER,
      type: "ParentChild",
      childRelationType: "Biological",
      reviewStatus: "accepted",
      person1: fatherRel!.person1,
      person2: fatherRel!.person2,
      importKey: fatherRel!.importKey,
    });

    await importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture,
      compatibilityMode: false,
      artifactPaths: {},
    });

    const refreshedFatherRel = await t.run((ctx) => ctx.db.get(fatherRel!._id));
    expect(refreshedFatherRel?.childRelationType).toBe("Biological");
    expect(refreshedFatherRel?.reviewStatus).toBe("accepted");
  });

  const parent = { familySearchId: "FATH-301", name: "Arthur Cedar", role: "Father" };
  const child = { familySearchId: "CHLD-302", name: "Nora Cedar", birthDate: "1860", deathDate: "1932" };

  test.each([
    {
      name: "person-entered with manual provenance",
      importKey: "fs-rel:manually-entered",
      creationProvenance: {
        actorKind: "user",
        actorId: OWNER,
        method: "manual_first_start",
        evidenceStatus: "unsourced",
        operationId: "manual-relationship",
        recordedAt: 1,
      },
    },
    { name: "legacy with no provenance or import key" },
    { name: "legacy keyed by another writer", importKey: "mcp:legacy-parent" },
    { name: "linked by a FamilySearch relationship ID", familySearchId: "FS-REL-301", importKey: "fs-rel:older" },
    { name: "accepted", importKey: "fs-rel:accepted", reviewStatus: "accepted" },
    { name: "rejected", importKey: "fs-rel:rejected", reviewStatus: "rejected" },
  ] as const)("re-import preserves an existing $name relationship", async ({ name, ...authority }) => {
    const t = convexTest(schema, modules);
    const relationshipId = await t.run(async ctx => {
      const person = {
        vaultOwnerId: OWNER, living: false, sex: "unknown" as const,
        researchStatus: "basic" as const, createdAt: 1, updatedAt: 1,
      };
      const person1 = await ctx.db.insert("persons", {
        ...person, fsId: parent.familySearchId, name: { given: "Arthur", surname: "Cedar" },
      });
      const person2 = await ctx.db.insert("persons", {
        ...person, fsId: child.familySearchId, name: { given: "Nora", surname: "Cedar" },
      });
      return ctx.db.insert("relationships", {
        ...authority,
        vaultOwnerId: OWNER, person1, person2, type: "ParentChild",
        childRelationType: "Adopted", createdAt: 1, updatedAt: 1,
      });
    });
    const original = await t.run(ctx => ctx.db.get(relationshipId));
    const capture = makeSyntheticCapture({
      captureId: "cap-existing-relationship",
      person: child,
      sources: [makeCensusSource({ sourceKey: "existing-census", relatedPeople: [parent] })],
    });

    const client = makeTestClient(t);
    for (const replay of [capture, capture]) {
      await importCapturePackageToConvex({
        client, vaultOwnerId: OWNER, capture: replay, compatibilityMode: false, artifactPaths: {},
      });
    }

    expect(await t.run(ctx => ctx.db.query("relationships").collect()), name).toEqual([original]);
    const citationLinks = await t.run(ctx => ctx.db.query("citationLinks")
      .withIndex("by_target", q => q.eq("targetType", "relationship").eq("targetId", relationshipId))
      .collect());
    expect(citationLinks).toHaveLength(1);
  });

  test("re-import replaces a legacy inferred Biological subtype with a proposed Unknown", async () => {
    const t = convexTest(schema, modules);
    const client = makeTestClient(t);
    const capture = makeSyntheticCapture({
      captureId: "cap-legacy-inferred-parent",
      person: child,
      sources: [makeCensusSource({ sourceKey: "legacy-census", relatedPeople: [parent] })],
    });
    const importCapture = () => importCapturePackageToConvex({
      client, vaultOwnerId: OWNER, capture, compatibilityMode: false, artifactPaths: {},
    });

    await importCapture();
    const importKey = "fs-rel:legacy-census:parent:arthur cedar";
    const relationshipId = await t.run(async ctx => {
      const relationship = await ctx.db.query("relationships").unique();
      if (!relationship) throw new Error("Expected an imported parent relationship");
      await ctx.db.patch(relationship._id, {
        childRelationType: "Biological",
        creationProvenance: undefined,
        reviewStatus: undefined,
        importKey,
      });
      return relationship._id;
    });

    await importCapture();
    await importCapture();

    expect(await t.run(ctx => ctx.db.query("relationships").collect())).toEqual([
      expect.objectContaining({
        _id: relationshipId, childRelationType: "Unknown", reviewStatus: "proposed", importKey,
      }),
    ]);
  });

  test("a less specific census role leaves an earlier imported subtype and key intact", async () => {
    const t = convexTest(schema, modules);
    const client = makeTestClient(t);
    const importParent = (sourceKey: string, role: string) => importCapturePackageToConvex({
      client,
      vaultOwnerId: OWNER,
      capture: makeSyntheticCapture({
        captureId: sourceKey,
        person: child,
        sources: [makeCensusSource({ sourceKey, relatedPeople: [{ ...parent, role }] })],
      }),
      compatibilityMode: false,
      artifactPaths: {},
    });

    await importParent("specific-census", "Adoptive Father");
    const original = await t.run(ctx => ctx.db.query("relationships").unique());
    expect(original).toMatchObject({ childRelationType: "Adopted", reviewStatus: "proposed" });

    await importParent("raw-census", "Father");
    await importParent("specific-census", "Adoptive Father");
    expect(await t.run(ctx => ctx.db.query("relationships").collect())).toEqual([original]);
  });
});

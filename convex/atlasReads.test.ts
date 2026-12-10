import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { assembleAtlasSnapshot } from "../lib/atlas/snapshot";
import { ATLAS_FAST_CAPS } from "../lib/atlas/types";
import { api, internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_syntheticAtlasOwner";
const other = "user_syntheticAtlasOther";
const ISSUER = "https://convex.test";

beforeEach(() => vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER));
afterEach(() => vi.unstubAllEnvs());

const person = (vaultOwnerId: string, given: string, extra: Record<string, unknown> = {}) => ({
  vaultOwnerId, name: { given, surname: "Invented" }, sex: "unknown" as const, living: false,
  researchStatus: "basic" as const, createdAt: 0, updatedAt: 0, ...extra,
});

test("Atlas snapshot is owner-gated, projected and complete for a small vault", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ids = await t.run(async (ctx) => {
    const place = await ctx.db.insert("places", { vaultOwnerId: owner, name: "Ashford", fullName: "Ashford, Invented County", type: "parish", latitude: 51.1, longitude: 0.9, notes: "PLACE-NOTE", createdAt: 0, updatedAt: 0 });
    const parent = await ctx.db.insert("persons", person(owner, "Parent", { notes: "PRIVATE-LIVING-NOTE", tags: ["PRIVATE-TAG"], spellingVariants: [{ variant: "Invnted", note: "VARIANT-PRIVATE-NOTE" }], birth: { date: { original: "1850", year: 1850 }, place: { original: "Ashford", placeId: place } } }));
    const child = await ctx.db.insert("persons", person(owner, "Child", { living: true, notes: "LIVING-CHILD-NOTE" }));
    const archived = await ctx.db.insert("persons", person(owner, "Archived", { archivedAt: 1 }));
    const foreign = await ctx.db.insert("persons", person(other, "Foreign"));
    const unknown = await ctx.db.insert("persons", person(owner, "Uncertain", { livingStatusUnknown: true }));
    await ctx.db.insert("relationships", { vaultOwnerId: owner, type: "ParentChild", person1: parent, person2: child, createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("relationships", { vaultOwnerId: owner, type: "ParentChild", person1: archived, person2: child, createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("relationships", { vaultOwnerId: owner, type: "Couple", person1: parent, person2: child, reviewStatus: "rejected", createdAt: 0, updatedAt: 0 });
    const event = await ctx.db.insert("events", { vaultOwnerId: owner, type: "census", date: { original: "1861", year: 1861 }, place: { original: "Ashford", placeId: place }, notes: "EVENT-NOTE", createdAt: 0, updatedAt: 0 });
    const archivedEvent = await ctx.db.insert("events", { vaultOwnerId: owner, type: "residence", date: { original: "1865", year: 1865 }, archivedAt: 1, createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("personEvents", { vaultOwnerId: owner, personId: parent, eventId: event, role: "primary", createdAt: 0 });
    const source = await ctx.db.insert("sources", { vaultOwnerId: owner, title: "Invented census", type: "census", url: "https://provider.example/record/1", imageUrl: "https://images.example/1.jpg", notes: "SOURCE-NOTE", createdAt: 0, updatedAt: 0 });
    const citation = await ctx.db.insert("citations", { vaultOwnerId: owner, sourceId: source, isEvidence: true, confidence: "high", url: "https://provider.example/citation", extractedText: "EXTRACTED-TEXT", notes: "CITATION-NOTE", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("citationLinks", { vaultOwnerId: owner, citationId: citation, targetType: "event", targetId: String(event), createdAt: 0 });
    await ctx.db.insert("citationLinks", { vaultOwnerId: owner, citationId: citation, targetType: "event", targetId: String(archivedEvent), createdAt: 0 });
    await ctx.db.insert("sourceFacts", { vaultOwnerId: owner, personId: parent, sourceId: source, citationId: citation, importKey: "k1", factType: "birth", label: "Birth", value: "1850", confidence: "high", status: "conflict", conflictReason: "CONFLICT-REASON", originalText: " Verbatim quote ".repeat(80), informationKind: "family_lore", createdAt: 0, updatedAt: 0 });
    for (const [personId, originalText] of [[child, "LIVING-CLAIM"], [unknown, "UNKNOWN-CLAIM"]] as const) {
      await ctx.db.insert("sourceFacts", { vaultOwnerId: owner, personId, sourceId: source, citationId: citation,
        importKey: originalText, factType: "birth", label: "Birth", value: "1900", confidence: "high",
        status: "candidate", originalText, createdAt: 0, updatedAt: 0 });
    }
    await ctx.db.insert("connections", { vaultOwnerId: owner, from: { kind: "person", id: String(parent) }, to: { kind: "person", id: String(child) }, relation: "related", state: "accepted", reason: "CONNECTION-REASON", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("connections", { vaultOwnerId: owner, from: { kind: "person", id: String(parent) }, to: { kind: "person", id: String(archived) }, relation: "related", state: "accepted", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("historicalContext", { vaultOwnerId: owner, placeId: place, timePeriod: { startYear: 1850, endYear: 1870 }, topic: "economy", title: "Invented mill years", content: "CONTEXT-BODY", sources: ["https://history.example"], createdAt: 0, updatedAt: 0 });
    return { parent, child, foreign, archivedEvent, source, citation };
  });

  for (const mode of ["enforce", "shadow"] as const) {
    vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
    await expect(t.action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner })).rejects.toThrow(/Trust boundary denied/);
    await expect(t.withIdentity({ subject: other }).action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner })).rejects.toThrow(/Trust boundary denied/);
    await expect(
      t.withIdentity({ subject: owner, azp: "https://foreign.example" } as never).action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner }),
    ).rejects.toThrow(/foreign authorized party/);
    await expect(
      t.withIdentity({ subject: owner, client_id: "oauth-client" } as never).action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner }),
    ).rejects.toThrow(/website person session required/);
  }
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");

  const snapshot = await t.withIdentity({ subject: owner }).action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner });
  expect(snapshot.people.map((row) => row.given).sort()).toEqual(["Child", "Parent", "Uncertain"]);
  expect(snapshot.people.some((row) => row.id === String(ids.foreign))).toBe(false);
  expect(snapshot.relationships).toHaveLength(1);
  expect(snapshot.relationships[0]).toMatchObject({ person1: String(ids.parent), person2: String(ids.child), type: "ParentChild" });
  expect(snapshot.events).toHaveLength(1);
  expect(snapshot.citationLinks).toHaveLength(1);
  expect(snapshot.citationLinks.some((row) => row.targetId === String(ids.archivedEvent))).toBe(false);
  expect(snapshot.connections).toHaveLength(1);
  expect(snapshot.contexts[0]).toMatchObject({ title: "Invented mill years", startYear: 1850, endYear: 1870 });
  expect(snapshot.capped).toBe(false);
  expect(snapshot.limits.persons).toEqual({ loaded: 3, cap: 1500, capped: false });
  const parent = snapshot.people.find((row) => row.id === String(ids.parent))!;
  expect(parent).toMatchObject({ birthYear: 1850, sourceCount: 1, claimCount: 1, conflictCount: 1, proofState: "conflicted", spellingVariants: ["Invnted"] });
  expect(snapshot.people.find((row) => row.id === String(ids.child))?.living).toBe(true);

  expect(snapshot.claims.find(claim => claim.personId === ids.parent)).toMatchObject({
    sourceId: ids.source, citationId: ids.citation, originalText: " Verbatim quote ".repeat(80).slice(0, 800), informationKind: "family_lore",
  });
  const fast = await t.query(internal.atlasReads.fastAtlasSnapshotQuery, { vaultOwnerId: owner });
  const pageArgs = { vaultOwnerId: owner, cursor: null };
  const atlas = internal.atlasReads;
  const [persons, relationships, events, personEvents, places, sources, citations, citationLinks, sourceFacts, connections, historicalContext] =
    await Promise.all([
      t.query(atlas.personsPage, pageArgs), t.query(atlas.relationshipsPage, pageArgs), t.query(atlas.eventsPage, pageArgs),
      t.query(atlas.personEventsPage, pageArgs), t.query(atlas.placesPage, pageArgs), t.query(atlas.sourcesPage, pageArgs),
      t.query(atlas.citationsPage, pageArgs), t.query(atlas.citationLinksPage, pageArgs), t.query(atlas.sourceFactsPage, pageArgs),
      t.query(atlas.connectionsPage, pageArgs), t.query(atlas.historicalContextPage, pageArgs),
    ]);
  const paged = assembleAtlasSnapshot({
    persons: persons.rows, relationships: relationships.rows, events: events.rows, personEvents: personEvents.rows,
    places: places.rows, sources: sources.rows, citations: citations.rows, citationLinks: citationLinks.rows,
    sourceFacts: sourceFacts.rows, connections: connections.rows, historicalContext: historicalContext.rows,
  }, {}, 0);
  expect({ ...fast, generatedAt: 0 }).toEqual(paged);
  expect({ ...snapshot, generatedAt: 0 }).toEqual(paged);
  expect(JSON.stringify(sourceFacts.rows)).not.toMatch(/LIVING-CLAIM|UNKNOWN-CLAIM/);

  const json = JSON.stringify(snapshot);
  for (const secret of [
    "PRIVATE-LIVING-NOTE", "LIVING-CHILD-NOTE", "PRIVATE-TAG", "VARIANT-PRIVATE-NOTE", "PLACE-NOTE", "EVENT-NOTE", "SOURCE-NOTE", "CITATION-NOTE",
    "EXTRACTED-TEXT", "CONFLICT-REASON", "LIVING-CLAIM", "UNKNOWN-CLAIM", "CONNECTION-REASON", "CONTEXT-BODY",
    "provider.example", "images.example", "history.example", "storageId", "vaultOwnerId", "_creationTime",
  ]) {
    expect(json, secret).not.toContain(secret);
  }
});

test("Atlas pages are bounded and continue across a larger vault", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async (ctx) => {
    for (let i = 0; i < 320; i++) await ctx.db.insert("persons", person(owner, `Person ${i}`));
  });
  expect(await t.query(internal.atlasReads.fastAtlasSnapshotQuery, { vaultOwnerId: owner })).toBeNull();
  const first = await t.query(internal.atlasReads.personsPage, { vaultOwnerId: owner, cursor: null });
  expect(first.rows.length).toBeLessThanOrEqual(300);
  expect(first.isDone).toBe(false);
  const second = await t.query(internal.atlasReads.personsPage, { vaultOwnerId: owner, cursor: first.continueCursor });
  expect(first.rows.length + second.rows.length).toBe(320);
  const snapshot = await t.withIdentity({ subject: owner }).action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner });
  expect(snapshot.people).toHaveLength(320);
  expect(snapshot.capped).toBe(false);
  const foreign = await t.query(internal.atlasReads.personsPage, { vaultOwnerId: other, cursor: null });
  expect(foreign.rows).toHaveLength(0);
});

test("Atlas citation pages split by byte budget and read large extractedText docs safely", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const bigText = "X".repeat(40 * 1024);
  await t.run(async (ctx) => {
    const source = await ctx.db.insert("sources", { vaultOwnerId: owner, title: "Heavy citations source", type: "census", createdAt: 0, updatedAt: 0 });
    for (let i = 0; i < 220; i++) {
      await ctx.db.insert("citations", {
        vaultOwnerId: owner,
        sourceId: source,
        isEvidence: true,
        confidence: "high",
        extractedText: bigText,
        createdAt: 0,
        updatedAt: 0,
      });
    }
  });
  // The raw content exceeds the fast byte budget before reaching the row cap.
  expect(220).toBeLessThan(ATLAS_FAST_CAPS.citations);
  expect(await t.query(internal.atlasReads.fastAtlasSnapshotQuery, { vaultOwnerId: owner })).toBeNull();
  // First page must split well below 220 rows due to the 4 MiB maximumBytesRead budget.
  const first = await t.query(internal.atlasReads.citationsPage, { vaultOwnerId: owner, cursor: null });
  expect(first.rows.length).toBeGreaterThan(0);
  expect(first.rows.length).toBeLessThan(220);
  expect(first.isDone).toBe(false);

  // Full action stitches all byte-split pages cleanly without leaking extractedText.
  const snapshot = await t.withIdentity({ subject: owner }).action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId: owner });
  expect(snapshot.citations).toHaveLength(220);
  expect(snapshot.capped).toBe(false);
  expect(JSON.stringify(snapshot)).not.toContain("XXXXXXXX");
});

test("Atlas falls back when another table reaches cap plus one", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async ctx => {
    for (let i = 0; i < ATLAS_FAST_CAPS.events; i++) {
      await ctx.db.insert("events", { vaultOwnerId: owner, type: "census", createdAt: 0, updatedAt: 0 });
    }
  });
  const args = { vaultOwnerId: owner };
  expect((await t.query(internal.atlasReads.fastAtlasSnapshotQuery, args))?.events).toHaveLength(ATLAS_FAST_CAPS.events);
  await t.run(ctx => ctx.db.insert("events", { vaultOwnerId: owner, type: "census", createdAt: 0, updatedAt: 0 }));
  expect(await t.query(internal.atlasReads.fastAtlasSnapshotQuery, args)).toBeNull();
  const snapshot = await t.withIdentity({ subject: owner }).action(api.atlasReads.getAtlasSnapshot, args);
  expect(snapshot.events).toHaveLength(ATLAS_FAST_CAPS.events + 1);
  expect(snapshot.capped).toBe(false);
});

test("empty-string originalText on a deceased person is omitted identically in fast and paged Atlas paths", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async ctx => {
    const personId = await ctx.db.insert("persons", {
      vaultOwnerId: owner, name: { given: "Empty", surname: "Excerpt" },
      living: false, sex: "female", researchStatus: "basic", createdAt: 0, updatedAt: 0,
    });
    const sourceId = await ctx.db.insert("sources", {
      vaultOwnerId: owner, type: "vital_record", title: "Empty excerpt source", createdAt: 0, updatedAt: 0,
    });
    const citationId = await ctx.db.insert("citations", {
      vaultOwnerId: owner, sourceId, isEvidence: true, confidence: "high", createdAt: 0, updatedAt: 0,
    });
    await ctx.db.insert("sourceFacts", {
      vaultOwnerId: owner, personId, sourceId, citationId, factType: "birth", label: "Birth",
      importKey: "empty-excerpt", value: "1875", confidence: "high", status: "accepted",
      originalText: "", createdAt: 0, updatedAt: 0,
    });
  });
  const fast = await t.query(internal.atlasReads.fastAtlasSnapshotQuery, { vaultOwnerId: owner });
  const paged = await t.query(internal.atlasReads.sourceFactsPage, { vaultOwnerId: owner, cursor: null });
  expect(fast?.claims[0]?.originalText).toBeUndefined();
  expect(paged.rows[0]?.originalText).toBeUndefined();
  expect(fast?.claims).toEqual(paged.rows);
});

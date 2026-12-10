import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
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
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const place = await ctx.db.insert("places", { vaultOwnerId: owner, name: "Ashford", fullName: "Ashford, Invented County", type: "parish", latitude: 51.1, longitude: 0.9, notes: "PLACE-NOTE", createdAt: 0, updatedAt: 0 });
    const parent = await ctx.db.insert("persons", person(owner, "Parent", { notes: "PRIVATE-LIVING-NOTE", tags: ["PRIVATE-TAG"], spellingVariants: [{ variant: "Invnted", note: "VARIANT-PRIVATE-NOTE" }], birth: { date: { original: "1850", year: 1850 }, place: { original: "Ashford", placeId: place } } }));
    const child = await ctx.db.insert("persons", person(owner, "Child", { living: true, notes: "LIVING-CHILD-NOTE" }));
    const archived = await ctx.db.insert("persons", person(owner, "Archived", { archivedAt: 1 }));
    const foreign = await ctx.db.insert("persons", person(other, "Foreign"));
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
    await ctx.db.insert("sourceFacts", { vaultOwnerId: owner, personId: parent, sourceId: source, citationId: citation, importKey: "k1", factType: "birth", label: "Birth", value: "1850", confidence: "high", status: "conflict", conflictReason: "CONFLICT-REASON", originalText: "ORIGINAL-TEXT", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("connections", { vaultOwnerId: owner, from: { kind: "person", id: String(parent) }, to: { kind: "person", id: String(child) }, relation: "related", state: "accepted", reason: "CONNECTION-REASON", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("connections", { vaultOwnerId: owner, from: { kind: "person", id: String(parent) }, to: { kind: "person", id: String(archived) }, relation: "related", state: "accepted", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("historicalContext", { vaultOwnerId: owner, placeId: place, timePeriod: { startYear: 1850, endYear: 1870 }, topic: "economy", title: "Invented mill years", content: "CONTEXT-BODY", sources: ["https://history.example"], createdAt: 0, updatedAt: 0 });
    return { parent, child, foreign, archivedEvent };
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
  expect(snapshot.people.map((row) => row.given).sort()).toEqual(["Child", "Parent"]);
  expect(snapshot.people.some((row) => row.id === String(ids.foreign))).toBe(false);
  expect(snapshot.relationships).toHaveLength(1);
  expect(snapshot.relationships[0]).toMatchObject({ person1: String(ids.parent), person2: String(ids.child), type: "ParentChild" });
  expect(snapshot.events).toHaveLength(1);
  expect(snapshot.citationLinks).toHaveLength(1);
  expect(snapshot.citationLinks.some((row) => row.targetId === String(ids.archivedEvent))).toBe(false);
  expect(snapshot.connections).toHaveLength(1);
  expect(snapshot.contexts[0]).toMatchObject({ title: "Invented mill years", startYear: 1850, endYear: 1870 });
  expect(snapshot.capped).toBe(false);
  expect(snapshot.limits.persons).toEqual({ loaded: 2, cap: 1500, capped: false });
  const parent = snapshot.people.find((row) => row.id === String(ids.parent))!;
  expect(parent).toMatchObject({ birthYear: 1850, sourceCount: 1, claimCount: 1, conflictCount: 1, proofState: "conflicted", spellingVariants: ["Invnted"] });
  expect(snapshot.people.find((row) => row.id === String(ids.child))?.living).toBe(true);

  const json = JSON.stringify(snapshot);
  for (const secret of [
    "PRIVATE-LIVING-NOTE", "LIVING-CHILD-NOTE", "PRIVATE-TAG", "VARIANT-PRIVATE-NOTE", "PLACE-NOTE", "EVENT-NOTE", "SOURCE-NOTE", "CITATION-NOTE",
    "EXTRACTED-TEXT", "CONFLICT-REASON", "ORIGINAL-TEXT", "CONNECTION-REASON", "CONTEXT-BODY",
    "provider.example", "images.example", "history.example", "storageId", "vaultOwnerId", "_creationTime",
  ]) {
    expect(json, secret).not.toContain(secret);
  }
});

test("Atlas pages are bounded and continue across a larger vault", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (let i = 0; i < 320; i++) await ctx.db.insert("persons", person(owner, `Person ${i}`));
  });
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
  const t = convexTest(schema, modules);
  const bigText = "X".repeat(24 * 1024);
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

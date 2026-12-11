import { beforeEach, afterEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { seedGrant } from "../lib/mcp/testSupport";

const modules = import.meta.glob("./**/*.ts");
const OWNER = "user_codex_first_start_owner";
const OTHER_OWNER = "user_codex_other_family";

afterEach(() => vi.unstubAllEnvs());

function firstStartArgs(operationId = "codex-first-start-001") {
  return {
    vaultOwnerId: OWNER,
    operationId,
    startingPerson: { given: "Ada", surname: "Fixture", living: false },
    relatedPerson: { given: "Miriam", surname: "Fixture", living: true },
    relationship: "parent" as const,
  };
}

describe("private first start", () => {
  test("offers AI setup only before an empty workspace has a connection of its own", async () => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
    const t = convexTest(schema, modules);
    const dashboard = () => t.withIdentity({ subject: OWNER })
      .action(api.vaultReads.getDashboardSummary, { vaultOwnerId: OWNER });
    await seedGrant(t, { vaultOwnerId: OTHER_OWNER, expiresAt: null });
    await expect(dashboard()).resolves.toMatchObject({ firstStartEligible: true, firstAiSetupEligible: true });
    await seedGrant(t, { vaultOwnerId: OWNER, expiresAt: null });
    await expect(dashboard()).resolves.toMatchObject({ firstStartEligible: true, firstAiSetupEligible: false });
  });

  test("locks the existing canonical people and relationship behavior into one owner-scoped transaction", async () => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
    const t = convexTest(schema, modules);

    await expect(
      t.withIdentity({ subject: OWNER }).action(api.vaultReads.getDashboardSummary, { vaultOwnerId: OWNER }),
    ).resolves.toMatchObject({ firstStartEligible: true, counts: { people: 0 } });

    const created = await t
      .withIdentity({ subject: OWNER })
      .mutation(api.vaultMutations.startPrivateWorkspace, firstStartArgs());

    expect(created.deduplicated).toBe(false);
    const graph = await t.run(async (ctx) => ({
      people: await ctx.db.query("persons").collect(),
      relationships: await ctx.db.query("relationships").collect(),
      queueItems: await ctx.db.query("queueItems").collect(),
    }));
    expect(graph.people).toHaveLength(2);
    expect(graph.relationships).toHaveLength(1);
    expect(graph.queueItems).toHaveLength(0);
    expect(graph.people).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: { given: "Ada", surname: "Fixture" },
          living: false,
          creationRole: "starting_person",
          creationProvenance: expect.objectContaining({
            actorKind: "user",
            actorId: OWNER,
            method: "manual_first_start",
            evidenceStatus: "unsourced",
            operationId: "codex-first-start-001",
          }),
        }),
        expect.objectContaining({
          name: { given: "Miriam", surname: "Fixture" },
          living: true,
          creationRole: "related_person",
        }),
      ]),
    );
    expect(graph.relationships[0]).toMatchObject({
      type: "ParentChild",
      person1: created.relatedPersonId,
      person2: created.startingPersonId,
      childRelationType: "Unknown",
      creationProvenance: expect.objectContaining({ evidenceStatus: "unsourced" }),
    });

    await expect(
      t.withIdentity({ subject: OWNER }).action(api.vaultReads.getDashboardSummary, { vaultOwnerId: OWNER }),
    ).resolves.toMatchObject({ firstStartEligible: false, counts: { people: 2 } });
  });

  test("replays one operation id without duplicating people or relationships", async () => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
    const t = convexTest(schema, modules);
    const caller = t.withIdentity({ subject: OWNER });
    const first = await caller.mutation(api.vaultMutations.startPrivateWorkspace, firstStartArgs());
    const replay = await caller.mutation(api.vaultMutations.startPrivateWorkspace, firstStartArgs());

    expect(replay).toEqual({ ...first, deduplicated: true });
    await expect(
      t.run(async (ctx) => ({
        people: (await ctx.db.query("persons").collect()).length,
        relationships: (await ctx.db.query("relationships").collect()).length,
      })),
    ).resolves.toEqual({ people: 2, relationships: 1 });
  });

  test("refuses a second first start and rejects another family's owner id", async () => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
    const t = convexTest(schema, modules);
    await t.withIdentity({ subject: OWNER }).mutation(api.vaultMutations.startPrivateWorkspace, firstStartArgs());

    await expect(
      t.withIdentity({ subject: OWNER }).mutation(
        api.vaultMutations.startPrivateWorkspace,
        firstStartArgs("codex-first-start-002"),
      ),
    ).rejects.toThrow(/only available in an empty private workspace/);

    await expect(
      t.withIdentity({ subject: OTHER_OWNER }).mutation(
        api.vaultMutations.startPrivateWorkspace,
        firstStartArgs("codex-cross-owner"),
      ),
    ).rejects.toThrow(/owner_mismatch/);

    const owners = await t.run(async (ctx) =>
      (await ctx.db.query("persons").collect()).map((person) => person.vaultOwnerId),
    );
    expect(new Set(owners)).toEqual(new Set([OWNER]));
  });

  test("the People pages' small eligibility read agrees with the dashboard and stays per owner", async () => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
    const t = convexTest(schema, modules);
    const eligibility = (owner: string) =>
      t.withIdentity({ subject: owner }).action(api.vaultReads.getFirstStartEligibility, { vaultOwnerId: owner });

    await expect(eligibility(OWNER)).resolves.toEqual({ firstStartEligible: true });

    // A Queue item alone means the workspace has begun.
    await t.withIdentity({ subject: OTHER_OWNER }).mutation(api.queue.createQueueItem, {
      vaultOwnerId: OTHER_OWNER,
      directive: "Find the 1900 census for the family.",
      idempotencyKey: "first-start-queue-only",
    });
    await expect(eligibility(OTHER_OWNER)).resolves.toEqual({ firstStartEligible: false });
    await expect(
      t.withIdentity({ subject: OTHER_OWNER }).action(api.vaultReads.getDashboardSummary, { vaultOwnerId: OTHER_OWNER }),
    ).resolves.toMatchObject({ firstStartEligible: false });

    // Another family's records never count against this one.
    await expect(eligibility(OWNER)).resolves.toEqual({ firstStartEligible: true });

    await t.withIdentity({ subject: OWNER }).mutation(api.vaultMutations.startPrivateWorkspace, firstStartArgs());
    await expect(eligibility(OWNER)).resolves.toEqual({ firstStartEligible: false });

    // Asking about someone else's workspace is refused, not answered.
    await expect(
      t.withIdentity({ subject: OWNER }).action(api.vaultReads.getFirstStartEligibility, { vaultOwnerId: OTHER_OWNER }),
    ).rejects.toThrow(/owner_mismatch/);
  });
});


test("first-start eligibility keeps the existing authenticated-owner policy", async () => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  const t = convexTest(schema, modules);
  await expect(t.action(api.vaultReads.getFirstStartEligibility, { vaultOwnerId: OWNER })).rejects.toThrow(/missing_identity/);
  await expect(t.withIdentity({ subject: OTHER_OWNER }).action(api.vaultReads.getFirstStartEligibility, { vaultOwnerId: OWNER })).rejects.toThrow(/owner_mismatch/);
});

// Explicit website JWT issuer for synthetic person identities; never an auth bypass.
beforeEach(()=>vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN","https://convex.test"));

test("First Start accepts a surname-only person and rejects an entirely blank name", async () => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ subject: OWNER });
  const input = firstStartArgs("surname-only-first-start");
  await expect(owner.mutation(api.vaultMutations.startPrivateWorkspace, {
    ...input, startingPerson: { given: "", surname: " ", living: false },
  })).rejects.toThrow(/given name or surname/);
  const saved = await owner.mutation(api.vaultMutations.startPrivateWorkspace, {
    ...input, startingPerson: { given: "", surname: "Bargery", living: false },
  });
  expect(await t.run(ctx => ctx.db.get(saved.startingPersonId))).toMatchObject({ name: { given: "", surname: "Bargery" } });
});

test.each([false, true])("surname-only website upserts keep people separate (name index ready: %s)", async complete => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  const t = convexTest(schema, modules);
  await t.run(ctx => ctx.db.insert("searchBuildState", { table: "persons", cursor: null, complete }));
  const owner = t.withIdentity({ subject: OWNER });
  const fields = {
    vaultOwnerId: OWNER, name: { given: "", surname: "Bargery", inferred: true },
    alternateNames: [{ type: "BirthName", given: "", surname: "Barjery", inferred: true }],
    sex: "unknown" as const,
  };
  const first = await owner.mutation(api.vaultMutations.upsertPerson, fields);
  const second = await owner.mutation(api.vaultMutations.upsertPerson, fields);
  expect(second.created).toBe(true);
  expect(second.personId).not.toBe(first.personId);
  expect(await t.run(ctx => ctx.db.get(first.personId))).toMatchObject({ name: fields.name, alternateNames: fields.alternateNames });
});

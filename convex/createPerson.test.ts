import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { addPersonByHand } from "../app/app/people/actions";

const getClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex/server", () => ({ getAuthedConvexClient: getClient }));
vi.mock("@/lib/vault/server", () => ({
  getVaultAccessContext: async () => ({ vaultOwnerId, mode: "user" }),
}));

const modules = import.meta.glob("./**/*.ts");
const vaultOwnerId = "user_manual_owner";
const issuer = "https://convex.test";
const identity = { subject: vaultOwnerId, issuer };
const input = { vaultOwnerId, name: { given: "Mary Ann", surname: "Example" } };
const { createPerson, upsertPerson } = api.vaultMutations;

beforeEach(() => vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer));
afterEach(() => vi.unstubAllEnvs());

test.each([false, true])("namesakes never change an existing person (archived: %s)", async archived => {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity(identity);
  const { personId } = await owner.mutation(upsertPerson, {
    ...input, fsId: "SYNTHETIC-1", notes: "Keep this evidence", sex: "female", living: false,
  });
  if (archived) await t.run(ctx => ctx.db.patch(personId, { archivedAt: 123, archivedBy: vaultOwnerId }));
  const original = await t.run(ctx => ctx.db.get(personId));
  const exact = await owner.mutation(createPerson, { ...input, living: true });
  const variant = await owner.mutation(createPerson, {
    vaultOwnerId, name: { given: "  Mary\t Ann ", surname: " Example  " },
  });
  expect(new Set([personId, exact.personId, variant.personId]).size).toBe(3);
  expect(await t.run(ctx => ctx.db.get(personId))).toEqual(original);
  expect(await t.run(ctx => ctx.db.get(variant.personId))).toMatchObject(input);
  expect(await t.run(ctx => ctx.db.query("persons").collect())).toHaveLength(3);
});

test("concurrent manual adds give namesakes separate profiles and history", async () => {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity(identity);
  const [first, second] = await Promise.all([
    owner.mutation(createPerson, { ...input, living: true }),
    owner.mutation(createPerson, { ...input, living: false }),
  ]);
  expect(first.personId).not.toBe(second.personId);
  for (const [personId, living] of [[first.personId, true], [second.personId, false]] as const) {
    const row = await t.run(ctx => ctx.db.get(personId));
    expect(row).toMatchObject({ ...input, living });
    expect(row?.livingStatusUnknown).toBeUndefined();
    const history = await owner.action(api.personHistory.page, { vaultOwnerId, personId, before: null });
    expect(history.rows).toMatchObject([{ action: "Created", actor: "Vault owner" }]);
  }
});

test("Not sure stays unknown and protected through the profile read", async () => {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity(identity);
  const { personId } = await owner.mutation(createPerson, {
    vaultOwnerId, name: { given: " ", surname: "Example" }, living: undefined,
  });
  const unknown = { living: true, livingStatusUnknown: true };
  expect(await t.run(ctx => ctx.db.get(personId))).toMatchObject({ name: { given: "", surname: "Example" }, ...unknown });
  const overview = await owner.action(api.vaultReads.getPersonOverview, { vaultOwnerId, personIdentifier: personId });
  expect(overview?.person).toMatchObject(unknown);
});

test.each([true, false])("upsert preserves omissions and accepts explicit living=%s", async living => {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity(identity);
  const args = { ...input, sex: "unknown" as const, fsId: "SYNTHETIC-2" };
  const { personId } = await owner.mutation(upsertPerson, args);
  const read = () => t.run(ctx => ctx.db.get(personId));
  expect(await read()).toMatchObject({ living: true, livingStatusUnknown: true });
  await owner.mutation(upsertPerson, { ...args, notes: "Source mention" });
  expect(await read()).toMatchObject({ living: true, livingStatusUnknown: true });
  await owner.mutation(upsertPerson, { ...args, living });
  expect((await read())?.livingStatusUnknown).toBeUndefined();
  expect((await read())?.living).toBe(living);
  const history = await owner.action(api.personHistory.page, { vaultOwnerId, personId, before: null });
  expect(history.rows[0]?.fields).toEqual(["living"]);
  await owner.mutation(upsertPerson, args);
  expect((await read())?.living).toBe(living);
  expect((await read())?.livingStatusUnknown).toBeUndefined();
});

test.each(["shadow", "enforce"])("%s refuses foreign and anonymous creates before any write", async mode => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
  const t = convexTest(schema, modules);
  const other = t.withIdentity({ subject: "user_other", issuer });
  await expect(other.mutation(createPerson, input)).rejects.toThrow(/owner_mismatch/);
  await expect(t.mutation(createPerson, input)).rejects.toThrow(/missing_identity/);
  expect(await t.run(ctx => ctx.db.query("persons").collect())).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("personHistory").collect())).toEqual([]);
});

test("blank and oversized names cannot create a record", async () => {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity(identity);
  for (const given of [" \t ", "a".repeat(101)]) {
    await expect(owner.mutation(createPerson, { vaultOwnerId, name: { given, surname: " " } }))
      .rejects.toThrow(/given name or surname|100 characters/);
  }
  expect(await t.run(ctx => ctx.db.query("persons").collect())).toEqual([]);
});

test("the form saves all three choices to separate profiles and refuses a stale tree", async () => {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity(identity);
  getClient.mockResolvedValue(owner);
  const form = new FormData();
  form.set("given", input.name.given);
  form.set("surname", input.name.surname);
  form.set("status", "unknown");
  await expect(addPersonByHand("user_other", form)).resolves.toMatchObject({ error: expect.any(String) });
  for (const [status, living, unknown] of [
    ["living", true, undefined], ["deceased", false, undefined], ["unknown", true, true],
  ] as const) {
    form.set("status", status);
    const result = await addPersonByHand(vaultOwnerId, form);
    if (!result.personId) throw new Error(result.error);
    const row = await t.run(ctx => ctx.db.get(result.personId));
    expect(row).toMatchObject({ ...input, living });
    expect(row?.livingStatusUnknown).toBe(unknown);
  }
  const people = await owner.action(api.vaultReads.getPeopleExplorerPage, { vaultOwnerId, cursor: null });
  expect(people.page).toHaveLength(3);
  expect(people.page.filter(person => person.livingStatusUnknown)).toHaveLength(1);
});

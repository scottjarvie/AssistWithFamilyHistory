import { afterEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_synthetic_manual_gedcom";
const file = `0 HEAD
1 GEDC
2 VERS 7.0
0 @P1@ INDI
1 NAME Person /One/
1 DEAT Y
0 @P2@ INDI
1 NAME Person /Two/
1 BIRT
2 DATE 1780
0 @F1@ FAM
1 HUSB @P1@
1 CHIL @P2@
0 @S1@ SOUR
1 TITL Synthetic source
0 TRLR`;

afterEach(() => vi.unstubAllEnvs());

test("manual upload keeps imported IDs separate, is replay-safe, and never infers death by age", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test");
  vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
  const t = convexTest({ schema, modules, transactionLimits: true });
  const person = t.withIdentity({ subject: owner });
  await expect(t.withIdentity({ subject: "other" }).action(api.gedcomImport.importGedcom, { vaultOwnerId: owner, text: file }))
    .rejects.toThrow(/Trust boundary denied|vault owner/);
  const imports = () => person.action(api.gedcomImport.importGedcom, { vaultOwnerId: owner, text: file });
  await expect(imports()).resolves.toMatchObject({ added: { person: 2, relationship: 1, event: 2, source: 1 }, skipped: 0 });
  await expect(imports()).resolves.toMatchObject({ added: { person: 0, relationship: 0, event: 0, source: 0 }, existing: 6 });
  const rows = await t.run(ctx => ctx.db.query("persons").collect());
  expect(rows.map(row => row.fsId)).toEqual([undefined, undefined]);
  expect(rows[0]).toMatchObject({ living: false, proofLevel: "harvested", proofProvenance: { actorKind: "human" } });
  expect(rows[1]).toMatchObject({ living: true, livingStatusUnknown: true, birth: { date: { year: 1780 } } });
  await expect(person.action(api.gedcomImport.importGedcom, { vaultOwnerId: owner, text: file.replace("Synthetic source", "Other file source") }))
    .resolves.toMatchObject({ added: { person: 2, relationship: 1, event: 2, source: 1 }, skipped: 0 });
});

test("GEDCOM import enforces configured batch limits when enforcement is on", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test");
  vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", {
      key: "site",
      enforcement: "on",
      mcpBatchMaxItems: 1,
      updatedAt: Date.now(),
      updatedBy: "test",
    });
  });
  const person = t.withIdentity({ subject: owner });
  await expect(person.action(api.gedcomImport.importGedcom, { vaultOwnerId: owner, text: file }))
    .rejects.toThrow(/REQUEST_TOO_LARGE/);
});

import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_person_loupe";

test("private person views retain relationship direction and expose only deceased claim excerpts", async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const row = { vaultOwnerId: owner, createdAt: 1, updatedAt: 1 };
    const person = { ...row, name: { given: "Fixture", surname: "Example" }, researchStatus: "basic" as const };
    const parent = await ctx.db.insert("persons", { ...person, sex: "male", living: false });
    const child = await ctx.db.insert("persons", { ...person, sex: "female", living: true });
    const unknown = await ctx.db.insert("persons", { ...person, sex: "unknown", living: false, livingStatusUnknown: true });
    await ctx.db.insert("relationships", {
      ...row, person1: parent, person2: child, type: "ParentChild", childRelationType: "Step",
      reviewStatus: "ai_accepted", facts: [{ type: "Recorded in household", date: { original: "1955", year: 1955 } }],
    });
    const sourceId = await ctx.db.insert("sources", { ...row, type: "family_memory", title: "Synthetic family account" });
    const citationId = await ctx.db.insert("citations", { ...row, sourceId, isEvidence: true, confidence: "medium" });
    for (const personId of [parent, child, unknown]) {
      await ctx.db.insert("sourceFacts", {
        ...row, personId, sourceId, citationId, importKey: personId, factType: "birth", label: "Birth",
        value: "1912", confidence: "medium", status: "candidate",
        originalText: personId === parent ? " Exact wording ".repeat(80) : "PRIVATE SUBJECT EXCERPT", informationKind: "family_lore",
      });
    }
    return { parent, child, unknown, sourceId, citationId };
  });
  const website = t.withIdentity({ subject: owner });
  for (const endpoint of [api.vaultReads.getPersonOverview, api.vaultReads.getPersonWorkspace]) {
    const overview = await website.action(endpoint, { vaultOwnerId: owner, personIdentifier: ids.parent });
    expect(overview?.relationships).toMatchObject([{
      person1: ids.parent, person2: ids.child, childRelationType: "Step", reviewStatus: "ai_accepted",
      relatedPerson: { sex: "female" }, facts: [{ type: "Recorded in household" }],
    }]);
    expect(overview?.sourceFacts).toMatchObject([{
      sourceId: ids.sourceId, citationId: ids.citationId, originalText: " Exact wording ".repeat(80).slice(0, 800),
      informationKind: "family_lore",
    }]);
    for (const personIdentifier of [ids.child, ids.unknown]) {
      const subject = await website.action(endpoint, { vaultOwnerId: owner, personIdentifier });
      expect(subject?.sourceFacts[0]?.originalText).toBeUndefined();
      expect(subject?.sourceFacts[0]?.informationKind).toBe("family_lore");
    }
  }
});

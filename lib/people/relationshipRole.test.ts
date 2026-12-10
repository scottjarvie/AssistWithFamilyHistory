import { describe, expect, it } from "vitest";
import { normalizeRoleSex, relatedPositionInRow, relationshipRole, type RelationshipRoleInput } from "./relationshipRole";

const label = (input: RelationshipRoleInput) => relationshipRole(input).label;

describe("normalizeRoleSex", () => {
  it.each([
    ["male", "male"], ["M", "male"], ["m", "male"], [" Male ", "male"], ["MALE", "male"],
    ["female", "female"], ["F", "female"], ["f", "female"], ["  FeMale\t", "female"],
    ["unknown", "unknown"], ["U", "unknown"], ["", "unknown"], ["   ", "unknown"], ["other", "unknown"],
  ])("%j → %s", (value, expected) => {
    expect(normalizeRoleSex(value)).toBe(expected);
  });
  it("treats null and undefined as unknown", () => {
    expect(normalizeRoleSex(null)).toBe("unknown");
    expect(normalizeRoleSex(undefined)).toBe("unknown");
  });
});

describe("parent-child roles", () => {
  const sexes = [["male", 0], ["M", 0], ["female", 1], ["F", 1], ["unknown", 2], [undefined, 2], [" f ", 1], ["mAlE", 0]] as const;
  const cases: Array<[string | undefined, readonly [string, string, string], readonly [string, string, string]]> = [
    [undefined, ["Father", "Mother", "Parent"], ["Son", "Daughter", "Child"]],
    ["Biological", ["Father", "Mother", "Parent"], ["Son", "Daughter", "Child"]],
    ["Unknown", ["Father", "Mother", "Parent"], ["Son", "Daughter", "Child"]],
    ["Step", ["Stepfather", "Stepmother", "Stepparent"], ["Stepson", "Stepdaughter", "Stepchild"]],
    ["Adopted", ["Adoptive father", "Adoptive mother", "Adoptive parent"], ["Adopted son", "Adopted daughter", "Adopted child"]],
    ["Foster", ["Foster father", "Foster mother", "Foster parent"], ["Foster son", "Foster daughter", "Foster child"]],
    ["Guardianship", ["Guardian", "Guardian", "Guardian"], ["Ward", "Ward", "Ward"]],
  ];
  for (const [type, parents, children] of cases) {
    for (const [sex, index] of sexes) {
      it(`${type ?? "omitted"} · ${String(sex)} · related is parent → ${parents[index]}`, () => {
        expect(label({ kind: "ParentChild", relatedPosition: "parent", relatedSex: sex, childRelationType: type })).toBe(parents[index]);
      });
      it(`${type ?? "omitted"} · ${String(sex)} · related is child → ${children[index]}`, () => {
        expect(label({ kind: "ParentChild", relatedPosition: "child", relatedSex: sex, childRelationType: type })).toBe(children[index]);
      });
    }
  }

  it("accepts lower-case relation types", () => {
    expect(label({ kind: "ParentChild", relatedPosition: "parent", relatedSex: "female", childRelationType: "step" })).toBe("Stepmother");
    expect(label({ kind: "ParentChild", relatedPosition: "child", relatedSex: "male", childRelationType: "adopted" })).toBe("Adopted son");
    expect(label({ kind: "ParentChild", relatedPosition: "child", relatedSex: "female", childRelationType: " FOSTER " })).toBe("Foster daughter");
  });

  it("groups parents and children and records the qualifier without fabricating biological", () => {
    expect(relationshipRole({ kind: "ParentChild", relatedPosition: "parent", relatedSex: "male", childRelationType: "Step" })).toMatchObject({ group: "parent", qualifier: "step", sex: "male" });
    expect(relationshipRole({ kind: "ParentChild", relatedPosition: "child", relatedSex: "female", childRelationType: "Biological" })).toMatchObject({ label: "Daughter", group: "child", qualifier: "biological", sex: "female" });
    expect(relationshipRole({ kind: "ParentChild", relatedPosition: "parent", relatedSex: "male", childRelationType: "Unknown" })).toMatchObject({ label: "Father", group: "parent", qualifier: null, sex: "male" });
    expect(relationshipRole({ kind: "ParentChild", relatedPosition: "child", relatedSex: "female" })).toMatchObject({ label: "Daughter", group: "child", qualifier: null, sex: "female" });
  });

  it("Guardian relationships read Guardian / Ward", () => {
    expect(label({ kind: "Guardian", relatedPosition: "parent", relatedSex: "female" })).toBe("Guardian");
    expect(label({ kind: "Guardian", relatedPosition: "child", relatedSex: "male" })).toBe("Ward");
  });

  it("Godparent relationships use god-roles", () => {
    expect(label({ kind: "Godparent", relatedPosition: "parent", relatedSex: "M" })).toBe("Godfather");
    expect(label({ kind: "Godparent", relatedPosition: "parent", relatedSex: "F" })).toBe("Godmother");
    expect(label({ kind: "Godparent", relatedPosition: "parent" })).toBe("Godparent");
    expect(label({ kind: "Godparent", relatedPosition: "child", relatedSex: "male" })).toBe("Godson");
    expect(label({ kind: "Godparent", relatedPosition: "child", relatedSex: "female" })).toBe("Goddaughter");
    expect(label({ kind: "Godparent", relatedPosition: "child" })).toBe("Godchild");
  });
});

describe("couple roles", () => {
  it.each([
    ["male", undefined, "Husband"], ["M", "married", "Husband"],
    ["female", undefined, "Wife"], ["f", "Marriage", "Wife"],
    ["unknown", undefined, "Spouse"], [undefined, null, "Spouse"],
    ["male", "unmarried", "Partner"], ["female", "Partner", "Partner"], [undefined, "domestic partnership", "Partner"],
    ["female", "Not Married", "Partner"], ["female", "not  married", "Partner"], ["female", "unwed", "Partner"],
    ["male", "never married", "Partner"], ["F", "non-marital", "Partner"], ["male", "lived together", "Partner"],
    ["female", "common-law", "Partner"], ["male", "Civil union", "Partner"], ["female", "cohabiting", "Partner"],
  ])("%s · %s → %s", (sex, coupleType, expected) => {
    const role = relationshipRole({ kind: "Couple", relatedSex: sex, coupleType });
    expect(role.label).toBe(expected);
    expect(role.group).toBe("partner");
  });
});

describe("sibling roles", () => {
  it.each([
    ["male", undefined, undefined, "Brother"], ["female", "full", undefined, "Sister"], [undefined, undefined, undefined, "Sibling"],
    ["male", "half", undefined, "Half-brother"], ["F", undefined, true, "Half-sister"], ["unknown", "half", undefined, "Half-sibling"],
    ["male", "step", undefined, "Stepbrother"], ["female", "step", undefined, "Stepsister"], [undefined, "step", undefined, "Stepsibling"],
    ["female", "adoptive", undefined, "Adoptive sister"],
  ])("%s · %s · half=%s → %s", (sex, siblingType, half, expected) => {
    const role = relationshipRole({ kind: "Sibling", relatedSex: sex, siblingType, half });
    expect(role.label).toBe(expected);
    expect(role.group).toBe("sibling");
  });
});

describe("review state travels beside the role", () => {
  it("a pending link keeps its true role and needs review", () => {
    const role = relationshipRole({ kind: "ParentChild", relatedPosition: "parent", relatedSex: "female", reviewStatus: "proposed" });
    expect(role).toMatchObject({ label: "Mother", needsReview: true, trustStatus: "pending" });
  });
  it.each([
    [undefined, false, "established"], ["accepted", false, "established"], ["ai_accepted", false, "ai_accepted"], ["rejected", false, "rejected"],
  ])("%s → needsReview %s, %s", (reviewStatus, needsReview, trustStatus) => {
    expect(relationshipRole({ kind: "Couple", relatedSex: "male", reviewStatus })).toMatchObject({ label: "Husband", needsReview, trustStatus });
  });
  it("never returns placeholder roles", () => {
    const kinds = ["ParentChild", "Couple", "Sibling", "Godparent", "Guardian", "Other", "Mystery"];
    for (const kind of kinds) for (const relatedPosition of ["parent", "child", null] as const) for (const reviewStatus of ["proposed", "rejected", undefined]) {
      const { label: text } = relationshipRole({ kind, relatedPosition, reviewStatus });
      expect(text).not.toMatch(/proposed|parent\/child|relationship/i);
      expect(text.length).toBeGreaterThan(0);
    }
  });
  it("unrecognised kinds read Relative", () => {
    expect(label({ kind: "Other" })).toBe("Relative");
  });
});

describe("relatedPositionInRow", () => {
  const row = { person1: "parent-id", person2: "child-id" };
  it("the focal child sees the related person as a parent", () => expect(relatedPositionInRow("child-id", row)).toBe("parent"));
  it("the focal parent sees the related person as a child", () => expect(relatedPositionInRow("parent-id", row)).toBe("child"));
  it("an unrelated focal person gets null", () => expect(relatedPositionInRow("someone-else", row)).toBeNull());
});

/**
 * True human relationship roles, seen from the focal person's point of view.
 *
 * "Who is this to me?" is always answered with a real role (Father, Wife,
 * Half-sister…). Review state travels beside the role, never instead of it:
 * a pending link still reads "Mother", with `needsReview: true`, so the UI can
 * pencil it in rather than erase who the person is. This module never returns
 * "Proposed relationship" or "Parent/child" as a role.
 *
 * Pure and framework-free so pages, the Atlas and the AI connector can share it.
 */

export type RoleSex = "male" | "female" | "unknown";

/** The stored relationship kinds plus the derived sibling kind. */
export type RelationshipKind = "ParentChild" | "Couple" | "Sibling" | "Godparent" | "Guardian" | "Other";

/** Where the related person stands relative to the focal person. */
export type RelatedPosition = "parent" | "child";

/** Stored `childRelationType` values; lower-case spellings are accepted too. */
export type ChildRelationType = "Biological" | "Adopted" | "Step" | "Foster" | "Guardianship" | "Unknown";

export type SiblingType = "full" | "half" | "step" | "adoptive" | "unknown";

export type ReviewStatus = "proposed" | "accepted" | "ai_accepted" | "rejected";

/** `established` = accepted by a person; `ai_accepted` = accepted by an AI; `pending` = awaiting review. */
export type RoleTrustStatus = "established" | "ai_accepted" | "pending" | "rejected";

export type RoleQualifier = "biological" | "step" | "adoptive" | "foster" | "guardian" | "half" | "god" | null;

export type RelationshipRoleInput = {
  kind: RelationshipKind | (string & {});
  /** The related person's sex as stored or written (male, F, " Female ", …). */
  relatedSex?: string | null;
  /** Parent-child, Guardian and Godparent links: is the related person the parent or the child? */
  relatedPosition?: RelatedPosition | null;
  childRelationType?: ChildRelationType | (string & {}) | null;
  /** Couple detail: married (default), unmarried, partner, domestic partnership, … */
  coupleType?: string | null;
  /** Sibling detail. `half: true` is shorthand for `siblingType: "half"`. */
  siblingType?: SiblingType | (string & {}) | null;
  half?: boolean | null;
  reviewStatus?: ReviewStatus | (string & {}) | null;
};

export type RelationshipRole = {
  /** The human role, e.g. "Mother", "Stepson", "Half-sister", "Partner". */
  label: string;
  /** Broad family position, useful for grouping (Parents, Partners, Children, Siblings). */
  group: "parent" | "partner" | "child" | "sibling" | "other";
  qualifier: RoleQualifier;
  sex: RoleSex;
  /** True while the link waits for a person's review. The label is still the true role. */
  needsReview: boolean;
  trustStatus: RoleTrustStatus;
};

const MALE = new Set(["male", "m", "man", "boy"]);
const FEMALE = new Set(["female", "f", "woman", "girl"]);

/** Normalise any stored or written sex value; anything unclear is "unknown". */
export function normalizeRoleSex(value: string | null | undefined): RoleSex {
  const key = (value ?? "").trim().toLowerCase();
  if (MALE.has(key)) return "male";
  if (FEMALE.has(key)) return "female";
  return "unknown";
}

function pick(sex: RoleSex, male: string, female: string, neutral: string) {
  return sex === "male" ? male : sex === "female" ? female : neutral;
}

function normalizeTrust(status: string | null | undefined): Pick<RelationshipRole, "needsReview" | "trustStatus"> {
  switch ((status ?? "").trim().toLowerCase()) {
    case "proposed":
      return { needsReview: true, trustStatus: "pending" };
    case "rejected":
      return { needsReview: false, trustStatus: "rejected" };
    case "ai_accepted":
      return { needsReview: false, trustStatus: "ai_accepted" };
    default:
      return { needsReview: false, trustStatus: "established" };
  }
}

type ChildQualifier = "biological" | "step" | "adoptive" | "foster" | "guardian" | null;

function childQualifier(type: string | null | undefined): ChildQualifier {
  switch ((type ?? "").trim().toLowerCase()) {
    case "biological":
    case "bio":
      return "biological";
    case "step":
    case "stepchild":
    case "stepparent":
      return "step";
    case "adopted":
    case "adoptive":
    case "adoption":
      return "adoptive";
    case "foster":
      return "foster";
    case "guardian":
    case "guardianship":
      return "guardian";
    default:
      return null;
  }
}

function parentChildLabel(position: RelatedPosition, qualifier: ChildQualifier, sex: RoleSex): string {
  if (position === "parent") {
    switch (qualifier) {
      case "step": return pick(sex, "Stepfather", "Stepmother", "Stepparent");
      case "adoptive": return pick(sex, "Adoptive father", "Adoptive mother", "Adoptive parent");
      case "foster": return pick(sex, "Foster father", "Foster mother", "Foster parent");
      case "guardian": return "Guardian";
      default: return pick(sex, "Father", "Mother", "Parent");
    }
  }
  switch (qualifier) {
    case "step": return pick(sex, "Stepson", "Stepdaughter", "Stepchild");
    case "adoptive": return pick(sex, "Adopted son", "Adopted daughter", "Adopted child");
    case "foster": return pick(sex, "Foster son", "Foster daughter", "Foster child");
    case "guardian": return "Ward";
    default: return pick(sex, "Son", "Daughter", "Child");
  }
}

const UNMARRIED = /\b(unmarried|unwed|not[- ]?married|never[- ]?married|non[- ]?marital|nonmarital|partner|partnership|cohabit\w*|common[- ]law|domestic|civil[- ]?union|lived[- ]?together|living[- ]?together|engaged|fianc\w*)\b/i;

function coupleLabel(coupleType: string | null | undefined, sex: RoleSex): string {
  const normalized = coupleType?.trim().replace(/\s+/g, " ");
  if (normalized && UNMARRIED.test(normalized)) return "Partner";
  return pick(sex, "Husband", "Wife", "Spouse");
}

function siblingLabel(type: string | null | undefined, half: boolean | null | undefined, sex: RoleSex): { label: string; qualifier: RoleQualifier } {
  const kind = half ? "half" : (type ?? "").trim().toLowerCase();
  if (kind === "half" || kind === "half-sibling" || kind === "halfsibling") return { label: pick(sex, "Half-brother", "Half-sister", "Half-sibling"), qualifier: "half" };
  if (kind === "step" || kind === "stepsibling") return { label: pick(sex, "Stepbrother", "Stepsister", "Stepsibling"), qualifier: "step" };
  if (kind === "adoptive" || kind === "adopted") return { label: pick(sex, "Adoptive brother", "Adoptive sister", "Adoptive sibling"), qualifier: "adoptive" };
  return { label: pick(sex, "Brother", "Sister", "Sibling"), qualifier: null };
}

/** Derive the related person's true role relative to the focal person. */
export function relationshipRole(input: RelationshipRoleInput): RelationshipRole {
  const sex = normalizeRoleSex(input.relatedSex);
  const trust = normalizeTrust(input.reviewStatus);
  const position: RelatedPosition = input.relatedPosition === "child" ? "child" : "parent";
  const group = position === "parent" ? "parent" : "child";

  switch (input.kind) {
    case "ParentChild": {
      const qualifier = childQualifier(input.childRelationType);
      return { label: parentChildLabel(position, qualifier, sex), group, qualifier, sex, ...trust };
    }
    case "Guardian":
      return { label: parentChildLabel(position, "guardian", sex), group, qualifier: "guardian", sex, ...trust };
    case "Godparent": {
      const label = position === "parent" ? pick(sex, "Godfather", "Godmother", "Godparent") : pick(sex, "Godson", "Goddaughter", "Godchild");
      return { label, group: "other", qualifier: "god", sex, ...trust };
    }
    case "Couple":
      return { label: coupleLabel(input.coupleType, sex), group: "partner", qualifier: null, sex, ...trust };
    case "Sibling": {
      const { label, qualifier } = siblingLabel(input.siblingType, input.half, sex);
      return { label, group: "sibling", qualifier, sex, ...trust };
    }
    default:
      return { label: "Relative", group: "other", qualifier: null, sex, ...trust };
  }
}

/**
 * Where the related person stands in a stored relationship row
 * (`person1` = parent or first spouse, `person2` = child or second spouse).
 * Returns null when the focal person is in neither slot.
 */
export function relatedPositionInRow(focalId: string, row: { person1: string; person2: string }): RelatedPosition | null {
  if (row.person2 === focalId) return "parent";
  if (row.person1 === focalId) return "child";
  return null;
}

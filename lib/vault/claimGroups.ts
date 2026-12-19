/**
 * Groups a person's source claims by life-event category and folds identical
 * assertions together, so "6 sources agree: Christening 20 Nov 1825,
 * Bettiscombe" reads as one line instead of six.
 *
 * Folding ignores case but keeps accents and every script (so "Søren" and
 * "Soren" stay apart, and non-Latin names never collapse into one line).
 * Rejected claims stay listed but never agree with, or disagree with, anything.
 */

export type ClaimLike = {
  _id: string;
  sourceId?: string;
  factType: string;
  label: string;
  value: string;
  date?: string;
  place?: string;
  status: string;
};

export const CLAIM_CATEGORIES = [
  { id: "identity", label: "Identity", types: ["name", "sex"] },
  { id: "birth", label: "Birth & christening", types: ["birth"] },
  { id: "marriage", label: "Marriage", types: ["marriage"] },
  { id: "residence", label: "Residence & census", types: ["census_residence", "residence"] },
  { id: "occupation", label: "Occupation", types: ["occupation"] },
  { id: "death", label: "Death & burial", types: ["death", "burial"] },
  { id: "family", label: "Family named in records", types: [] as string[] },
  { id: "other", label: "Other facts", types: [] as string[] },
] as const;

export type ClaimAssertion<T extends ClaimLike> = { key: string; label: string; value: string; date?: string; place?: string; claims: T[]; sourceCount: number; conflict: boolean; rejected: boolean };
/** `conflict`: a claim is marked in conflict, or one event carries two years. `explicitConflict`: only the former. */
export type ClaimGroup<T extends ClaimLike> = { id: string; label: string; types: string[]; claims: T[]; sourceCount: number; assertions: ClaimAssertion<T>[]; conflict: boolean; explicitConflict: boolean };

const norm = (text?: string) => (text ?? "").normalize("NFC").toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const yearOf = (text?: string) => text?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[1];
const sources = (claims: readonly ClaimLike[]) => new Set(claims.map(claim => claim.sourceId ?? claim._id)).size;
// One birth, death and burial each; a person can marry more than once, so marriage years never "disagree".
const DATED = new Set(["birth", "death", "burial"]);
const RELATED = /\b(father|mother|parent|spouse|husband|wife|bride|groom|child|son|daughter|sibling|brother|sister)\b/i;

export function groupClaims<T extends ClaimLike>(facts: readonly T[]): ClaimGroup<T>[] {
  const known = new Set<string>(CLAIM_CATEGORIES.flatMap(category => [...category.types]));
  return CLAIM_CATEGORIES.map(category => {
    const loose = (fact: T) => !known.has(fact.factType);
    const claims = facts.filter(fact => category.id === "family" ? loose(fact) && RELATED.test(fact.label) : category.id === "other" ? loose(fact) && !RELATED.test(fact.label) : (category.types as readonly string[]).includes(fact.factType));
    const byKey = new Map<string, ClaimAssertion<T>>();
    for (const claim of claims) {
      const rejected = claim.status === "rejected";
      const key = [claim.factType, norm(claim.label), norm(claim.value), norm(claim.date), norm(claim.place), rejected ? "rejected" : ""].join("|");
      const found = byKey.get(key) ?? { key, label: claim.label, value: claim.value, date: claim.date, place: claim.place, claims: [], sourceCount: 0, conflict: false, rejected };
      found.claims.push(claim);
      byKey.set(key, found);
    }
    const assertions = [...byKey.values()].map(assertion => ({ ...assertion, sourceCount: sources(assertion.claims), conflict: assertion.claims.some(claim => claim.status === "conflict") }))
      // Claims marked in conflict lead their group, so the Conflicts jump lands on them.
      .sort((a, b) => Number(b.conflict) - Number(a.conflict) || Number(a.rejected) - Number(b.rejected) || b.sourceCount - a.sourceCount || (Number(yearOf(a.date)) || 9999) - (Number(yearOf(b.date)) || 9999));
    // Dated vital events disagree when the same label carries more than one year.
    const yearsByLabel = new Map<string, Set<string>>();
    for (const claim of claims) if (claim.status !== "rejected" && DATED.has(claim.factType) && yearOf(claim.date)) { const set = yearsByLabel.get(norm(claim.label)) ?? new Set(); set.add(yearOf(claim.date)!); yearsByLabel.set(norm(claim.label), set); }
    const explicitConflict = assertions.some(assertion => assertion.conflict);
    const conflict = explicitConflict || [...yearsByLabel.values()].some(set => set.size > 1);
    return { id: category.id, label: category.label, types: [...category.types], claims, sourceCount: sources(claims), assertions, conflict, explicitConflict };
  }).filter(group => group.claims.length > 0);
}

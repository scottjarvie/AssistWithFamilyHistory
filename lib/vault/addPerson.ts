import { z } from "zod";

/** What the "Add a person" form sends. Only a name is required; nothing is guessed. */
export const AddPersonSchema = z.object({
  given: z.string().trim().max(100),
  surname: z.string().trim().max(100),
  living: z.enum(["living", "deceased", "unknown"]),
  birth: z.string().trim().max(80),
  death: z.string().trim().max(80),
});
export type AddPersonDraft = z.infer<typeof AddPersonSchema>;

export const RELATIONS = ["parent", "child", "partner"] as const;
/** How the new person is related to someone already in the tree. */
export type Relation = (typeof RELATIONS)[number];

const spaced = (value: string) => value.replace(/\s+/g, " ").trim();
const key = (value: string) => spaced(value).toLowerCase();
export const fullName = (name: { given: string; surname: string }) => spaced(`${name.given} ${name.surname}`);

/** The person's own words, plus the year when exactly one is written. */
export function writtenDate(text: string) {
  const original = spaced(text);
  if (!original) return undefined;
  const years = original.match(/\b(?:1\d{3}|20\d{2})\b/g);
  const year = years?.length === 1 ? Number(years[0]) : undefined;
  const approximate = /\b(?:about|abt|around|circa|ca|c|before|bef|after|aft|between|bet)\b|[~?]/i.test(original);
  return { original, ...(year ? { year } : {}), ...(approximate ? { approximate: true } : {}) };
}

/** Why a draft cannot be saved yet, or null. */
export function draftProblem(draft: AddPersonDraft): string | null {
  if (!draft.given && !draft.surname) return "Enter a first name, a last name, or both.";
  if (draft.living === "living" && draft.death) return "Clear the death date, or choose “No” for living.";
  const birth = writtenDate(draft.birth)?.year, death = writtenDate(draft.death)?.year;
  if (birth && death && death < birth) return "The death date is before the birth date.";
  return null;
}

export type TreePerson = { _id: string; routeId: string; displayName: string; birth?: { date?: { year?: number } } };
export type SamePerson = { name: string; href: string; birthYear?: number };
type PeoplePage = { page: TreePerson[]; nextCursor: string | null };

export const MAX_NAME_PAGES = 6;
export const MAX_NAME_READS = 12;

/**
 * People already in the tree that saving this draft would write over. The save
 * updates a same-name person whose birth year is missing or equal, so the form
 * must find them first and never change them without being asked. A same-name
 * person with a different birth year is someone else. Returns null when there
 * were too many similar names to check.
 */
export async function findSamePeople(
  draft: Pick<AddPersonDraft, "given" | "surname" | "birth">,
  readPage: (search: string, cursor: string | null) => Promise<PeoplePage>,
  readName: (personId: string) => Promise<{ given: string; surname: string } | null>,
): Promise<SamePerson[] | null> {
  const wanted = fullName(draft);
  const year = writtenDate(draft.birth)?.year;
  const similar: TreePerson[] = [];
  let cursor: string | null = null;
  for (let read = 0; ; read++) {
    if (read === MAX_NAME_PAGES) return null;
    const result: PeoplePage = await readPage(wanted, cursor);
    similar.push(...result.page.filter(person => ` ${key(person.displayName)} `.includes(` ${key(wanted)} `)));
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  const sameYear = similar.filter(person => !year || !person.birth?.date?.year || person.birth.date.year === year);
  // A title or "Jr." is stored beside the name, so "Dr John Doe" may still be this John Doe.
  const unclear = sameYear.filter(person => key(person.displayName) !== key(wanted));
  if (unclear.length > MAX_NAME_READS) return null;
  const others = new Set((await Promise.all(unclear.map(async person => {
    const name = await readName(person._id);
    return name && (key(name.given) !== key(draft.given) || key(name.surname) !== key(draft.surname)) ? person._id : null;
  }))).filter(id => id !== null));
  return sameYear.filter(person => !others.has(person._id)).map(person => ({
    name: person.displayName,
    href: `/app/people/${encodeURIComponent(person.routeId)}`,
    ...(person.birth?.date?.year ? { birthYear: person.birth.date.year } : {}),
  }));
}

/** Parent first, child second: the order every family link is stored in. */
export function relationshipEnds(personId: string, relation: Relation, relatedId: string) {
  if (relation === "partner") return { type: "Couple" as const, person1: personId, person2: relatedId };
  const [person1, person2] = relation === "parent" ? [personId, relatedId] : [relatedId, personId];
  return { type: "ParentChild" as const, childRelationType: "Unknown" as const, person1, person2 };
}

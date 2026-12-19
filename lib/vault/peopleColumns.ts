import { deceasedDateUnknownLabel, lifespanLabel } from "@/lib/vault/lifespan";
import type { PeopleCollectionRow } from "@/lib/vault/peopleCollection";

/**
 * Fields a People row may carry beyond today's stored list summary. Every one is optional:
 * the columns that need them stay out of the table (and the Options drawer) until a row has them.
 * The backend handoff that fills them is described in docs/planning/people-columns.md.
 */
export type PeopleRowEnrichment = {
  fsId?: string;
  birth?: { date?: { year?: number; original?: string }; place?: string };
  death?: { date?: { year?: number; original?: string; recorded?: true }; place?: string };
  /** Relation to the home person, e.g. {generation: 4, label: "2× great-grandmother"}. */
  relation?: { generation: number; label: string };
  facts?: { claims?: number; events?: number; places?: number };
  proofLevel?: string;
  updatedAt?: number;
  /**
   * The person's reviewed portrait photo, by media id. It is loaded through the session-checked
   * `/api/media/[id]/file` route, so no signed storage URL ever reaches the browser.
   */
  portrait?: { mediaId: string; alt?: string };
};

/** Same-origin, owner-checked thumbnail address for a portrait. */
export function portraitSrc(portrait?: { mediaId: string }) {
  return portrait?.mediaId ? `/api/media/${encodeURIComponent(portrait.mediaId)}/file?rendition=tiny` : null;
}
export type PeopleRow = PeopleCollectionRow & PeopleRowEnrichment;

const YEAR = /\b(1[0-9]{3}|20[0-9]{2})\b/;
/** The year in saved date text such as "14 September 1823" or "abt. 1831". */
export function yearFromText(text?: string): number | undefined {
  const match = text?.match(YEAR);
  return match ? Number(match[1]) : undefined;
}
const birthYear = (row: PeopleRow) => row.birth?.date?.year ?? yearFromText(row.birth?.date?.original);
const deathYear = (row: PeopleRow) => row.death?.date?.year ?? yearFromText(row.death?.date?.original);
const deathRecorded = (row: PeopleRow) => Boolean(row.death?.date?.recorded || row.death?.date?.original?.trim());
const knownDeceased = (row: PeopleRow) => row.living === false && !row.livingStatusUnknown;

/** Table lifespan: years (stored, or read from the saved date text), then the saved text itself, and
 * "Dates unknown" only when nothing at all is stored. */
export function lifespanText(row: PeopleRow): string {
  const birth = birthYear(row), death = deathYear(row);
  if (knownDeceased(row) && !death && !deathRecorded(row)) return deceasedDateUnknownLabel(birth);
  if (birth || death) return `${birth ?? "?"}–${death ?? (row.living ? "" : "?")}`;
  const born = row.birth?.date?.original?.trim(), died = row.death?.date?.original?.trim();
  if (born || died) {
    const label = lifespanLabel(born, died, row.living, row.livingStatusUnknown);
    // Saved text with no year in it ("before the war") is still shown rather than "?".
    return /\d/.test(label) ? label : `${born || "?"} – ${died || (row.living ? "living" : "?")}`;
  }
  return "Dates unknown";
}
/** Phone list lifespan: short, or nothing when there is nothing to say. */
export function compactLifespan(row: PeopleRow): string | null {
  const birth = birthYear(row), death = deathYear(row);
  if (birth && death) return `${birth}–${death}`;
  if (knownDeceased(row) && !death) return deathRecorded(row) ? birth ? `born ${birth}` : null : deceasedDateUnknownLabel(birth);
  return birth ? `born ${birth}` : death ? `died ${death}` : null;
}
export const lifespanSortValue = (row: PeopleRow) => birthYear(row) || 0;

/** "Bettiscombe, Dorset, England" → "Bettiscombe, Dorset": the two parts a genealogist scans for. */
export function shortPlace(place?: string): string | undefined {
  const parts = place?.split(",").map(part => part.trim()).filter(Boolean) ?? [];
  return parts.length ? parts.slice(0, 2).join(", ") : undefined;
}
export function placesText(row: PeopleRow): string | null {
  const born = shortPlace(row.birth?.place), died = shortPlace(row.death?.place);
  if (!born && !died) return null;
  if (born && died) return born === died ? born : `${born} → ${died}`;
  return born ? `b. ${born}` : `d. ${died}`;
}
export const hasPlaces = (row: PeopleRow) => Boolean(row.birth?.place?.trim() || row.death?.place?.trim());

/** The FamilySearch ID: sent explicitly, or the route id when it is not the record's own id. */
export function familySearchId(row: PeopleRow): string | undefined {
  if (row.fsId?.trim()) return row.fsId.trim();
  return row.routeId && row.routeId !== row._id ? row.routeId : undefined;
}

/** The research states in order, for the label and the 5-step bar. */
export const RESEARCH_STATES = [["not_started", "Not started"], ["basic", "Basic"], ["in_progress", "In progress"], ["thorough", "Thorough"], ["complete", "Complete"]] as const;
export const researchStep = (status: string) => RESEARCH_STATES.findIndex(([value]) => value === status);
export const researchLabel = (status: string) => RESEARCH_STATES.find(([value]) => value === status)?.[1] ?? status.replace(/_/g, " ");

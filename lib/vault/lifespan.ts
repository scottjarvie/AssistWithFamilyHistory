/**
 * The lifespan line under a person's name, built from dates exactly as they
 * were recorded. A genealogy date often carries a qualifier ("ABT 1888",
 * "BEF 1900", "BET 1880 AND 1885"); dropping it would present an estimate as
 * an exact year, so the qualifier is kept in plain words.
 */

const YEAR = /(?<!\d)(\d{3,4})(?!\d)/g;

const QUALIFIERS: [RegExp, string][] = [
  [/\b(?:bef|before)\b\.?/i, "before"],
  [/\b(?:aft|after)\b\.?/i, "after"],
  [/\b(?:abt|about|circa|ca|approx|approximately)\b\.?|\bc\.?\s?(?=\d{3,4}\b)|~/i, "about"],
  [/\b(?:est|estimated)\b\.?/i, "estimated"],
  [/\b(?:cal|calc|calculated)\b\.?/i, "calculated"],
];

/** "about 1888", "between 1880 and 1885", "1888"; undefined when no year was recorded. */
export function qualifiedYear(value?: string | null): string | undefined {
  if (!value) return undefined;
  const years = [...value.matchAll(YEAR)].map((match) => match[1]);
  if (!years.length) return undefined;
  const first = years[0];
  const last = years[years.length - 1];

  if (/\b(?:bet|between)\b/i.test(value) || (first !== last && /\d\s*[-–—]\s*\d/.test(value))) {
    return first === last ? first : `between ${first} and ${last}`;
  }
  const from = /\bfrom\b/i.test(value);
  const to = /\bto\b/i.test(value);
  if (to && first !== last) return `from ${first} to ${last}`;
  if (from) return `from ${first}`;
  if (to) return `to ${last}`;

  for (const [pattern, word] of QUALIFIERS) if (pattern.test(value)) return `${word} ${first}`;
  return first;
}

/**
 * "1852–1921" when both ends are exact years. A qualified or ranged end is
 * spelled out and the dash gets room ("about 1888 – before 1921").
 */
export function deceasedDateUnknownLabel(birth?: string | number | null) {
  return birth ? `${birth} · deceased, date unknown` : "Deceased, date unknown";
}

export function lifespanLabel(birth?: string | null, death?: string | null, living?: boolean, livingStatusUnknown?: boolean): string {
  const year = qualifiedYear(birth);
  if (living === false && !livingStatusUnknown && !death?.trim()) return deceasedDateUnknownLabel(year);
  const start = year ?? "?";
  const end = living && !livingStatusUnknown ? "living" : qualifiedYear(death) ?? "?";
  const exact = (part: string) => /^(?:\d{3,4}|\?|living)$/.test(part);
  return exact(start) && exact(end) ? `${start}–${end}` : `${start} – ${end}`;
}

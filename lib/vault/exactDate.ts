const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

const UNCERTAIN = /\b(abt|about|approx|approximately|bef|before|aft|after|est|estimated|cal|calculated|bet|between|and|from|to|circa|ca|or|int|interpreted)\b|[~?<>]|\bc\.\s/i;

export function validDay(year: number, month: number, day: number): boolean {
  if (year < 1000 || year > 2200 || month < 1 || month > 12 || day < 1) return false;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last;
}

/** Parse an exact recorded day ("12 Mar 1850", "March 12, 1850", "1850-03-12"). Anything less precise returns null. */
export function parseExactDate(text: string | null | undefined): { year: number; month: number; day: number } | null {
  const value = text?.trim();
  if (!value || value.length > 60 || UNCERTAIN.test(value)) return null;
  let year: number, month: number | undefined, day: number;
  let match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else if ((match = value.match(/^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/))) {
    day = Number(match[1]);
    month = MONTHS[match[2].toLowerCase()];
    year = Number(match[3]);
  } else if ((match = value.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
    month = MONTHS[match[1].toLowerCase()];
    day = Number(match[2]);
    year = Number(match[3]);
  } else {
    return null;
  }
  if (!month || !validDay(year, month, day)) return null;
  return { year, month, day };
}

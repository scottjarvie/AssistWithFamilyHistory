import { parseExactDate } from "./exactDate";

type GenealogyDate = { original: string; year?: number; month?: number; day?: number; formal?: string; approximate?: boolean };
const pad = (n: number) => String(n).padStart(2,"0");

/** Only infer a single calendar value. Preserve ranges, conflicting components and verbatim text. */
export function fillDate(date: GenealogyDate): GenealogyDate {
  const text = date.original.trim();
  const qualifier = /^(about|abt|circa|ca|est|cal|bef|aft)\.?\s+/i.exec(text);
  const value = text.slice(qualifier?.[0].length ?? 0);
  const exact = parseExactDate(value);
  const partial = /^(\d{3,4})(?:-(\d{2}))?$/.exec(value);
  const named = /^[a-z]+\.?\s+\d{4}$/i.test(value) ? parseExactDate("1 " + value) : null;
  const year = exact?.year ?? named?.year ?? Number(partial?.[1]);
  const month = exact?.month ?? named?.month ?? (partial?.[2] ? Number(partial[2]) : undefined);
  const day = exact?.day;
  if (!year || (month !== undefined && (month < 1 || month > 12))) return date;
  const approximate = Boolean(qualifier || date.approximate);
  const stamp = "+" + String(year).padStart(4,"0") + (month ? "-" + pad(month) : "") + (day ? "-" + pad(day) : "");
  const prefix = qualifier?.[1].toLowerCase();
  const formal = prefix === "bef" ? "/" + stamp : prefix === "aft" ? stamp + "/" : (approximate ? "A" : "") + stamp;
  if ((date.year !== undefined && date.year !== year) || (date.month !== undefined && date.month !== month) ||
      (date.day !== undefined && date.day !== day) || (date.formal !== undefined && date.formal !== formal) ||
      (approximate && date.approximate === false)) return date;
  if (date.year === year && date.month === month && date.day === day && date.formal === formal &&
      (!approximate || date.approximate)) return date;
  return {...date, year, ...(month && {month}), ...(day && {day}), formal, ...(approximate && {approximate:true})};
}

export function fillVital<T extends {date?: GenealogyDate} | undefined>(fact: T): T {
  if (!fact?.date) return fact;
  const date = fillDate(fact.date);
  return date === fact.date ? fact : {...fact, date};
}

export function sourceTypeHint(title?: string, type?: string) {
  return type !== "church_record" && /\bparish registers?\b/i.test(title ?? "") ? "church_record" : undefined;
}

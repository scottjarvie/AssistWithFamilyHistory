import type { ResearchLogRow } from "@/lib/vault/collectionRows";
import { isValidTimestampMs, safeFormatTimestamp } from "@/lib/timestamps";
import { activityAuthorLabel, activityIsAi, activityKindLabel } from "./presentation";
import { periodStart, type Grain } from "./periods";

export const activitySorts = ["Newest", "Oldest", "Kind"] as const;
export type ActivitySort = (typeof activitySorts)[number];

export function activityRows(entries: ResearchLogRow[], filters: {
  author: string;
  query: string;
  sort: ActivitySort;
  kind?: string;
  start?: number;
  end?: number;
}) {
  const { author, query, sort, kind, start = -Infinity, end = Infinity } = filters;
  const needle = query.trim().toLowerCase();
  return entries.filter(entry => {
    if (entry.updatedAt < start || entry.updatedAt > end || (kind && kind !== entry.kind)) return false;
    if (author === "you" && entry.authorKind !== "user") return false;
    if (author === "ai" && !activityIsAi(entry.authorKind)) return false;
    return !needle || [entry.summary, entry.person?.name, entry.modelHint, activityKindLabel(entry.kind),
      activityAuthorLabel(entry.authorKind)].some(value => value?.toLowerCase().includes(needle));
  }).sort((a, b) => {
    if (sort === "Kind") {
      const byKind = activityKindLabel(a.kind).localeCompare(activityKindLabel(b.kind), "en");
      if (byKind) return byKind;
    }
    return (sort === "Oldest" ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id);
  });
}

const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const fullMonth = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export function periodLabel(start: number, grain: Grain) {
  if (!isValidTimestampMs(start)) return "Not recorded";
  if (grain === "Year") return String(new Date(start).getUTCFullYear());
  if (grain === "Month") return safeFormatTimestamp(start, fullMonth);
  if (grain === "Week") return `${safeFormatTimestamp(start, fullDate)} – ${safeFormatTimestamp(periodStart(start, grain, 1) - 1, fullDate)}`;
  return safeFormatTimestamp(start, fullDate);
}

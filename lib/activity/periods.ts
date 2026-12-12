export const grains = ["Day", "Week", "Month", "Year"] as const;
export type Grain = (typeof grains)[number];

/** UTC calendar periods, with Monday as the start of each week. */
export function periodStart(timestamp: number, grain: Grain, offset = 0) {
  const date = new Date(timestamp),
    year = date.getUTCFullYear(),
    month = date.getUTCMonth(),
    day = date.getUTCDate();
  if (grain === "Year") return Date.UTC(year + offset, 0, 1);
  if (grain === "Month") return Date.UTC(year, month + offset, 1);
  if (grain === "Week") return Date.UTC(year, month, day - ((date.getUTCDay() + 6) % 7) + offset * 7);
  return Date.UTC(year, month, day + offset);
}

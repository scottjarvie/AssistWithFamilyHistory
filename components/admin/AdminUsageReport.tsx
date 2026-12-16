"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { isValidTimestampMs, safeIsoDate } from "@/lib/timestamps";
import { AdminUsageView } from "./commandCenter/AdminCommandCenter";
import type { AdminUsageData, AdminUsagePeriod } from "./commandCenter/contract";

function usageWindow(data: AdminUsageData, days: number): AdminUsageData {
  const start = isValidTimestampMs(data.generatedAt)
    ? safeIsoDate(data.generatedAt - (days - 1) * 86_400_000)
    : null;
  if (!start) return data;
  const daily = data.daily
    .map((series) => ({ ...series, points: series.points.filter(({ day }) => day >= start) }))
    .filter(({ points }) => points.length > 0);
  return { ...data, daily };
}

export function AdminUsageReport({ data, measured }: {
  data: AdminUsageData;
  measured: { storage: boolean; week: boolean; month: boolean };
}) {
  const router = useRouter();
  const [period, setPeriod] = useState<AdminUsagePeriod>("30d");
  const month = usageWindow(data, 30);
  const hasOlderDays = data.daily.some((series) =>
    series.points.length > (month.daily.find((entry) => entry.metric === series.metric)?.points.length ?? 0),
  );
  const dataByPeriod = { "7d": usageWindow(data, 7), "30d": month, ...(hasOlderDays ? { year: data } : {}) };
  const selected = period === "7d" || (period === "year" && hasOlderDays) ? period : "30d";

  return (
    <div className="family-history-admin-usage" data-storage={measured.storage} data-week={measured.week} data-month={measured.month}>
      <AdminUsageView data={month} dataByPeriod={dataByPeriod} period={selected}
        onPeriodChange={setPeriod} onRefresh={() => router.refresh()} />
      <p className="acc-footnote">
        The selector changes the daily charts. Figures above them use the latest available snapshots.
        Charts show recorded UTC days. Daily figures are kept for up to 365 days.
        {(!measured.week || !measured.month) && " Record comparisons appear when the earlier snapshot is available."}
        {!measured.storage && " Site storage totals appear when a complete storage snapshot is available."}
      </p>
    </div>
  );
}

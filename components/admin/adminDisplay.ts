/**
 * Family History's display-only touches on the shared Admin Command Center data:
 * plain words for config names, "no quota" for the unlimited sentinel, and "—"
 * for rates with nothing to measure. No data is fetched or changed here.
 */
import type {
  AdminAiData,
  AdminDeployment,
  AdminRosterSummary,
  AdminUptimeCheck,
  AdminUsageData,
} from "./commandCenter/contract";

/** Where an admin role comes from, in words an operator reads without the config file open. */
const ROSTER_SOURCE_WORDS: Readonly<Record<string, string>> = {
  TRUST_BOUNDARY_SUPER_ADMIN_IDS: "Backend admin list",
  ADMIN_USER_IDS: "Site admin list",
};

/** "Account user_…aUZr" → "Account ending aUZr"; anything else is kept. */
export function friendlyAccountLabel(label: string): string {
  const match = /^Account [A-Za-z]{2,}_?…([A-Za-z0-9]{2,})$/.exec(label.trim());
  return match ? `Account ending ${match[1]}` : label;
}

export function friendlyRoster<T extends AdminRosterSummary | null | undefined>(roster: T): T {
  if (!roster) return roster;
  return {
    ...roster,
    admins: roster.admins.map((admin) => ({
      ...admin,
      label: friendlyAccountLabel(admin.label),
      ...(admin.source
        ? { source: admin.source.split(" · ").map((part) => ROSTER_SOURCE_WORDS[part.trim()] ?? part).join(" · ") }
        : {}),
    })),
  };
}

/**
 * Allowances at or above this are the "unlimited" sentinel (Number.MAX_SAFE_INTEGER bytes, shown
 * as "9 PB"), not a real cap. No real plan comes near a petabyte per account.
 */
const UNLIMITED_BYTES = 1e15;

export const isRealQuota = (bytes: number | null | undefined): bytes is number =>
  typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0 && bytes < UNLIMITED_BYTES;

/** Top accounts read "1.1 GB stored, no quota" like the site total when the allowance is unlimited. */
export function withRealQuotas(data: AdminUsageData): AdminUsageData {
  return {
    ...data,
    storage: { ...data.storage, quotaBytes: isRealQuota(data.storage.quotaBytes) ? data.storage.quotaBytes : null },
    topAccounts: data.topAccounts.map((account) => ({
      ...account,
      label: friendlyAccountLabel(account.label),
      quotaBytes: isRealQuota(account.quotaBytes) ? account.quotaBytes : null,
    })),
  };
}

/** The Users drawer reads "1.1 GB stored, no quota" for an unlimited allowance, not "of 9 PB". */
export function withRealUserQuotas<T extends { quotaBytes: number | null }>(users: readonly T[]): T[] {
  return users.map((user) => ({ ...user, quotaBytes: isRealQuota(user.quotaBytes) ? user.quotaBytes : null }));
}

/** With no calls in the week a rate has nothing to measure: the kit shows "—", not "0%". */
export function withMeasuredRates<T extends Pick<AdminAiData, "totals">>(data: T): T {
  if (data.totals.calls7d > 0) return data;
  return { ...data, totals: { ...data.totals, errorRate7d: Number.NaN, refusalRate7d: Number.NaN } };
}

/** What the Health page needs to say about the deploy card and the /mcp probe. */
export function healthNotes(deployment: AdminDeployment, uptime: readonly AdminUptimeCheck[]) {
  const commitShort = deployment.commit ? deployment.commit.slice(0, 7) : null;
  const mcp = uptime.find((check) => check.path === "/mcp");
  return {
    deployedKnown: typeof deployment.deployedAt === "number" && Number.isFinite(deployment.deployedAt),
    versionRepeatsCommit: Boolean(deployment.version && commitShort && deployment.version === commitShort),
    /** /mcp takes POST from AI apps; a plain GET answers 401 or 405, which still proves it is serving. */
    mcpRefusesGet: Boolean(mcp?.ok && (mcp.status === 401 || mcp.status === 405)),
    mcpStatus: mcp?.status ?? null,
  };
}

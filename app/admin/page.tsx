import { api } from "@/convex/_generated/api";
import { FamilyHistoryAdminOverview } from "@/components/admin/AdminChrome";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { evaluateAdminRoster, type AdminRosterEntry } from "@/components/admin/commandCenter/contract";
import { adminQuery } from "@/lib/admin/server";
import { adminUserIds } from "@/lib/auth/admin";
import { maskAccountId } from "@/lib/admin/mask";

export const dynamic = "force-dynamic";

/**
 * The overview. "Admins on this site" is read-only: it lists the Convex admin
 * allowlist and the website's ADMIN_USER_IDS, masked, and never changes them.
 */
export default async function AdminOverviewPage() {
  const data = await adminQuery(api.adminCommandCenter.overview);
  if (!data) return <AdminUnavailable />;
  const entries = new Map<string, AdminRosterEntry>(data.roster.admins.map((entry) => [entry.id, entry]));
  for (const id of adminUserIds()) {
    const masked = maskAccountId(id);
    const existing = entries.get(masked);
    entries.set(masked, existing
      ? { ...existing, source: "TRUST_BOUNDARY_SUPER_ADMIN_IDS and ADMIN_USER_IDS" }
      : { id: masked, label: `Account ${masked}`, source: "ADMIN_USER_IDS", since: null });
  }
  return <FamilyHistoryAdminOverview data={{ ...data, roster: evaluateAdminRoster([...entries.values()]) }} />;
}

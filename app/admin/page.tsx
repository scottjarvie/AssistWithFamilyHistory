import { api } from "@/convex/_generated/api";
import { FamilyHistoryAdminOverview } from "@/components/admin/AdminChrome";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { loadAdminRoster } from "@/lib/admin/roster";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

export default async function AdminOverviewPage() {
  const [data, rosterIds] = await Promise.all([
    adminQuery(api.adminCommandCenter.overview),
    adminQuery(api.adminCommandCenter.rosterAccountIds),
  ]);
  if (!data) return <AdminUnavailable />;
  const roster = rosterIds ? await loadAdminRoster(rosterIds) : data.roster;
  return <FamilyHistoryAdminOverview data={{ ...data, roster }} />;
}

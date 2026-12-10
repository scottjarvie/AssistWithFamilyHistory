import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminUsageView } from "@/components/admin/commandCenter/AdminCommandCenter";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

export default async function AdminUsagePage() {
  const data = await adminQuery(api.adminCommandCenter.usage);
  if (!data) return <AdminUnavailable />;
  return <AdminUsageView data={data} now={data.generatedAt} />;
}

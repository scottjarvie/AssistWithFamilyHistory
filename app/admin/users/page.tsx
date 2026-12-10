import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminUsersView } from "@/components/admin/commandCenter/AdminCommandCenter";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

/** Accounts: metadata and counts only, never anything a person wrote or uploaded. */
export default async function AdminUsersPage() {
  const data = await adminQuery(api.adminCommandCenter.users);
  if (!data) return <AdminUnavailable />;
  return <AdminUsersView users={data.users} now={data.generatedAt} generatedAt={data.generatedAt} />;
}

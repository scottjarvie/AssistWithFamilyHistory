import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminUsersReport } from "@/components/admin/AdminUsersReport";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

/** Accounts: metadata and counts only, never anything a person wrote or uploaded. */
export default async function AdminUsersPage() {
  const data = await adminQuery(api.adminCommandCenter.users);
  if (!data) return <AdminUnavailable />;
  return <AdminUsersReport users={data.users} generatedAt={data.generatedAt} />;
}

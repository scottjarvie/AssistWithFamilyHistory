import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminAiView } from "@/components/admin/commandCenter/AdminCommandCenter";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

/** MCP calls, clients, masked keys and grants, imports. */
export default async function AdminAiPage() {
  const data = await adminQuery(api.adminCommandCenter.ai);
  if (!data) return <AdminUnavailable />;
  return <AdminAiView data={data} now={data.generatedAt} />;
}

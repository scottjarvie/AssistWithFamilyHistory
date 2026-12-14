import { clerkClient } from "@clerk/nextjs/server";
import { evaluateAdminRoster, type AdminRosterEntry } from "@/components/admin/commandCenter/contract";
import { adminUserIds } from "@/lib/auth/admin";
import { maskAccountId } from "./mask";

async function verifiedPrimaryEmails(ids: readonly string[]): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  if (!ids.length) return emails;
  try {
    const clerk = await clerkClient();
    // Clerk caps this endpoint at 100 users per request.
    for (let start = 0; start < ids.length; start += 100) {
      const userId = ids.slice(start, start + 100);
      const { data } = await clerk.users.getUserList({ userId, limit: userId.length });
      for (const user of data) {
        const primary = user.primaryEmailAddress;
        if (primary?.verification?.status === "verified") emails.set(user.id, primary.emailAddress);
      }
    }
  } catch {
    // The configured IDs remain sufficient to render a roster if Clerk is unavailable.
  }
  return emails;
}

/** Only masked labels and the deduplicated roster leave the server. */
export async function loadAdminRoster(convexIds: readonly string[]) {
  const siteIds = adminUserIds();
  const emails = await verifiedPrimaryEmails([...new Set([...convexIds, ...siteIds])]);
  const entries = (ids: readonly string[], source: string): AdminRosterEntry[] => ids.map((id) => ({
    id, label: `Account ${maskAccountId(id)}`, email: emails.get(id), source,
  }));
  const roster = evaluateAdminRoster([
    ...entries(convexIds, "TRUST_BOUNDARY_SUPER_ADMIN_IDS"),
    ...entries(siteIds, "ADMIN_USER_IDS"),
  ]);
  return { ...roster, admins: roster.admins.map((entry, index) => ({ ...entry, id: `${maskAccountId(entry.id)}-${index}` })) };
}

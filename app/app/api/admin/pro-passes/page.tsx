/**
 * /app/api/admin/pro-passes — give friends and testers complimentary Pro.
 *
 * Same operator gate as the Admin page (ADMIN_USER_IDS), and Convex checks its
 * control-plane admin list again on every read and change. No billing here:
 * a pass is Pro storage for a set time, one year by default, and when it ends
 * the person keeps everything they made.
 */
import type { Metadata } from "next";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { FriendProPasses } from "@/components/v2/admin/FriendProPasses";
import { SafeLink } from "@/components/layout/SafeLink";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import { isAdminUser } from "@/lib/auth/admin";
import { createPageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createPageMetadata({
  title: "Friend and tester Pro passes",
  description: "Give friends and testers a complimentary year of Pro.",
  path: "/app/api/admin/pro-passes",
});

export default async function AdminProPassesPage() {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("Pro passes", "Pro passes need the canonical vault backend.");
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  let authorized = false;
  try {
    const { userId } = await getVaultAccessContext();
    authorized = isAdminUser(userId);
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="max-w-2xl p-6 sm:p-8">
        <Card className="border-stone-200">
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-700" />
              <CardTitle>Operator access required</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="text-sm leading-6 text-muted-foreground">
            Pro passes are managed by operators only.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-4 p-4 sm:p-8">
      <SafeLink href="/app/api/admin" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Admin
      </SafeLink>
      <h1 className="text-2xl font-semibold text-foreground">Friend and tester Pro passes</h1>
      <FriendProPasses />
    </div>
  );
}

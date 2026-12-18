import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminSiteStoryView } from "@/components/admin/commandCenter/AdminCommandCenter";
import { adminQuery } from "@/lib/admin/server";
import siteStory from "@/lib/admin/siteStory.json";

export const dynamic = "force-dynamic";

/**
 * The Site Story: the build-time story (lib/admin/siteStory.json, written by
 * assistwithlife scripts/generate-site-story.mjs) plus Family History's live
 * numbers from counters and rollups.
 */
export default async function AdminSitePage() {
  const data = await adminQuery(api.adminCommandCenter.siteNumbers);
  if (!data) return <AdminUnavailable />;
  return (
    <div className="family-history-admin-site">
      <AdminSiteStoryView story={siteStory} extras={data.extras} toolCalls={data.toolCalls} now={data.generatedAt} />
      <p className="acc-footnote family-history-admin-note">
        The number beside each MCP tool is its AI calls in the last 30 days; busier tools are drawn larger.
        &ldquo;Unbuilt-feature promises&rdquo; checks that no page says a feature is coming that isn&apos;t built yet.
      </p>
    </div>
  );
}

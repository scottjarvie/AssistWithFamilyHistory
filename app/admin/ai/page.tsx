import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminAiView, AdminEmpty, AdminSection } from "@/components/admin/commandCenter/AdminCommandCenter";
import { formatCompactNumber } from "@/components/admin/commandCenter/contract";
import { adminQuery } from "@/lib/admin/server";
import { withMeasuredRates } from "@/components/admin/adminDisplay";

export const dynamic = "force-dynamic";

export default async function AdminAiPage() {
  const data = await adminQuery(api.adminCommandCenter.ai);
  if (!data) return <AdminUnavailable />;
  const { reportedModels, modelActivityLimit, ...activity } = data;

  return (
    <>
      <div className="family-history-admin-ai" data-no-calls={activity.totals.calls7d === 0}>
        <AdminAiView data={withMeasuredRates(activity)} now={activity.generatedAt} />
      </div>
      <AdminSection title="AI models reported by clients">
        {reportedModels.length ? (
          <table className="acc-table acc-table-compact">
            <thead><tr><th scope="col">Self-reported model</th><th scope="col" className="acc-num">Reports</th></tr></thead>
            <tbody>
              {reportedModels.map(({ label, reports }) => (
                <tr key={label}>
                  <td data-label="Self-reported model">{label}</td>
                  <td data-label="Reports" className="acc-num">{formatCompactNumber(reports)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <AdminEmpty>No model labels were reported in the sampled activity.</AdminEmpty>}
        <p className="acc-footnote">
          Clients supply these labels. Up to 20 models from the latest {modelActivityLimit} activity entries in the past 7 days are shown.
        </p>
      </AdminSection>
    </>
  );
}

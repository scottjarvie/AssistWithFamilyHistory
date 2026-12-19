import { AdminHealthView } from "./commandCenter/AdminCommandCenter";
import type { AdminHealthData } from "./commandCenter/contract";
import { healthNotes } from "./adminDisplay";

/**
 * The shared Health view with Family History's plain words: one short commit instead of a
 * repeated Version, no "Deployed: Never" when the time simply isn't recorded, and why /mcp
 * answers 405 to the probe's GET. The rows are hidden by family-history-admin.css from these flags.
 */
export function AdminHealthReport({ data, now }: { data: AdminHealthData; now?: number }) {
  const notes = healthNotes(data.deployment, data.uptime);
  return (
    <div className="family-history-admin-health" data-deployed-known={notes.deployedKnown}
      data-version-repeats={notes.versionRepeatsCommit} data-mcp-refuses-get={notes.mcpRefusesGet}>
      <AdminHealthView data={data} now={now} />
      <ul className="acc-footnote family-history-admin-note">
        {notes.deployedKnown ? null : (
          <li>
            Deploy time isn&apos;t recorded on this site yet.
            {data.deployment.commit && " The commit on the Deployment card is the code that is live now."}
          </li>
        )}
        {notes.mcpRefusesGet ? (
          <li>
            Uptime: <code>/mcp</code> answering 405 is the expected reply to the probe. The route answered; GET is
            refused because the endpoint takes POST. This does not test a POST.
          </li>
        ) : null}
      </ul>
    </div>
  );
}

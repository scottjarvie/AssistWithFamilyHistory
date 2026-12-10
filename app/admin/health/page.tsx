import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminHealthView } from "@/components/admin/commandCenter/AdminCommandCenter";
import type { AdminDeployment } from "@/components/admin/commandCenter/contract";
import { adminQuery } from "@/lib/admin/server";
import { checkAdminUptime } from "@/lib/admin/uptime";

export const dynamic = "force-dynamic";

/**
 * Errors, jobs, crons, rate limits, deployment and uptime. The uptime checks
 * run only after the guarded Convex health query has proved the caller is the
 * admin, so nobody else can make this page fetch anything.
 */
export default async function AdminHealthPage() {
  const data = await adminQuery(api.adminCommandCenter.health);
  if (!data) return <AdminUnavailable />;
  const uptime = await checkAdminUptime();
  const sha = process.env.VERCEL_GIT_COMMIT_SHA ?? null;
  const owner = process.env.VERCEL_GIT_REPO_OWNER;
  const slug = process.env.VERCEL_GIT_REPO_SLUG;
  const deployment: AdminDeployment = {
    ...data.deployment,
    environment: process.env.VERCEL_ENV ?? "local",
    version: sha ? sha.slice(0, 7) : null,
    commit: sha,
    commitUrl: sha && owner && slug ? `https://github.com/${owner}/${slug}/commit/${sha}` : null,
    state: sha ? "ready" : data.deployment.state,
  };
  const { signals: _signals, ...health } = data;
  void _signals;
  return <AdminHealthView data={{ ...health, deployment, uptime }} now={data.generatedAt} />;
}

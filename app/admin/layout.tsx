/**
 * /admin: the Admin Command Center (shared kit, read-only).
 *
 * The server asks Convex `adminCommandCenter.viewerStatus` before anything
 * renders. Signed out, signed in but not admin, a deleted admin account, or a
 * failed check all get the same plain "Not available", with no admin data and
 * no flash. Every page's data comes from guarded Convex queries too, so the
 * gate here is not the only lock. Nothing under /admin changes who is admin,
 * grants Pro (except the existing Pro Pass card, unchanged) or touches billing.
 */
import type { Metadata } from "next";
import "@/components/admin/commandCenter/admin-command-center.css";
import "./family-history-admin.css";
import { api } from "@/convex/_generated/api";
import { AdminChrome } from "@/components/admin/AdminChrome";
import { evaluateHealthLights } from "@/components/admin/commandCenter/contract";
import { adminQuery, getAdminViewerStatus } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const isAdmin = await getAdminViewerStatus();
  if (!isAdmin) return <AdminChrome status="denied" lights={[]} />;
  const shell = await adminQuery(api.adminCommandCenter.shell);
  if (!shell) return <AdminChrome status="denied" lights={[]} />;
  const deployed = Boolean(process.env.VERCEL_GIT_COMMIT_SHA);
  const lights = evaluateHealthLights({
    ...shell.signals,
    deploy: deployed ? { state: "ready", version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null } : shell.signals.deploy,
  });
  return <AdminChrome status="admin" lights={lights}>{children}</AdminChrome>;
}

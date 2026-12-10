"use client";
/**
 * The Family History frame around the shared Admin Command Center views
 * (components/admin/commandCenter/, synced from assistwithlife; never edited
 * here). The server decides `status` from Convex's admin check before anything
 * renders, so a signed-out or non-admin visitor sees only "Not available".
 */
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SafeLink } from "@/components/layout/SafeLink";
import {
  AdminGate,
  AdminOverviewView,
  AdminShell,
  type AdminLinkProps,
} from "@/components/admin/commandCenter/AdminCommandCenter";
import {
  adminRouteForPath,
  type AdminExtraTab,
  type AdminHealthLight,
  type AdminOverviewData,
} from "@/components/admin/commandCenter/contract";

export const FAMILY_HISTORY_ADMIN_SITE = { name: "Assist With Family History", accent: "#c08a3e" } as const;

/** Family History's own tab after the seven standard ones: the bridge to the existing API Operator page. */
export const FAMILY_HISTORY_ADMIN_TABS: readonly AdminExtraTab[] = [{ key: "apiOperator", path: "/admin/api", label: "API Operator" }];

export function AdminLink({ href, children, ...rest }: AdminLinkProps) {
  return <SafeLink href={href} {...rest}>{children}</SafeLink>;
}

export function AdminChrome({ status, lights, children }: { status: "admin" | "denied"; lights: readonly AdminHealthLight[]; children?: ReactNode }) {
  const pathname = usePathname();
  const extra = FAMILY_HISTORY_ADMIN_TABS.find((tab) => pathname === tab.path || pathname?.startsWith(`${tab.path}/`));
  const active = extra?.key ?? adminRouteForPath(pathname) ?? "overview";
  return (
    <AdminGate status={status} LinkComponent={AdminLink}>
      <AdminShell site={FAMILY_HISTORY_ADMIN_SITE} active={active} lights={lights} extraTabs={FAMILY_HISTORY_ADMIN_TABS} LinkComponent={AdminLink}>
        {children}
      </AdminShell>
    </AdminGate>
  );
}

/** The overview with Family History's link component (component props cannot cross from a server page). */
export function FamilyHistoryAdminOverview({ data }: { data: AdminOverviewData }) {
  return <AdminOverviewView data={data} LinkComponent={AdminLink} />;
}

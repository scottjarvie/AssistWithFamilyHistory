import { AdminPageHeader, AdminSection } from "@/components/admin/commandCenter/AdminCommandCenter";
import { AdminLink } from "@/components/admin/AdminChrome";

export const dynamic = "force-dynamic";

/** Bridge to the existing operator page, which keeps its own gate and every tool it had. */
export default function AdminApiOperatorPage() {
  return (
    <>
      <AdminPageHeader title="API Operator" description="Key oversight, stale-key flags, suspend and revoke, and upload limits live on the existing operator page." />
      <AdminSection title="Open the operator page">
        <p>
          <AdminLink href="/app/api/admin">Admin API operator page</AdminLink>
          {" · "}
          <AdminLink href="/app/api/admin/pro-passes">Pro passes (original page)</AdminLink>
        </p>
      </AdminSection>
    </>
  );
}

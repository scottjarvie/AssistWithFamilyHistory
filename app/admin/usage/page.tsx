import { VaultStorageCleanupCard } from "@/components/vault/VaultStorageCleanupCard";
import { AdminPersonStoragePanel } from "@/components/admin/AdminPersonStoragePanel";
import { loadPersonStorage, previewVaultCleanup, runVaultCleanupStep } from "@/app/app/me/personStorageActions";
import { loadStorageAccounts } from "./actions";
import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminUsageReport } from "@/components/admin/AdminUsageReport";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

export default async function AdminUsagePage() {
  const data = await adminQuery(api.adminCommandCenter.usage);
  if (!data) return <AdminUnavailable />;
  const { measured, ...usage } = data;
  const [storage, owner] = await Promise.all([
    loadStorageAccounts().catch(() => null),
    loadPersonStorage("largest").catch(() => null),
  ]);
  return (
    <>
      <AdminUsageReport data={usage} measured={measured} />
      <AdminPersonStoragePanel initial={storage} owner={owner} loadOwner={loadPersonStorage} loadAccounts={loadStorageAccounts}
        ownerTools={<VaultStorageCleanupCard preview={previewVaultCleanup} runStep={runVaultCleanupStep} />} />
    </>
  );
}

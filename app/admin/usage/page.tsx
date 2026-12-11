import { VaultStorageCleanupCard } from "@/components/vault/VaultStorageCleanupCard";
import { AdminPersonStoragePanel } from "@/components/admin/AdminPersonStoragePanel";
import { loadPersonStorage, previewVaultCleanup, runVaultCleanupStep } from "@/app/app/me/personStorageActions";
import { loadStorageAccounts } from "./actions";
import { api } from "@/convex/_generated/api";
import { AdminUnavailable } from "@/components/admin/AdminUnavailable";
import { AdminUsageView } from "@/components/admin/commandCenter/AdminCommandCenter";
import { adminQuery } from "@/lib/admin/server";

export const dynamic = "force-dynamic";

export default async function AdminUsagePage() {
  const data = await adminQuery(api.adminCommandCenter.usage);
  if (!data) return <AdminUnavailable />;
  const [storage, owner] = await Promise.all([
    loadStorageAccounts().catch(() => null),
    loadPersonStorage("largest").catch(() => null),
  ]);
  return (
    <>
      <AdminUsageView data={data} now={data.generatedAt} />
      <AdminPersonStoragePanel initial={storage} owner={owner} loadOwner={loadPersonStorage} loadAccounts={loadStorageAccounts}
        ownerTools={<VaultStorageCleanupCard preview={previewVaultCleanup} runStep={runVaultCleanupStep} />} />
    </>
  );
}

"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { clearCollectionPreferences } from "@/components/collections/collectionPreferencesStore";
import { syncProviderSettingsForOwner } from "@/lib/ai/providerSettingsStorage";

const VaultOwnerContext = createContext<string | null>(null);

/**
 * Exposes the server-verified signed-in vaultOwnerId to client components
 * without requiring Clerk hooks during static SSR/contract renders, and purges
 * browser preferences from other accounts when a signed-in vault opens.
 */
export function VaultOwnerProvider({
  vaultOwnerId,
  children,
}: {
  vaultOwnerId: string | null;
  children: ReactNode;
}) {
  useEffect(() => {
    // Local and guest previews also use the collection hook, with their own keys.
    if (vaultOwnerId) clearCollectionPreferences(vaultOwnerId);
    syncProviderSettingsForOwner(vaultOwnerId);
  }, [vaultOwnerId]);

  return (
    <VaultOwnerContext.Provider value={vaultOwnerId}>
      {children}
    </VaultOwnerContext.Provider>
  );
}

export function useVaultOwnerId(): string | null {
  return useContext(VaultOwnerContext);
}

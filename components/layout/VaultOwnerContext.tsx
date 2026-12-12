"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { syncProviderSettingsForOwner } from "@/lib/ai/providerSettingsStorage";

const VaultOwnerContext = createContext<string | null>(null);

/**
 * Exposes the server-verified signed-in vaultOwnerId to client components
 * without requiring Clerk hooks during static SSR/contract renders, and purges
 * any stale unscoped or cross-account browser provider keys on mount or account switch.
 */
export function VaultOwnerProvider({
  vaultOwnerId,
  children,
}: {
  vaultOwnerId: string | null;
  children: ReactNode;
}) {
  useEffect(() => {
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

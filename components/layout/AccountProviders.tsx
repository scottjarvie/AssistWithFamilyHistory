"use client";

import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { ClerkAccountProvider, useVerifiedClerkSession } from "./ClerkAccountRuntime";
import { MarketingSessionContext } from "./PublicAccountScope";

function ClerkMarketingSession({ children }: { children: ReactNode }) {
  const signedIn = useVerifiedClerkSession();
  return <MarketingSessionContext.Provider value={signedIn}>{children}</MarketingSessionContext.Provider>;
}

export default function AccountProviders({ children, publishableKey, localAuth }: {
  children: ReactNode;
  publishableKey?: string;
  localAuth: boolean;
}) {
  return (
    <>
      {publishableKey ? (
        <ClerkAccountProvider publishableKey={publishableKey} localAuth={localAuth}>
          <ClerkMarketingSession>{children}</ClerkMarketingSession>
        </ClerkAccountProvider>
      ) : children}
      <Toaster />
    </>
  );
}

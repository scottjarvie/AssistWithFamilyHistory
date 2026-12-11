"use client";

import { usePathname } from "next/navigation";
import { createContext, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { watchClerkSessionHint } from "@/lib/clerk/sessionHint";

const PublicAccountSession = lazy(() => import("./ClerkAccountRuntime"));

export const MarketingSessionContext = createContext(false);

export function PublicAccountScope({ children, publishableKey, localAuth }: {
  children: ReactNode;
  publishableKey?: string;
  localAuth: boolean;
}) {
  const pathname = usePathname();
  const [hasHint, setHasHint] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    if (publishableKey && !localAuth) {
      return watchClerkSessionHint(() => setHasHint(true));
    }
  }, [pathname, publishableKey, localAuth]);

  // Clerk mounts beside the page so starting it preserves any in-progress form.
  return (
    <MarketingSessionContext.Provider value={signedIn}>
      {children}
      {publishableKey && (localAuth || hasHint) && (
        <Suspense fallback={null}>
          <PublicAccountSession publishableKey={publishableKey} localAuth={localAuth} onSessionChange={setSignedIn} />
        </Suspense>
      )}
    </MarketingSessionContext.Provider>
  );
}

"use client";

import { ClerkProvider, useAuth } from "@clerk/nextjs";
import { useEffect, type ReactNode } from "react";
import { LocalSessionBridge } from "@/components/LocalSessionBridge";

type ClerkAccountProps = { publishableKey: string; localAuth: boolean };

export function ClerkAccountProvider({ children, publishableKey, localAuth }: ClerkAccountProps & {
  children: ReactNode;
}) {
  return (
    <ClerkProvider publishableKey={publishableKey}>
      {localAuth && <LocalSessionBridge />}
      {children}
    </ClerkProvider>
  );
}

export function useVerifiedClerkSession() {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && isSignedIn === true;
}

function SessionReporter({ onSessionChange }: { onSessionChange: (signedIn: boolean) => void }) {
  const signedIn = useVerifiedClerkSession();
  useEffect(() => {
    onSessionChange(signedIn);
  }, [onSessionChange, signedIn]);
  return null;
}

export default function PublicAccountSession({ onSessionChange, ...props }: ClerkAccountProps & {
  onSessionChange: (signedIn: boolean) => void;
}) {
  return (
    <ClerkAccountProvider {...props}>
      <SessionReporter onSessionChange={onSessionChange} />
    </ClerkAccountProvider>
  );
}

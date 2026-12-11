"use client";

import { useSelectedLayoutSegments } from "next/navigation";
import { lazy, Suspense, type ReactNode } from "react";
import { PublicAccountScope } from "@/components/layout/PublicAccountScope";
import { defersAccountRuntime } from "@/lib/clerk/accountRoutes";

const AccountProviders = lazy(() => import("./AccountProviders"));

export function RouteAccountBoundary({ children, publishableKey, localAuth }: {
  children: ReactNode;
  publishableKey?: string;
  localAuth: boolean;
}) {
  const segments = useSelectedLayoutSegments();
  if (defersAccountRuntime(segments)) {
    return (
      <PublicAccountScope publishableKey={publishableKey} localAuth={localAuth}>
        {children}
      </PublicAccountScope>
    );
  }

  return (
    <Suspense fallback={null}>
      <AccountProviders publishableKey={publishableKey} localAuth={localAuth}>
        {children}
      </AccountProviders>
    </Suspense>
  );
}

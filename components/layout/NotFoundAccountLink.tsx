"use client";

import { useContext } from "react";
import { MarketingSessionContext } from "./PublicAccountScope";
import { SafeLink } from "./SafeLink";

/** The wide header already shows this action outside the menu. */
export function NotFoundAccountLink() {
  const signedIn = useContext(MarketingSessionContext);
  return (
    <SafeLink
      href={signedIn ? "/app" : "/sign-in"}
      prefetch={false}
      className="inline-flex min-h-11 items-center rounded-full border px-5 sm:hidden"
    >
      {signedIn ? "Open workspace" : "Sign in"}
    </SafeLink>
  );
}

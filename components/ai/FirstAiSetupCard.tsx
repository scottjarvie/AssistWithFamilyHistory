"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SafeLink } from "@/components/layout/SafeLink";
import { AI_FIRST_PROMPT, AI_SETUP_PATH, MCP_CONNECTION_URL } from "@/lib/mcp/setupCopy";
import { CopyConnectionText } from "./CopyConnectionText";

export function FirstAiSetupCard() {
  const router = useRouter();

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => document.removeEventListener("visibilitychange", refreshOnReturn);
  }, [router]);

  return (
    <section aria-labelledby="first-ai-setup-title" className="mt-5 min-w-0 max-w-full rounded-lg border border-border bg-card p-4 sm:p-7">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="min-w-0">
          <h2 id="first-ai-setup-title" className="text-2xl font-semibold">Connect your AI</h2>
          <p className="mt-2 text-muted-foreground">Add this connection address to your AI app, then sign in to Family History.</p>
          <SafeLink href={`${AI_SETUP_PATH}#setup`} className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4">
            See setup steps
          </SafeLink>
        </div>
        <div className="min-w-0 space-y-4">
          <CopyConnectionText label="Paste this address into your AI" value={MCP_CONNECTION_URL} />
          <div className="border-t border-border pt-3">
            <h3 className="text-sm font-semibold">First prompt</h3>
            <p className="mt-1 min-w-0 max-w-full text-sm text-muted-foreground [overflow-wrap:anywhere]">“{AI_FIRST_PROMPT}”</p>
          </div>
        </div>
      </div>
    </section>
  );
}

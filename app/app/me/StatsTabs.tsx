"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { pushHistoryUrl } from "@/lib/router-history";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const views = [
  ["overview", "Overview"],
  ["activity", "Activity & AI"],
  ["storage", "Storage"],
] as const;

export function StatsTabs(panels: Record<(typeof views)[number][0], ReactNode>) {
  const requested = useSearchParams()?.get("view");
  const view = views.find(([key]) => key === requested)?.[0] ?? "overview";

  function select(next: string) {
    const url = new URL(window.location.href);
    if (next === view || url.searchParams.get("view") === next) return;
    url.searchParams.set("view", next);
    // Next syncs useSearchParams with native history without rerunning the vault reads.
    pushHistoryUrl(url);
  }

  return (
    <Tabs value={view} onValueChange={select} className="min-w-0 gap-6">
      <TabsList aria-label="Your stats" className="w-full flex-nowrap sm:w-fit">
        {views.map(([key, label]) => (
          <TabsTrigger key={key} value={key} className="flex-auto px-1.5 sm:px-5">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {views.map(([key]) => (
        <TabsContent key={key} value={key} forceMount hidden={key !== view}
          className="min-w-0 space-y-6 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring">
          {panels[key]}
        </TabsContent>
      ))}
    </Tabs>
  );
}

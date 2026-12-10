import type { ReactNode } from "react";
import { WorkspaceStateCard } from "@/components/vault/WorkspaceStateCard";

interface VaultStateCardProps {
  title: string;
  description: string;
  badge?: string;
  actions?: ReactNode;
}

/**
 * Backend issue titles are also returned as the JSON `error` string by the API
 * routes, so they stay exactly as written in lib/convex/server.ts. Friendlier,
 * sentence-case wording is applied here, where a person reads it.
 */
const DISPLAY_TITLES: Record<string, string> = {
  "Convex Deployment Needs Update": "Vault deployment needs an update",
};

export function VaultStateCard({
  title,
  description,
  badge,
  actions,
}: VaultStateCardProps) {
  return (
    <WorkspaceStateCard
      kind="unavailable"
      title={DISPLAY_TITLES[title] ?? title}
      description={description}
      badge={badge}
      actions={actions}
    />
  );
}

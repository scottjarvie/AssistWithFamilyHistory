import type { ReactNode } from "react";
import { TryAgainButton } from "@/components/vault/TryAgainButton";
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
  "Vault backend unavailable": "We can’t reach your workspace right now",
  "Vault backend request failed": "Something went wrong on our side",
  "Convex Deployment Needs Update": "Vault deployment needs an update",
};

export function VaultStateCard({
  title,
  description,
  badge,
  actions = <TryAgainButton />,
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

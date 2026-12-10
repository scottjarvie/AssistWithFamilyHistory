"use client";

import {QueueNavCounts} from "@/components/queue/QueueNavCounts";
import type { ReactElement, ReactNode } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import {
  isNavItemActive,
  type AppNavigationSection,
} from "@/components/layout/appNavigation";
import { cn } from "@/lib/utils";

interface AppNavigationListProps {
  sections: readonly AppNavigationSection[];
  pathname: string;
  variant: "mobile" | "desktop";
  collapsed?: boolean;
  wrapNavigableItem?: (link: ReactElement) => ReactNode;
}

export function AppNavigationList({
  sections,
  pathname,
  variant,
  collapsed = false,
  wrapNavigableItem,
}: AppNavigationListProps) {
  return sections.map((section) => (
    <div key={section.label} className="mb-5">
      {variant === "mobile" ? (
        <p className="mb-2 px-3 text-xs font-medium text-rail-muted">
          {section.label}
        </p>
      ) : (
        <div className={cn("px-3 mb-2", collapsed && "px-2")}>
          {!collapsed && (
            <span className="text-xs font-medium text-rail-muted">
              {section.label}
            </span>
          )}
        </div>
      )}

      <ul className={cn("space-y-1", variant === "mobile" ? undefined : "px-2")}>
        {section.items.map((item) => {
          const collapsedAccessibleName =
            variant === "desktop" && collapsed ? item.label : undefined;

          const link = (
            <SafeLink
              href={item.href}
              aria-current={isNavItemActive(pathname, item.href, item.exact) ? "page" : undefined}
              aria-label={collapsedAccessibleName}
              title={collapsedAccessibleName}
              className={
                variant === "mobile"
                  ? cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2.5",
                      isNavItemActive(pathname, item.href, item.exact)
                        ? "bg-rail-raised font-medium text-rail-foreground shadow-[inset_3px_0_0_var(--accent-brass)]"
                        : "text-rail-muted hover:bg-rail-raised hover:text-rail-foreground"
                    )
                  : cn(
                      "flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors",
                      isNavItemActive(pathname, item.href, item.exact)
                        ? "bg-rail-raised font-medium text-rail-foreground shadow-[inset_3px_0_0_var(--accent-brass)]"
                        : "text-rail-muted hover:text-rail-foreground hover:bg-rail-raised",
                      collapsed && "justify-center px-2"
                    )
              }
            >
              <item.icon className="w-5 h-5 flex-shrink-0" />
              {variant === "mobile" ? (
                <span>{item.label}</span>
              ) : (
                !collapsed && <span className="flex-1">{item.label}</span>
              )}
              {item.href==="/app/queue"&&!collapsed&&<QueueNavCounts/>}
            </SafeLink>
          );

          return (
            <li key={item.href}>
              {variant === "mobile" && wrapNavigableItem
                ? wrapNavigableItem(link)
                : link}
            </li>
          );
        })}
      </ul>
    </div>
  ));
}

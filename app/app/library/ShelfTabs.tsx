"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { SafeAnchor } from "@/components/layout/SafeLink";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => { window.removeEventListener("hashchange", listener); window.removeEventListener("popstate", listener); };
}

/** The address names the open shelf (`/app/library#prompts`), so links, Back and refresh land on it. */
function useOpenShelf(shelves: readonly string[], fallback: string) {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => "");
  return shelves.includes(hash.slice(1)) ? hash.slice(1) : fallback;
}

type Shelves = { shelves: readonly string[]; /** Shown when the address names no shelf. */ fallback: string };

export function ShelfTab({ href, shelves, fallback, className, children }: Shelves & { href: string; className: string; children: ReactNode }) {
  const current = href === `#${useOpenShelf(shelves, fallback)}`;
  return <SafeAnchor href={href} aria-current={current ? "true" : undefined}
    className={`${className} ${current ? "border-primary font-semibold text-ink" : "border-transparent text-pencil hover:border-pencil-stroke hover:text-ink"}`}>{children}</SafeAnchor>;
}

/** One shelf at a time. The others stay in the page, hidden, so nothing typed into a form is lost. */
export function ShelfPanel({ id, shelves, fallback, children }: Shelves & { id: string; children: ReactNode }) {
  return <div hidden={useOpenShelf(shelves, fallback) !== id}>{children}</div>;
}

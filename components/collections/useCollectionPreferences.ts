"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";

export type CollectionView = "auto" | "table" | "list" | "grid";
export type CollectionPreferences = {
  activeViewId?: string | null; view?: CollectionView; columns?: string[]; columnVersion?: number; group?: string; sort?: string; descending?: boolean;
  saved?: { id: string; name: string; view: CollectionView; compact: typeof SINGLE_DENSITY; columns: string[]; columnVersion?: number; group: string; sort: string; descending: boolean; query: string; status: string; filters?: Record<string, string> }[];
};
/**
 * Collections have one density, so it is no longer a preference. Older builds
 * required a boolean `compact` on every saved view and dropped all saved views
 * when one lacked it, so new views still carry this constant. A legacy
 * `compact: true`, on a saved view or on the page preference, reads as the
 * single density.
 */
export const SINGLE_DENSITY = false as const;
const eventName = "awf-collection-preferences";
const emptySnapshot = () => "";
const memory = new Map<string, string>();
const savedSchema = z.object({ id: z.string(), name: z.string(), view: z.enum(["auto", "table", "list", "grid"]), compact: z.boolean().optional().transform((): typeof SINGLE_DENSITY => SINGLE_DENSITY), columns: z.array(z.string()), columnVersion: z.number().optional(), group: z.string(), sort: z.string(), descending: z.boolean(), query: z.string(), status: z.string(), filters: z.record(z.string(), z.string()).optional() });
const preferenceSchema = z.object({ activeViewId: z.string().nullable().optional(), view: z.enum(["auto", "table", "list", "grid"]).optional(), columns: z.array(z.string()).optional(), columnVersion: z.number().optional(), group: z.string().optional(), sort: z.string().optional(), descending: z.boolean().optional(), saved: z.array(savedSchema).optional() });

/** Reads stored preferences; anything unreadable is an empty arrangement. A legacy density choice is dropped. */
export function parseCollectionPreferences(raw: string): CollectionPreferences {
  try { const parsed = preferenceSchema.safeParse(JSON.parse(raw || "{}")); return parsed.success ? parsed.data : {}; } catch { return {}; }
}

/** Browser-local, owner-scoped preferences. Search terms persist only when a person saves a view; no record objects are copied. */
export function useCollectionPreferences(key: string) {
  const subscribe = useCallback((notify: () => void) => {
    const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) { memory.delete(key); notify(); } };
    window.addEventListener("storage", onStorage);
    window.addEventListener(eventName, notify);
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(eventName, notify); };
  }, [key]);
  const snapshot = useCallback(() => { if (memory.has(key)) return memory.get(key)!; try { return localStorage.getItem(key) || ""; } catch { return ""; } }, [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, emptySnapshot);
  const preferences = useMemo(() => parseCollectionPreferences(raw), [raw]);
  const update = useCallback((value: CollectionPreferences) => {
    const encoded = JSON.stringify(value);
    memory.set(key, encoded);
    let persisted = true;
    try { localStorage.setItem(key, encoded); } catch { persisted = false; }
    window.dispatchEvent(new Event(eventName));
    return persisted;
  }, [key]);
  return [preferences, update] as const;
}

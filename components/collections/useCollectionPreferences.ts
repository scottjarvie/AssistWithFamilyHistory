"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import * as z from "zod/mini";
import "@/lib/zodMessages";
import {
  readCollectionPreferences,
  subscribeToCollectionPreferences,
  writeCollectionPreferences,
} from "./collectionPreferencesStore";

export { clearCollectionPreferences } from "./collectionPreferencesStore";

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
const emptySnapshot = () => "";
// zod/mini keeps full zod out of every collection page's browser bundle; same schema, same results.
const viewSchema = z.enum(["auto", "table", "list", "grid"]);
const savedSchema = z.object({ id: z.string(), name: z.string(), view: viewSchema, compact: z.pipe(z.optional(z.boolean()), z.transform((): typeof SINGLE_DENSITY => SINGLE_DENSITY)), columns: z.array(z.string()), columnVersion: z.optional(z.number()), group: z.string(), sort: z.string(), descending: z.boolean(), query: z.string(), status: z.string(), filters: z.optional(z.record(z.string(), z.string())) });
const preferenceSchema = z.object({ activeViewId: z.optional(z.nullable(z.string())), view: z.optional(viewSchema), columns: z.optional(z.array(z.string())), columnVersion: z.optional(z.number()), group: z.optional(z.string()), sort: z.optional(z.string()), descending: z.optional(z.boolean()), saved: z.optional(z.array(savedSchema)) });

/** Reads stored preferences; anything unreadable is an empty arrangement. A legacy density choice is dropped. */
export function parseCollectionPreferences(raw: string): CollectionPreferences {
  try { const parsed = preferenceSchema.safeParse(JSON.parse(raw || "{}")); return parsed.success ? parsed.data : {}; } catch { return {}; }
}

/** Browser-local, owner-scoped preferences. Search terms persist only when a person saves a view; no record objects are copied. */
export function useCollectionPreferences(key: string) {
  const subscribe = useCallback((notify: () => void) => subscribeToCollectionPreferences(key, notify), [key]);
  const snapshot = useCallback(() => readCollectionPreferences(key), [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, emptySnapshot);
  const preferences = useMemo(() => parseCollectionPreferences(raw), [raw]);
  const update = useCallback((value: CollectionPreferences) => writeCollectionPreferences(key, JSON.stringify(value)), [key]);
  return [preferences, update] as const;
}

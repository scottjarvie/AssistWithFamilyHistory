const NEXT_HISTORY_INTERNAL_KEYS = new Set([
  "__NA",
  "_N",
  "__PRIVATE_NEXTJS_INTERNALS_TREE",
]);

/**
 * Strip Next.js App Router internal keys from a History state object so native
 * `history.replaceState` / `history.pushState` calls still trigger Next.js's
 * patched URL and `useSearchParams()` synchronization while preserving any
 * custom state keys without mutating the input.
 */
export function historyStateWithoutNextInternals(state: unknown): unknown {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return null;
  }

  let hasCustomKeys = false;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    if (NEXT_HISTORY_INTERNAL_KEYS.has(key)) continue;
    cleaned[key] = value;
    hasCustomKeys = true;
  }

  return hasCustomKeys ? cleaned : null;
}

export function replaceHistoryUrl(
  url: string | URL,
  targetHistory?: Pick<History, "state" | "replaceState">,
  nextState?: unknown,
): void {
  const historyObj =
    targetHistory ?? (typeof window !== "undefined" ? window.history : undefined);
  if (!historyObj) return;
  const rawState = nextState !== undefined ? nextState : historyObj.state;
  historyObj.replaceState(historyStateWithoutNextInternals(rawState), "", url);
}

export function pushHistoryUrl(
  url: string | URL,
  targetHistory?: Pick<History, "state" | "pushState">,
  nextState?: unknown,
): void {
  const historyObj =
    targetHistory ?? (typeof window !== "undefined" ? window.history : undefined);
  if (!historyObj) return;
  const rawState = nextState !== undefined ? nextState : historyObj.state;
  historyObj.pushState(historyStateWithoutNextInternals(rawState), "", url);
}

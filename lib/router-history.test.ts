// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  historyStateWithoutNextInternals,
  pushHistoryUrl,
  replaceHistoryUrl,
} from "./router-history";

/**
 * Simulates Next.js App Router's patched History methods:
 * when `state` already carries Next.js internal router markers (`__NA` or `_N`),
 * Next skips syncing `useSearchParams()` because it assumes the call originated
 * from its own internal router commit.
 */
function createNextPatchedHistory(initialUrl: string, initialState: unknown) {
  let currentUrl = new URL(initialUrl, "https://example.test");
  let syncedSearchParams = new URLSearchParams(currentUrl.search);
  let state: unknown = initialState;
  const calls: Array<{ method: "replaceState" | "pushState"; state: unknown; url: string }> = [];

  const apply = (
    method: "replaceState" | "pushState",
    nextState: unknown,
    _unused: string,
    url?: string | URL | null,
  ) => {
    const resolvedUrl = url ? new URL(String(url), currentUrl) : currentUrl;
    calls.push({ method, state: nextState, url: `${resolvedUrl.pathname}${resolvedUrl.search}${resolvedUrl.hash}` });
    currentUrl = resolvedUrl;

    const hasNextInternals =
      nextState !== null &&
      typeof nextState === "object" &&
      !Array.isArray(nextState) &&
      ("__NA" in nextState || "_N" in nextState || "__PRIVATE_NEXTJS_INTERNALS_TREE" in nextState);

    if (hasNextInternals) {
      // Stale path: Next.js sees its own internal marker and skips syncing useSearchParams().
      state = nextState;
      return;
    }

    // Synced path: Next.js updates useSearchParams() and re-attaches its internal markers.
    syncedSearchParams = new URLSearchParams(currentUrl.search);
    const custom =
      nextState && typeof nextState === "object" && !Array.isArray(nextState)
        ? (nextState as Record<string, unknown>)
        : {};
    state = {
      ...custom,
      __NA: true,
      _N: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["", { children: ["__PAGE__", {}] }],
    };
  };

  return {
    get state() {
      return state;
    },
    get currentUrl() {
      return `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
    },
    get syncedSearchParams() {
      return syncedSearchParams;
    },
    calls,
    replaceState(nextState: unknown, unused: string, url?: string | URL | null) {
      apply("replaceState", nextState, unused, url);
    },
    pushState(nextState: unknown, unused: string, url?: string | URL | null) {
      apply("pushState", nextState, unused, url);
    },
  };
}

describe("router-history", () => {
  test("historyStateWithoutNextInternals returns null for nullish, primitives, arrays, empty, and Next-only objects", () => {
    expect(historyStateWithoutNextInternals(null)).toBeNull();
    expect(historyStateWithoutNextInternals(undefined)).toBeNull();
    expect(historyStateWithoutNextInternals(0)).toBeNull();
    expect(historyStateWithoutNextInternals(42)).toBeNull();
    expect(historyStateWithoutNextInternals("")).toBeNull();
    expect(historyStateWithoutNextInternals("abc")).toBeNull();
    expect(historyStateWithoutNextInternals(true)).toBeNull();
    expect(historyStateWithoutNextInternals(false)).toBeNull();
    expect(historyStateWithoutNextInternals([])).toBeNull();
    expect(historyStateWithoutNextInternals([1, 2, 3])).toBeNull();
    expect(historyStateWithoutNextInternals({})).toBeNull();
    expect(historyStateWithoutNextInternals({ __NA: true })).toBeNull();
    expect(historyStateWithoutNextInternals({ _N: true })).toBeNull();
    expect(
      historyStateWithoutNextInternals({ __PRIVATE_NEXTJS_INTERNALS_TREE: ["root"] }),
    ).toBeNull();
    expect(
      historyStateWithoutNextInternals({
        __NA: true,
        _N: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: ["root"],
      }),
    ).toBeNull();
  });

  test("historyStateWithoutNextInternals strips Next internals and returns a non-mutating shallow copy of custom keys", () => {
    const nested = { tab: "timeline" };
    const original = {
      __NA: true,
      _N: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["", {}],
      scrollY: 240,
      __awfQueueSheetFromList: "/app/queue",
      nested,
    };

    const cleaned = historyStateWithoutNextInternals(original);
    expect(cleaned).toEqual({
      scrollY: 240,
      __awfQueueSheetFromList: "/app/queue",
      nested,
    });
    expect(cleaned).not.toBe(original);
    expect((cleaned as { nested: unknown }).nested).toBe(nested);
    // Original object is untouched
    expect(original.__NA).toBe(true);
    expect(original._N).toBe(true);
    expect(original.__PRIVATE_NEXTJS_INTERNALS_TREE).toEqual(["", {}]);
  });

  test("SSR no-op when window is undefined and no targetHistory is supplied", () => {
    expect(typeof window).toBe("undefined");
    expect(() => replaceHistoryUrl("/app/atlas?year=1900")).not.toThrow();
    expect(() => pushHistoryUrl(new URL("https://example.test/app/me?view=storage"))).not.toThrow();
  });

  test("raw history.state leaves Next useSearchParams stale, while replaceHistoryUrl and pushHistoryUrl stay synced", () => {
    const initialNextState = {
      __NA: true,
      _N: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["", {}],
      customMarker: "keep-me",
    };

    // Control: forwarding raw window.history.state skips Next's useSearchParams() sync.
    const rawHistory = createNextPatchedHistory("/app/atlas?view=map", initialNextState);
    rawHistory.replaceState(rawHistory.state, "", "/app/atlas?view=map&year=1900");
    expect(rawHistory.currentUrl).toBe("/app/atlas?view=map&year=1900");
    expect(rawHistory.syncedSearchParams.get("year")).toBeNull();

    // Fix: replaceHistoryUrl strips Next internals, syncs useSearchParams(), and preserves custom keys.
    const syncedHistory = createNextPatchedHistory("/app/atlas?view=map", initialNextState);
    replaceHistoryUrl("/app/atlas?view=map&year=1900", syncedHistory);
    expect(syncedHistory.currentUrl).toBe("/app/atlas?view=map&year=1900");
    expect(syncedHistory.syncedSearchParams.get("year")).toBe("1900");
    expect(syncedHistory.calls[0]?.state).toEqual({ customMarker: "keep-me" });
    expect((syncedHistory.state as Record<string, unknown>).customMarker).toBe("keep-me");
    expect((syncedHistory.state as Record<string, unknown>).__NA).toBe(true);

    // Fix: pushHistoryUrl also strips Next internals, syncs useSearchParams(), and preserves custom keys.
    pushHistoryUrl(new URL("https://example.test/app/me?view=storage"), syncedHistory);
    expect(syncedHistory.currentUrl).toBe("/app/me?view=storage");
    expect(syncedHistory.syncedSearchParams.get("view")).toBe("storage");
    expect(syncedHistory.calls[1]?.method).toBe("pushState");
    expect(syncedHistory.calls[1]?.state).toEqual({ customMarker: "keep-me" });
    expect((syncedHistory.state as Record<string, unknown>).customMarker).toBe("keep-me");
  });

  test("replaceHistoryUrl and pushHistoryUrl support explicit nextState overrides while still stripping Next internals", () => {
    const history = createNextPatchedHistory("/app/queue", {
      __NA: true,
      _N: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["", {}],
    });

    pushHistoryUrl("/app/queue?item=q1", history, {
      __NA: true,
      __awfQueueSheetFromList: "/app/queue",
    });
    expect(history.syncedSearchParams.get("item")).toBe("q1");
    expect(history.calls[0]?.state).toEqual({ __awfQueueSheetFromList: "/app/queue" });
    expect((history.state as Record<string, unknown>).__awfQueueSheetFromList).toBe("/app/queue");

    replaceHistoryUrl("/app/queue", history, {});
    expect(history.syncedSearchParams.get("item")).toBeNull();
    expect(history.calls[1]?.state).toBeNull();
    expect((history.state as Record<string, unknown>).__awfQueueSheetFromList).toBeUndefined();
  });
});

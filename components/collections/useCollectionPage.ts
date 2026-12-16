"use client";

import { useState, useSyncExternalStore } from "react";
import { pageHref, parsePageParam } from "@/components/tasteKit/contract";
import { pushHistoryUrl, replaceHistoryUrl } from "@/lib/router-history";

/** Rows shown on one page of a list. */
export const COLLECTION_PAGE_SIZE = 25;

const CHANGED = "collection-page";
function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGED, listener);
  return () => { window.removeEventListener("popstate", listener); window.removeEventListener(CHANGED, listener); };
}
const addressSearch = () => window.location.search;
const noSearch = () => "";

/**
 * The page of a list, kept in the address as `?page=3` so Back, refresh and a copied link all
 * return to it. A list inside a drawer keeps its page to itself.
 */
export function useCollectionPage(inAddress: boolean) {
  const [ownPage, setOwnPage] = useState(1);
  const search = useSyncExternalStore(subscribe, addressSearch, noSearch);
  const show = (page: number, how: "push" | "replace" = "push") => {
    if (!inAddress) { setOwnPage(page); return; }
    const href = pageHref(window.location.pathname, window.location.search, page);
    if (how === "push") pushHistoryUrl(href);
    else replaceHistoryUrl(href);
    window.dispatchEvent(new Event(CHANGED));
  };
  return { page: inAddress ? parsePageParam(new URLSearchParams(search).get("page")) : ownPage, search, show };
}

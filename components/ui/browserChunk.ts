"use client";

import { createElement, use, type ComponentType } from "react";

export type BrowserChunk<P> = {
  /** One stable component, so nothing remounts when the chunk arrives. */
  Component: ComponentType<P>;
  /** Starts the download, or joins the one in flight. After a failure it downloads the chunk again. */
  preload: () => Promise<ComponentType<P>>;
};

/** The name webpack gives a chunk that did not download. The app error page reloads the page for one. */
export const CHUNK_LOAD_ERROR = "ChunkLoadError";

export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && error.name === CHUNK_LOAD_ERROR;
}

function chunkLoadError(error: unknown): Error {
  if (isChunkLoadError(error)) return error as Error;
  return Object.assign(new Error("Part of this page did not download.", { cause: error }), { name: CHUNK_LOAD_ERROR });
}

/**
 * A component the browser downloads as its own chunk. Callers render the real component on the
 * server and this one in the browser. Once the chunk is in memory it renders straight away without
 * suspending; until then it suspends on the shared download.
 *
 * A failed download is dropped. Renders throw its error to the nearest error boundary, rather than
 * downloading again on every render while the browser is offline, and the next preload() fetches the
 * chunk again, after which the same component renders. React.lazy would replay the failure forever.
 */
export function browserChunk<P>(load: () => Promise<ComponentType<P>>): BrowserChunk<P> {
  let ready: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;
  let failure: Error | undefined;
  const download = () =>
    (loading ??= load().then(
      (component) => {
        failure = undefined;
        return (ready = component);
      },
      (error: unknown) => {
        loading = undefined;
        throw (failure = chunkLoadError(error));
      },
    ));
  const preload = () => {
    failure = undefined;
    return download();
  };
  function BrowserChunkComponent(props: P) {
    if (!ready && failure) throw failure;
    const View = (ready ?? use(download())) as ComponentType<P & object>;
    return createElement(View, props as P & object);
  }
  return { Component: BrowserChunkComponent, preload };
}

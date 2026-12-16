"use client";

import { lazy, type ComponentType, type LazyExoticComponent } from "react";

export type BrowserChunk<P> = {
  /** One stable lazy component, so nothing remounts when the chunk arrives. */
  Component: LazyExoticComponent<ComponentType<P>>;
  /** Starts the download, or joins the one in flight. A failed download can be retried. */
  preload: () => Promise<ComponentType<P>>;
};

/**
 * A component the browser downloads as its own chunk. Callers render the real component on the
 * server and this lazy one in the browser. Once the chunk is in memory, the lazy component resolves
 * through a synchronous thenable, so React renders it straight away without suspending.
 */
export function browserChunk<P>(load: () => Promise<ComponentType<P>>): BrowserChunk<P> {
  let ready: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;
  const preload = () =>
    (loading ??= load().then(
      (component) => (ready = component),
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    ));
  const Component = lazy(() => {
    const loaded = ready && { default: ready };
    if (loaded) return { then: (resolve: (value: typeof loaded) => void) => resolve(loaded) } as Promise<typeof loaded>;
    return preload().then((component) => ({ default: component }));
  });
  return { Component, preload };
}

"use client";

import { useState } from "react";
import "@/components/queue2Kit/queue2-kit.css";
import "./shell-quick-capture.css";

type Composer = typeof import("./ShellQuickCaptureComposer").ShellQuickCaptureComposer;

let composerLoad: Promise<Composer> | null = null;

/** The composer (and the kit sheet) loads once, on first intent; a failed load can be retried. */
function loadComposer(): Promise<Composer> {
  composerLoad ??= import("./ShellQuickCaptureComposer")
    .then(module => module.ShellQuickCaptureComposer)
    .catch(error => {
      composerLoad = null;
      throw error;
    });
  return composerLoad;
}

/**
 * The shell's Add to Queue button. Every signed-in page carries only this
 * button; the composer, the watch dialog and the recorder load when the
 * person first reaches for it, and the composer then opens itself in place.
 */
export function ShellQuickCapture({ variant }: { variant: "desktop" | "phone" }) {
  const [LoadedComposer, setLoadedComposer] = useState<Composer | null>(null);
  const [composerShown, setComposerShown] = useState(false);
  const [loading, setLoading] = useState(false);

  function open() {
    if (loading) return;
    setLoading(true);
    loadComposer()
      .then(component => setLoadedComposer(() => component))
      .catch(() => setLoading(false));
  }

  return (
    <>
      {!composerShown && (
        <div className={`fh-quick-capture fh-quick-capture--${variant}`}>
          <button type="button" className="queue2-trigger" aria-busy={loading || undefined}
            onPointerEnter={() => void loadComposer().catch(() => undefined)} onClick={open}>
            Add to Queue
          </button>
        </div>
      )}
      {LoadedComposer && <LoadedComposer variant={variant} onShown={() => setComposerShown(true)} />}
    </>
  );
}

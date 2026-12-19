"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Headphones,
  ImageIcon,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  X,
} from "lucide-react";
import { SafeAnchor } from "@/components/layout/SafeLink";
import {
  clockTime,
  galleryIndex,
  pdfSource,
  playable,
  seekTime,
  speeds,
  swipeStep,
  type HeritageItem,
} from "@/lib/media/viewerControls";
import type { MediaViewerDescriptor } from "@/lib/media/viewerContract";

// The site denies framing, including same-origin API responses. Only hand the
// browser's PDF viewer a checked PDF blob, releasing it on navigation/close.
function PdfReader({ src, title }: { src: string; title: string }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    fetch(src, { signal: controller.signal, mode: "same-origin", redirect: "error" })
      .then(pdfSource)
      .then((blob) => {
        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);
  if (!url)
    return (
      <p role="status">
        {failed ? "Preview unavailable. Open the PDF in a new tab or download it." : "Opening PDF…"}
      </p>
    );
  return <iframe className="size-full" title={title} src={url} />;
}

/** Marks the image loaded (for the loading cue in CSS) once its bytes arrive; cached images count at once. */
export function markLoaded(img: HTMLImageElement | null) {
  if (img?.complete && img.naturalWidth > 0) img.dataset.loaded = "true";
}

function LoadingImage({ onFail, className, ...props }: { src: string; alt: string; loading?: "lazy"; className?: string; onFail(): void }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img ref={markLoaded} {...props} className={className} onLoad={(e) => markLoaded(e.currentTarget)} onError={onFail} />
  );
}

function OralHistory({ src, ranges }: { src: string; ranges: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(NaN);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState("");
  const canSeek = ranges && Number.isFinite(duration) && duration > 0;
  function seek(next: number) {
    if (ref.current && canSeek) ref.current.currentTime = seekTime(next, duration);
  }
  async function toggle() {
    const player = ref.current;
    if (!player) return;
    if (!player.paused) return player.pause();
    setError("");
    try {
      await player.play();
    } catch {
      setError("Playback failed. Try downloading the recording.");
    }
  }
  return (
    <div className="oral-history">
      <audio
        ref={ref}
        preload="metadata"
        src={src}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setError("Recording unavailable. Try downloading it.")}
      />
      <Headphones aria-hidden className="mx-auto mb-4 size-12 text-primary" />
      <input
        type="range"
        aria-label="Seek recording"
        aria-valuetext={clockTime(time)}
        className="h-11 w-full accent-primary"
        value={canSeek ? time : 0}
        step={0.1}
        min={0}
        max={canSeek ? duration : 1}
        disabled={!canSeek}
        onChange={(e) => seek(e.target.valueAsNumber)}
      />
      <div className="flex justify-between font-mono text-sm tabular-nums">
        <span>{clockTime(time)}</span>
        <span>{clockTime(duration)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <button disabled={!canSeek} aria-label="Back 15 seconds" onClick={() => seek(time - 15)}>
          −15
        </button>
        <button className="play" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </button>
        <button disabled={!canSeek} aria-label="Forward 15 seconds" onClick={() => seek(time + 15)}>
          +15
        </button>
        <button
          aria-label={`Playback speed ${speed}×`}
          onClick={() => {
            const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
            if (ref.current) ref.current.playbackRate = next;
            setSpeed(next);
          }}
        >
          {speed}×
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Exhibit({
  item,
  view,
  person,
  step,
}: {
  item: HeritageItem;
  view: MediaViewerDescriptor;
  person?: string;
  step(delta: number): void;
}) {
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // 2× opens on the middle of the picture, not its top-left corner.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = zoom ? (el.scrollWidth - el.clientWidth) / 2 : 0;
    el.scrollTop = zoom ? (el.scrollHeight - el.clientHeight) / 2 : 0;
  }, [zoom]);
  const src = view.viewUrl!;
  const size = view.viewingSizeBytes ?? (view.hasVaultOriginal ? view.originalSizeBytes : null);
  const date = item.date?.year
    ? new Date(Date.UTC(item.date.year, (item.date.month ?? 1) - 1, item.date.day ?? 1)).toLocaleDateString(
        "en-US",
        {
          year: "numeric",
          month: item.date.month ? "short" : undefined,
          day: item.date.month && item.date.day ? "numeric" : undefined,
          timeZone: "UTC",
        },
      )
    : null;
  return (
    <>
      <div className="exhibit-stage" data-kind={view.kind}>
        {view.kind === "pdf" ? (
          <PdfReader src={src} title={item.title} />
        ) : view.kind === "audio" ? (
          <OralHistory src={src} ranges={view.supportsByteRanges} />
        ) : failed ? (
          <p role="alert">Preview unavailable. Try opening the file in a new tab.</p>
        ) : (
          <div
            ref={scroller}
            className="photo-scroll"
            data-zoom={zoom}
            onTouchStart={(e) => {
              const t = e.touches[0];
              touch.current = !zoom && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
            }}
            onTouchCancel={() => {
              touch.current = null;
            }}
            onTouchEnd={(e) => {
              const start = touch.current;
              touch.current = null;
              if (!start) return;
              const t = e.changedTouches[0],
                delta = swipeStep(t.clientX - start.x, t.clientY - start.y);
              if (delta) step(delta);
            }}
          >
            <p className="exhibit-loading" role="status">Loading image…</p>
            <LoadingImage src={src} alt={item.description || item.title} onFail={() => setFailed(true)} />
          </div>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-2 p-3 text-sm">
        <span className="mr-auto text-muted-foreground">
          {view.isMetadataCleanDisplay
            ? "Metadata-clean copy"
            : view.viewingSizeBytes !== null
              ? "Viewing copy"
              : "Original"}
          {size !== null && (
            <> · {size < 1048576 ? Math.ceil(size / 1024) + " KB" : (size / 1048576).toFixed(1) + " MB"}</>
          )}
        </span>
        {view.kind === "image" && (
          <button aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
            {zoom ? "Fit · 1×" : "Zoom · 2×"}
          </button>
        )}
        <SafeAnchor href={src} target="_blank" rel="noopener noreferrer">
          <ExternalLink />
          Open in new tab
        </SafeAnchor>
        {view.downloadUrl && (
          <SafeAnchor href={view.downloadUrl} download>
            <Download />
            {view.hasVaultOriginal ? "Download original" : "Download copy"}
          </SafeAnchor>
        )}
      </footer>
      {item.description || date || person || item.transcript || view.dimensions || item.personIds?.length ? (
        <details className="border-t border-border px-4 pb-2 text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-primary">
            {view.kind === "audio" ? "Transcript & notes" : "Caption & details"}
          </summary>
          <p>
            {[
              person || (item.personIds?.length ? item.personIds.length + " linked" : ""),
              date,
              view.dimensions && `${view.dimensions.width} × ${view.dimensions.height} px`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="whitespace-pre-wrap">{item.description}</p>
          {item.transcript && <p className="mt-2 whitespace-pre-wrap leading-7">{item.transcript}</p>}
        </details>
      ) : null}
    </>
  );
}

function ViewerDialog({
  items,
  start,
  person,
  done,
}: {
  items: HeritageItem[];
  start: string;
  person?: string;
  done(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(start);
  const [expanded, setExpanded] = useState(false);
  const index = items.findIndex((i) => i._id === selected);
  const item = items[index];
  const view = item && playable(item);
  const step = (delta: number) => setSelected(items[galleryIndex(index, delta, items.length)]._id);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  if (!view) return null;
  return (
    <dialog
      ref={ref}
      className="heritage-viewer"
      data-expanded={expanded}
      aria-label={item.title}
      onClose={(e) => {
        if (!e.currentTarget.open) done();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          step(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div>
        <header className="flex flex-wrap items-center gap-2 p-3">
          <h2 aria-live="polite" className="min-w-0 basis-full font-display text-lg leading-tight sm:basis-0 sm:flex-1 sm:text-xl">
            {item.title}
          </h2>
          <div className="ml-auto flex items-center gap-2">
          {items.length > 1 && (
            <>
              <button aria-label="Previous file" onClick={() => step(-1)}>
                <ChevronLeft />
              </button>
              <span className="text-xs tabular-nums" aria-label={`File ${index + 1} of ${items.length}`}>
                File {index + 1} of {items.length}
              </span>
              <button aria-label="Next file" onClick={() => step(1)}>
                <ChevronRight />
              </button>
            </>
          )}
          <button
            aria-pressed={expanded}
            aria-label={expanded ? "Exit full view" : "Expand to full view"}
            title={expanded ? "Exit full view" : "Expand to full view"}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button aria-label="Close viewer" onClick={() => ref.current?.close()}>
            <X />
          </button>
          </div>
        </header>
        <Exhibit key={item._id} item={item} view={view} person={person} step={step} />
      </div>
    </dialog>
  );
}

export function HeritageMediaViewer({
  item,
  siblings,
  person,
  children,
  label,
}: {
  item: HeritageItem;
  siblings: HeritageItem[];
  person?: string;
  children?: ReactNode;
  /** Visible caption under the preview; defaults to the title. Cards that already show the title pass a short action instead. */
  label?: string;
}) {
  const [route, setRoute] = useState<string | null>(null);
  const pathname = usePathname();
  const view = playable(item);
  const [failed, setFailed] = useState(false);
  if (!view) return null;
  const Icon = view.kind === "image" ? ImageIcon : view.kind === "pdf" ? FileText : Headphones;
  return (
    <>
      <button
        type="button"
        className="exhibit-trigger"
        aria-label={`Open ${view.kind}: ${item.title}`}
        aria-haspopup="dialog"
        onClick={() => setRoute(pathname)}
      >
        {children ??
          (view.thumbnailUrl && !failed ? (
            <LoadingImage src={view.thumbnailUrl} alt="" loading="lazy" onFail={() => setFailed(true)} />
          ) : (
            <Icon aria-hidden />
          ))}
        <span className="truncate">{label ?? item.title}</span>
      </button>
      {route && route === pathname && (
        <ViewerDialog
          items={siblings.filter(playable)}
          start={item._id}
          person={person}
          done={() => setRoute(null)}
        />
      )}
    </>
  );
}

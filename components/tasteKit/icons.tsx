// assist-taste-kit-icons v0.2.0 sha256:165797b4eb4d9c0d15004858e7366d5b8b9873a758b8447be526edc4c2d580f7
// Synced from assistwithlife shared/taste-kit/icons.tsx. Do not edit here; change it upstream and re-sync.
import type { CSSProperties, ReactNode } from "react";

/**
 * The Taste Kit glyph set: universal icons only, drawn on lucide's 24px grid so they sit beside
 * lucide icons in Tailwind sites and replace hand-drawn ones in plain-CSS sites. Stroke width
 * follows `--icon-stroke` (1.75 by default) through the `.awk-icon` class.
 */
export const TASTE_ICONS_VERSION = "0.2.0";

const PATHS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4.35-4.35",
  sort: "M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3",
  filter: "M4 5h16l-6 7.5V19l-4 1.5v-8L4 5Z",
  "view-table": "M4 5h16v14H4V5Zm0 5h16M4 15h16M10 5v14",
  "view-list": "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  "view-grid": "M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z",
  plus: "M12 5v14M5 12h14",
  more: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  share: "M12 3v12m0-12-4 4m4-4 4 4M6 11H5v10h14V11h-1",
  download: "M12 4v11m0 0-4-4m4 4 4-4M5 19h14",
  copy: "M9 9h11v11H9V9Zm-4 6H4V4h11v1",
  check: "m5 12.5 4.5 4.5L19 7",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  expand: "m6 9 6 6 6-6",
  collapse: "m6 15 6-6 6 6",
  open: "M5 12h14m0 0-6-6m6 6-6 6",
  close: "M6 6l12 12M18 6 6 18",
  back: "m15 6-6 6 6 6",
  calendar: "M5 6h14v14H5V6Zm0 5h14M9 3v4m6-4v4",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4.5V12l3 2",
  camera: "M4 8h3.5L9 5.5h6L16.5 8H20v11H4V8Zm8 2.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z",
  image: "M4 5h16v14H4V5Zm0 11 4.5-4.5 4 4L15 13l5 4.5M15.5 9.5h.01",
  video: "M3.5 6.5h12v11h-12v-11Zm12 4 5-3v9l-5-3",
  mic: "M12 3.5a3 3 0 0 0-3 3V12a3 3 0 0 0 6 0V6.5a3 3 0 0 0-3-3ZM6 11.5a6 6 0 0 0 12 0M12 17.5V21",
  file: "M14 3.5H6.5v17h11V7L14 3.5Zm0 0V7h3.5",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v5m0-8.5h.01",
  help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2.6 6.6a2.7 2.7 0 1 1 3.6 2.6c-.6.3-1 .8-1 1.5v.6m0 3h.01",
  ai: "M12 4.5c.5 3.6 2.4 5.5 6 6-3.6.5-5.5 2.4-6 6-.5-3.6-2.4-5.5-6-6 3.6-.5 5.5-2.4 6-6ZM18.5 3v3m-1.5-1.5h3",
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-7 16a7 7 0 0 1 14 0",
  source: "M6 4h9l3 3v13H6V4Zm3 7h6M9 15h6",
  depth: "M12 4 3.5 8.5 12 13l8.5-4.5L12 4Zm-8.5 8L12 16.5 20.5 12M3.5 15.5 12 20l8.5-4.5",
  context: "M15.5 7.5 8.6 14.4a2 2 0 0 0 2.8 2.8l7-7a4 4 0 0 0-5.66-5.66l-7 7a6 6 0 0 0 8.49 8.49L19 15.2",
  send: "M12 19V5m0 0-6 6m6-6 6 6",
  theme: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 0v16",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.5v2m0 15v2M2.5 12h2m15 0h2M5.3 5.3l1.4 1.4m10.6 10.6 1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4",
  moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z",
  feedback: "M5 5h14v11H9l-4 4V5Zm4 4h6m-6 3h4",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm7.4 3a7.4 7.4 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.2-1.3L14.4 3h-4l-.4 2.4a7.6 7.6 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2.2 1.3l.4 2.4h4l.4-2.4a7.6 7.6 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3Z",
  archive: "M4 5h16v4H4V5Zm1 4v10h14V9M10 13h4",
  edit: "M5 19h3.5L19 8.5 15.5 5 5 15.5V19Zm8.5-12 3.5 3.5",
  pause: "M8 5h3v14H8V5Zm5 0h3v14h-3V5Z",
  play: "M7 4.5 19 12 7 19.5v-15Z",
} as const;

export type TasteIconName = keyof typeof PATHS | "pro";
export const TASTE_ICON_NAMES = [...Object.keys(PATHS), "pro"] as TasteIconName[];

/** Filled glyphs read better solid at 12–20px; every other glyph is a stroke. */
const FILLED: ReadonlySet<string> = new Set(["play", "pause"]);

export function TasteIcon({
  name,
  size = 20,
  className,
  style,
}: {
  name: TasteIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  if (name === "pro") return <UniversalProDiamond size={size} decorative className={className} style={style} />;
  const filled = FILLED.has(name);
  return (
    <svg
      className={["awk-icon", className].filter(Boolean).join(" ")}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/**
 * The family's one Pro mark (Scott: "some sort of universally recognized pro icon… change the
 * color of it based on the site"). A faceted diamond in `currentColor`; `.awk-pro` tints it with
 * the site's accent ink, so every site shows the same shape in its own colour.
 */
export function UniversalProDiamond({
  size = 16,
  title = "Pro",
  decorative = false,
  withLabel = false,
  className,
  style,
}: {
  size?: number;
  title?: string;
  /** True when a visible word already says "Pro"; the glyph is then hidden from assistive tech. */
  decorative?: boolean;
  /** Show the word "Pro" beside the diamond. */
  withLabel?: boolean;
  className?: string;
  style?: CSSProperties;
}): ReactNode {
  const glyph = (
    <svg
      className="awk-pro-glyph"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      role={decorative || withLabel ? undefined : "img"}
      aria-label={decorative || withLabel ? undefined : title}
      aria-hidden={decorative || withLabel ? true : undefined}
      focusable="false"
    >
      <path d="M7 4h10l4 5.5L12 20 3 9.5 7 4Z" fill="currentColor" fillOpacity="0.16" />
      <path d="M3 9.5h18M7 4l2.5 5.5L12 20l2.5-10.5L17 4M9.5 9.5 12 4l2.5 5.5" />
    </svg>
  );
  return (
    <span className={["awk-pro", className].filter(Boolean).join(" ")} style={style} data-awk-pro="">
      {glyph}
      {withLabel ? <span className="awk-pro-word">{title}</span> : null}
    </span>
  );
}

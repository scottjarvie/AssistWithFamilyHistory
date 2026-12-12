import type { CSSProperties, ReactNode } from "react";
import type { IconTokens, SiteIconOverrides } from "./catalog";
import { accent, ink, soft, strokeWidth } from "./roles";
import { siteGlyphsBatch1 } from "./site-icons-batch1";
import { siteGlyphsBatch2 } from "./site-icons-batch2";
import { siteGlyphsBatch3 } from "./site-icons-batch3";

/** Set only the supplied roles, so a site can also inherit the rest from CSS. */
export function iconTokenStyle({ ink, accent, fillSoft, strokeWidth }: IconTokens = {}): CSSProperties {
  return {
    "--icon-ink": ink,
    "--icon-accent": accent,
    "--icon-fill-soft": fillSoft,
    "--icon-stroke-width": strokeWidth,
  } as CSSProperties;
}

export const starterGlyphs = {
  // Navigation & Shell
  "home": <>
    <path fill={soft} d="M4.3 9.8 12 3.3l7.7 6.5v8.9a2 2 0 0 1-2 2H6.3a2 2 0 0 1-2-2Z" />
    <path d="M2 11.7 12 3.3l10 8.4" />
    <path fill={accent} stroke="none" d="M9 18.65v-4.3a3 3 0 0 1 6 0v4.3Z" />
  </>,
  "back": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path stroke={accent} strokeWidth="2.15" d="M17 12H7m4.3-4.3L7 12l4.3 4.3" />
  </>,
  "forward": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path stroke={accent} strokeWidth="2.15" d="M7 12h10m-4.3-4.3L17 12l-4.3 4.3" />
  </>,
  "chevron-down": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path stroke={accent} strokeWidth="2.4" d="m7.6 10.1 4.4 4.4 4.4-4.4" />
  </>,
  "chevron-up": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path stroke={accent} strokeWidth="2.4" d="m7.6 13.9 4.4-4.4 4.4 4.4" />
  </>,
  "chevrons-vertical": <>
    <rect fill={soft} x="5.1" y="2.1" width="13.8" height="19.8" rx="6.9" />
    <path stroke={accent} strokeWidth="2" d="m9.2 9.95 2.8-2.8 2.8 2.8m-5.6 4.1 2.8 2.8 2.8-2.8" />
  </>,
  "sidebar-toggle": <>
    <rect fill={soft} x="2" y="4" width="20" height="16" rx="2.6" />
    <path d="M16.7 9.3 14 12l2.7 2.7" />
    <rect fill={accent} stroke="none" x="4.25" y="6.25" width="5.25" height="11.5" rx="1.1" />
  </>,
  "menu": <>
    <rect fill={soft} stroke="none" x="2.2" y="4" width="19.6" height="16" rx="3" />
    <path strokeWidth="1.8" d="M3.5 12h17M3.5 18.5h11" />
    <path stroke={accent} strokeWidth="2.7" d="M3.5 5.5h17" />
  </>,
  "profile": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <g fill={accent} stroke="none">
      <circle cx="12" cy="9" r="3.05" />
      <path d="M6.8 16.6c1.5-4.1 8.9-4.1 10.4 0a6.95 6.95 0 0 1-10.4 0Z" />
    </g>
  </>,
  "settings-gear": <>
    <path fill={soft} d="M10 2.5h4l.65 2.35 2 1.15 2.35-.6 2 3.45-1.7 1.85v2.6l1.7 1.85-2 3.45-2.35-.6-2 1.15L14 21.5h-4l-.65-2.35-2-1.15-2.35.6-2-3.45 1.7-1.85v-2.6L3 8.85 5 5.4l2.35.6 2-1.15Z" />
    <circle stroke={accent} strokeWidth="2.5" cx="12" cy="12" r="3.3" />
  </>,
  "question-deep": <>
    <path fill={soft} d="M12 2.6a9.3 9.3 0 0 1 0 18.6c-1.55 0-2.7-.33-3.95-.88L2.8 21.4l1.35-4.7A9.3 9.3 0 0 1 12 2.6Z" />
    <path stroke={accent} strokeWidth="2" d="M9.1 9.3c.65-3.45 5.85-3.2 5.85-.1 0 2.25-2.95 2.35-2.95 4.1" />
    <circle fill={accent} stroke="none" cx="12" cy="16.8" r="1.2" />
  </>,
  "more-dots": <>
    <rect fill={soft} x="2" y="6.4" width="20" height="11.2" rx="5.6" />
    <g fill={accent} stroke="none">
      <circle cx="6.6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="17.4" cy="12" r="1.6" />
    </g>
  </>,
  "external-link": <>
    <path fill={soft} d="M10.3 5H5.5A2.5 2.5 0 0 0 3 7.5v11A2.5 2.5 0 0 0 5.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-4.8" />
    <path stroke={accent} strokeWidth="2.15" d="M10.3 13.7 21 3m-7 0h7v7" />
  </>,
  "compass-discover": <>
    <circle fill={soft} cx="12" cy="12" r="9.55" />
    <path d="M12 2.5V4m0 16v1.5M2.5 12H4m16 0h1.5" />
    <path fill={ink} stroke="none" d="m6.7 17.3 2.75-6.5 3.75 3.75Z" />
    <path fill={accent} stroke="none" d="m17.3 6.7-2.75 6.5-3.75-3.75Z" />
  </>,
  "pin-location": <>
    <path d="M6.5 17.6C.4 19 .2 21.7 12 21.7s11.6-2.7 5.5-4.1" />
    <path fill={soft} d="M12 18.7c-2.35-2.15-6.95-6-6.95-9.7a6.95 6.95 0 0 1 13.9 0c0 3.7-4.6 7.55-6.95 9.7Z" />
    <circle fill={accent} stroke="none" cx="12" cy="9" r="3.05" />
  </>,
  "close": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path stroke={accent} strokeWidth="2.3" d="m8.3 8.3 7.4 7.4m0-7.4-7.4 7.4" />
  </>,

  // Collections, Filters & Views
  "view-table": <>
    <rect fill={soft} x="2.3" y="4" width="19.4" height="16" rx="2.3" />
    <path d="M2.3 14.7h19.4M9 10.5V20m6-9.5V20" />
    <rect fill={accent} stroke="none" x="4.35" y="6" width="15.3" height="2.65" rx=".7" />
  </>,
  "view-list": <>
    <rect fill={soft} stroke="none" x="1.6" y="2.7" width="6.2" height="18.6" rx="3.1" />
    <path strokeWidth="1.8" d="M10 5.8h11M10 12h11m-11 6.2h7" />
    <g fill={accent} stroke="none">
      <circle cx="4.7" cy="5.8" r="1.85" />
      <circle cx="4.7" cy="12" r="1.85" />
      <circle cx="4.7" cy="18.2" r="1.85" />
    </g>
  </>,
  "view-grid": <>
    <rect fill={soft} x="13.7" y="2.8" width="7.5" height="7.5" rx="1.85" />
    <rect fill={soft} x="2.8" y="13.7" width="7.5" height="7.5" rx="1.85" />
    <rect fill={soft} x="13.7" y="13.7" width="7.5" height="7.5" rx="1.85" />
    <rect fill={accent} stroke="none" x="2.05" y="2.05" width="9" height="9" rx="2.6" />
  </>,
  "view-map": <>
    <path fill={soft} d="m2.2 6.2 5.65-2.3v13.9l-5.65 2.3Zm13.95 0 5.65-2.3v13.9l-5.65 2.3Z" />
    <path fill={accent} stroke="none" d="m9.75 3.55 4.5 1.85v15.05l-4.5-1.85Z" />
  </>,
  "view-calendar": <>
    <rect fill={soft} x="2.8" y="4.6" width="18.4" height="16.4" rx="2.5" />
    <path d="M7.5 2.5v4m9-4v4M2.8 9.2h18.4" />
    <path stroke={accent} strokeWidth="2.7" d="M7.2 13.1h.01M12 13.1h.01m4.79 0h.01M7.2 17.1h.01m4.79 0h.01" />
  </>,
  "view-timeline": <>
    <path d="M5 7.2v2.9m0 3.8v3.3M10.5 4.9H21M10.5 12h6.8m-6.8 7.1h9.4" />
    <circle fill={soft} cx="5" cy="12" r="1.9" />
    <circle fill={soft} cx="5" cy="19.1" r="1.9" />
    <circle fill={accent} stroke="none" cx="5" cy="4.9" r="2.7" />
  </>,
  "filter-funnel": <>
    <path fill={soft} d="M3.3 4.2h17.4a.9.9 0 0 1 .65 1.55l-6.6 7.4a2 2 0 0 0-.5 1.3v3.9l-4.5 2.3v-6.2a2 2 0 0 0-.5-1.3l-6.6-7.4a.9.9 0 0 1 .65-1.55Z" />
    <path fill={accent} stroke="none" d="M6.2 6.6h11.6l-3 3.35H9.2Z" />
  </>,
  "sort-arrows": <>
    <rect fill={soft} stroke="none" x="3.8" y="4" width="6" height="16" rx="3" />
    <rect fill={soft} stroke="none" x="14.2" y="4" width="6" height="16" rx="3" />
    <path strokeWidth="1.9" d="M6.8 20V4L2.7 8.2M6.8 4l4.1 4.2" />
    <path stroke={accent} strokeWidth="2.35" d="M17.2 4v16l4.1-4.2M17.2 20l-4.1-4.2" />
  </>,
  "search": <>
    <circle fill={soft} cx="10.1" cy="10.1" r="7.45" />
    <path d="M5.9 10.1a4.2 4.2 0 0 1 4.2-4.2m5.4 9.6 2 2" />
    <path stroke={accent} strokeWidth="3.6" d="m17.3 17.3 3.3 3.3" />
  </>,
  "group-by": <>
    <path d="M5 6v11.7A1.3 1.3 0 0 0 6.3 19H10M5 12h5" />
    <rect fill={soft} x="10" y="10" width="11" height="4" rx="1.4" />
    <rect fill={soft} x="10" y="17" width="8" height="4" rx="1.4" />
    <rect fill={accent} stroke="none" x="2.6" y="2.5" width="14.5" height="4.6" rx="1.5" />
  </>,
  "select-all": <>
    <path fill={soft} d="M7.4 5a2.5 2.5 0 0 1 2.5-2.5h9.1A2.5 2.5 0 0 1 21.5 5v9.1a2.5 2.5 0 0 1-2.5 2.5" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M5 7.3h9.2a2.5 2.5 0 0 1 2.5 2.5V19a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 19V9.8A2.5 2.5 0 0 1 5 7.3ZM5.5 15l2.4 2.4a1 1 0 0 0 1.45 0l4.45-4.8a1 1 0 0 0-1.46-1.36l-3.75 4.04-1.68-1.69A1 1 0 0 0 5.5 15Z" />
  </>,
  "select-row": <>
    <rect fill={soft} x="1.9" y="6" width="20.2" height="12" rx="2.5" />
    <path d="M14.1 12h4.5" />
    <path stroke={accent} strokeWidth="2.1" d="m5.1 12.1 2.05 2.05 4-4.3" />
  </>,
  "columns": <>
    <rect fill={soft} x="2" y="4" width="4.45" height="16" rx="1.45" />
    <rect fill={soft} x="17.55" y="4" width="4.45" height="16" rx="1.45" />
    <rect fill={accent} stroke="none" x="9" y="3.25" width="6" height="17.5" rx="2.2" />
  </>,
  "bookmark": <>
    <path fill={soft} d="M5 21.5V5a2.4 2.4 0 0 1 2.4-2.4h9.2A2.4 2.4 0 0 1 19 5v16.5l-7-4.7Z" />
    <path fill={accent} stroke="none" d="m12 5.8 1.45 2.75 3.1.5-2.25 2.2.5 3.1L12 12.9l-2.8 1.45.5-3.1-2.25-2.2 3.1-.5Z" />
  </>,
  "archive": <>
    <path fill={soft} d="M4 9.9h16v8.4a2.4 2.4 0 0 1-2.4 2.4H6.4A2.4 2.4 0 0 1 4 18.3Z" />
    <path d="M9.3 14h5.4" />
    <rect fill={accent} stroke="none" x="1.9" y="3" width="20.2" height="4.9" rx="1.6" />
  </>,
  "tag": <>
    <path fill={soft} d="M2.7 5A2.3 2.3 0 0 1 5 2.7h6.2q1 0 1.7.7l8.1 8.1a2.2 2.2 0 0 1 0 3.1L14.6 21a2.2 2.2 0 0 1-3.1 0l-8.1-8.1q-.7-.7-.7-1.7Z" />
    <circle fill={ink} stroke="none" cx="7.4" cy="7.4" r="1.6" />
    <path stroke={accent} strokeWidth="2.5" d="m10.6 15.7 5.1-5.1" />
  </>,

  // Media Capture & Queue Intake
  "camera-shutter": <>
    <path fill={soft} d="M2 9a2.6 2.6 0 0 1 2.6-2.6h1.7c.7 0 1-.3 1.4-1l.45-.8C8.5 4 9 3.7 9.8 3.7h4.4c.8 0 1.3.3 1.65.9l.45.8c.4.7.7 1 1.4 1h1.7A2.6 2.6 0 0 1 22 9v8.5a2.6 2.6 0 0 1-2.6 2.6H4.6A2.6 2.6 0 0 1 2 17.5Z" />
    <circle fill={ink} stroke="none" cx="18.7" cy="9.6" r="1" />
    <g fill={accent} stroke="none">
      <path d="M6.92 12.36a5.1 5.1 0 0 1 6.99-4.29l-.26 3.24a2.22 2.22 0 0 0-3.28-.03Z" />
      <path transform="rotate(120 12 12.8)" d="M6.92 12.36a5.1 5.1 0 0 1 6.99-4.29l-.26 3.24a2.22 2.22 0 0 0-3.28-.03Z" />
      <path transform="rotate(240 12 12.8)" d="M6.92 12.36a5.1 5.1 0 0 1 6.99-4.29l-.26 3.24a2.22 2.22 0 0 0-3.28-.03Z" />
    </g>
  </>,
  "voice-mic": <>
    <path fill={soft} stroke="none" d="M5 10.4h14v.5a7 7 0 0 1-14 0Z" />
    <path d="M5 10.4v.5a7 7 0 0 0 14 0v-.5" />
    <path d="M12 18v3.4m-3.3 0h6.6" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M7.8 6.4a4.2 4.2 0 1 1 8.4 0v4.5a4.2 4.2 0 0 1-8.4 0ZM10.6 6a.7.7 0 0 0 0 1.4h2.8a.7.7 0 0 0 0-1.4ZM10.6 8.85a.7.7 0 0 0 0 1.4h2.8a.7.7 0 0 0 0-1.4Z" />
  </>,
  "video-walkthrough": <>
    <rect fill={soft} x="1.9" y="5.4" width="14.2" height="13.2" rx="2.6" />
    <path fill={accent} stroke="none" d="M18 9.2 21 7a.8.8 0 0 1 1.3.65v8.7A.8.8 0 0 1 21 17l-3-2.2ZM7.1 9.1a.7.7 0 0 1 1.05-.6l4.65 2.9a.7.7 0 0 1 0 1.2l-4.65 2.9a.7.7 0 0 1-1.05-.6Z" />
  </>,
  "photo-library": <>
    <path d="m5.5 5.3 12.7-2.5a1.9 1.9 0 0 1 2.2 1.5l1.9 10.2a2 2 0 0 1-.6 1.9" />
    <rect fill={soft} x="2" y="7.8" width="17.2" height="13.1" rx="2.4" />
    <circle fill={ink} stroke="none" cx="6.6" cy="12" r="1.45" />
    <path fill={accent} stroke="none" d="m4.1 18.8 3-3a1 1 0 0 1 1.4 0l1.1 1.1 3.4-4.2q.7-.9 1.5.1l2.6 3.6v2.4Z" />
  </>,
  "audio-file": <>
    <path fill={soft} d="M6.1 2.5h8.1l5.9 5.9v10.7a2.4 2.4 0 0 1-2.4 2.4H6.1a2.4 2.4 0 0 1-2.4-2.4V4.9a2.4 2.4 0 0 1 2.4-2.4Z" />
    <path d="M14 2.7v4.4a1.5 1.5 0 0 0 1.5 1.5h4.4" />
    <path stroke={accent} strokeWidth="1.9" d="M7.1 12.9v2.4m3.2-5.2v8m3.2-6.7v5.4m3.2-3.9v2.4" />
  </>,
  "file-attachment": <>
    <path fill={soft} d="M6.1 2.5h8.1l5.9 5.9v10.7a2.4 2.4 0 0 1-2.4 2.4H6.1a2.4 2.4 0 0 1-2.4-2.4V4.9a2.4 2.4 0 0 1 2.4-2.4Z" />
    <path d="M14 2.7v4.4a1.5 1.5 0 0 0 1.5 1.5h4.4" />
    <path stroke={accent} strokeWidth="1.8" d="M15 12v2.3a3.8 3.8 0 0 1-7.6 0V9.6a1.9 1.9 0 0 1 3.8 0v4.8" />
  </>,
  "upload": <>
    <path fill={soft} d="M7.3 17.8h-.7a4.7 4.7 0 0 1-.55-9.37 6.05 6.05 0 0 1 11.97.87 4.25 4.25 0 0 1-.62 8.5h-.7" />
    <path stroke={accent} strokeWidth="2.2" d="M12 21V10.3m-3.6 3.6 3.6-3.6 3.6 3.6" />
  </>,
  "queue-inbox": <>
    <path fill={soft} d="m2.3 13.3 2.9-7.8a2.3 2.3 0 0 1 2.2-1.55h9.2a2.3 2.3 0 0 1 2.2 1.55l2.9 7.8V18a2.3 2.3 0 0 1-2.3 2.3H4.6A2.3 2.3 0 0 1 2.3 18Z" />
    <path d="M2.3 13.3h5.2l1.6 2.6h5.8l1.6-2.6h5.2" />
    <path stroke={accent} strokeWidth="1.9" d="M9 7.35h6m-7 3.15h8" />
  </>,
  "capture-note": <>
    <path fill={soft} d="M3 5.2A2.2 2.2 0 0 1 5.2 3h13.6A2.2 2.2 0 0 1 21 5.2v8.6L13.8 21H5.2A2.2 2.2 0 0 1 3 18.8Z" />
    <path d="M7 7.5h9.5M7 11.2h4.25" />
    <path fill={accent} stroke="none" d="M13 18.9v-4.3a1.6 1.6 0 0 1 1.6-1.6h4.3Z" />
  </>,
  "record-stop": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <rect fill={accent} stroke="none" x="7.8" y="7.8" width="8.4" height="8.4" rx="1.6" />
  </>,
  "play-preview": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path fill={accent} stroke="none" d="M9 7.8a.95.95 0 0 1 1.45-.8l6.55 4.2a.95.95 0 0 1 0 1.6L10.45 17A.95.95 0 0 1 9 16.2Z" />
  </>,
  "camera-flip": <>
    <path fill={soft} d="M2 9a2.6 2.6 0 0 1 2.6-2.6h1.7c.7 0 1-.3 1.4-1l.45-.8C8.5 4 9 3.7 9.8 3.7h4.4c.8 0 1.3.3 1.65.9l.45.8c.4.7.7 1 1.4 1h1.7A2.6 2.6 0 0 1 22 9v8.5a2.6 2.6 0 0 1-2.6 2.6H4.6A2.6 2.6 0 0 1 2 17.5Z" />
    <path stroke={accent} strokeWidth="1.8" d="M7.65 11.35a4.65 4.65 0 0 1 8.8 0m-.1 2.9a4.65 4.65 0 0 1-8.8 0" />
    <path stroke={accent} strokeWidth="1.8" d="M16.55 8.5v2.85H13.7m-6.25 5.75v-2.85h2.85" />
  </>,
  "annotate-image": <>
    <path fill={soft} d="M10 18.1H4.3A2.3 2.3 0 0 1 2 15.8V5.9a2.3 2.3 0 0 1 2.3-2.3h11.8a2.3 2.3 0 0 1 2.3 2.3v3" />
    <path d="m2.4 15.9 4.3-4.1 2.35 2.3 3.9-4.1 1.65 1.7" />
    <circle fill={ink} stroke="none" cx="6.8" cy="8.1" r="1.4" />
    <path fill={accent} stroke="none" d="m11.65 21.6.8-3.85 6.9-6.9a1.1 1.1 0 0 1 1.55 0l1.5 1.5a1.1 1.1 0 0 1 0 1.55l-6.9 6.9Z" />
  </>,
  "intake-send": <>
    <path fill={soft} d="M20.4 2.55 2.65 9.9a.75.75 0 0 0 0 1.4l6.65 2.35Z" />
    <path fill={accent} stroke="none" d="M22.25 3.95 11 15.2l2.35 6.35a.95.95 0 0 0 1.8 0Z" />
  </>,

  // AI, Trust & Provenance
  "ai-connect": <>
    <g transform="translate(.85 .85) rotate(-42 12 12)">
      <rect fill={soft} stroke="none" x="2.2" y="7.6" width="19.6" height="8.8" rx="4.4" />
      <path d="M10 7.6H6.6a4.4 4.4 0 1 0 0 8.8H10m4 0h3.4a4.4 4.4 0 1 0 0-8.8H14" />
      <path d="M8 12h8" />
    </g>
    <path fill={accent} stroke="none" d="M5.7 1.4C6.45 4.5 7 5.1 10 5.9c-3 .8-3.55 1.4-4.3 4.5C4.9 7.3 4.4 6.7 1.4 5.9c3-.8 3.5-1.4 4.3-4.5Z" />
  </>,
  "ai-provenance": <>
    <path fill={soft} stroke="none" d="M10.5 21H5.2a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8.4l4.2 4.2v1.2A6.85 6.85 0 0 0 10.5 19Z" />
    <path d="M10.5 21H5.2a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8.4l4.2 4.2v1.2" />
    <path d="M13.3 3.2v3.5a.8.8 0 0 0 .8.8h3.4M6.7 8h3M6.7 11.4h2M19 18.6l2.9 2.9" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M21.1 15a5.1 5.1 0 1 1-10.2 0 5.1 5.1 0 1 1 10.2 0Zm-7.8.65 1.55 1.55a.8.8 0 0 0 1.15 0l2.85-3.1a.8.8 0 0 0-1.2-1.1l-2.3 2.5-1-1a.8.8 0 0 0-1.05 1.15Z" />
  </>,
  "pro-diamond": <>
    <path fill={soft} d="M2.5 9.6 6.6 4h10.8l4.1 5.6L12 20.5Z" />
    <path d="M2.5 9.6h19M7.3 9.5 12 4l4.7 5.5" />
    <path fill={accent} stroke="none" d="M8.35 11.4h7.3L12 17.9Z" />
  </>,
  "access-scope": <>
    <path fill={soft} d="M12 2.3c2.7 1.6 5.65 2.65 8 3.05v5.25c0 5.55-3.45 9.1-8 11.1-4.55-2-8-5.55-8-11.1V5.35c2.35-.4 5.3-1.45 8-3.05Z" />
    <path fill={accent} stroke="none" d="M10.6 12.3a2.85 2.85 0 1 1 2.8 0l.9 4H9.7Z" />
  </>,
  "access-revoke": <>
    <path fill={soft} d="M12 2.3c2.7 1.6 5.65 2.65 8 3.05v5.25c0 5.55-3.45 9.1-8 11.1-4.55-2-8-5.55-8-11.1V5.35c2.35-.4 5.3-1.45 8-3.05Z" />
    <path stroke={accent} strokeWidth="2.25" d="m8.85 8.15 6.3 6.3m0-6.3-6.3 6.3" />
  </>,
  "source-citation": <>
    <path fill={soft} d="M2 5.1Q7.6 3.15 12 6.2q4.4-3.05 10-1.1v14q-5.6-1.95-10 1.1-4.4-3.05-10-1.1ZM12 6.2v14" />
    <path d="M5 9q2-.25 4 .6M5 12.6q2-.25 4 .6" />
    <path fill={accent} stroke="none" d="M14.55 7.4q2.15-.95 4.9-.6v7.5L17 12.75l-2.45 1.85Z" />
  </>,
  "confidence": <>
    <path fill={soft} d="M2.4 17.9V15a9.6 9.6 0 0 1 19.2 0v2.9" />
    <path d="M5.2 8.2 6.5 9.5M12 5.4v1.9M18.8 8.2l-1.3 1.3M2.4 15h2.1m15 0h2.1" />
    <path fill={accent} stroke="none" d="m15.65 10.55-1.4 6.6a2.4 2.4 0 1 1-4.05-2.05Z" />
  </>,
  "proposal": <>
    <path fill={soft} d="M12 3.6H5.8A2.3 2.3 0 0 0 3.5 5.9V19a2.3 2.3 0 0 0 2.3 2.3h10.1a2.3 2.3 0 0 0 2.3-2.3v-6.8" />
    <path d="M7.4 8.7H11m-3.6 8.1h4.5" />
    <path stroke={accent} strokeWidth="2.1" d="M7.4 12.75h6.9" />
    <path transform="translate(12 .1)" fill={accent} stroke="none" d="M5.7 1.4C6.45 4.5 7 5.1 10 5.9c-3 .8-3.55 1.4-4.3 4.5C4.9 7.3 4.4 6.7 1.4 5.9c3-.8 3.5-1.4 4.3-4.5Z" />
  </>,
  "decision-person": <>
    <path fill={soft} d="M5.5 21c.35-3.2 2.8-4.85 6.5-4.85s6.15 1.65 6.5 4.85Z" />
    <circle fill={soft} cx="12" cy="10.35" r="3.2" />
    <path stroke={accent} strokeWidth="2" d="M6.2 10.3 3 3.9m-.75 4.65L3 3.9h4.7m10.1 6.4L21 3.9m.75 4.65L21 3.9h-4.7" />
  </>,
  "verified": <>
    <path fill={soft} d="M8.55 3.7a4.4 4.4 0 0 1 6.9 0 4.4 4.4 0 0 1 4.85 4.85 4.4 4.4 0 0 1 0 6.9 4.4 4.4 0 0 1-4.85 4.85 4.4 4.4 0 0 1-6.9 0 4.4 4.4 0 0 1-4.85-4.85 4.4 4.4 0 0 1 0-6.9A4.4 4.4 0 0 1 8.55 3.7Z" />
    <path stroke={accent} strokeWidth="2.5" d="m7.5 12.1 3.05 3.05 6.05-6.3" />
  </>,
  "provenance-history": <>
    <path fill={soft} d="M3.3 8.5a9.35 9.35 0 1 1-.15 6.6" />
    <path d="M3.1 4v4.8h4.8" />
    <g fill={accent} stroke="none">
      <circle cx="12.4" cy="9.2" r="2.6" />
      <path d="M7.55 17.05c.2-2.65 2.55-3.8 4.85-3.8s4.65 1.15 4.85 3.8Z" />
    </g>
  </>,
  "ai-follow-up": <>
    <path fill={soft} d="M11.8 5H5.2A2.7 2.7 0 0 0 2.5 7.7v7.6A2.7 2.7 0 0 0 5.2 18h.55v3.7L10.6 18h6.3a2.7 2.7 0 0 0 2.7-2.7v-3.5" />
    <path d="M6.4 9.7h5.4m-5.4 4.1h8.1" />
    <path transform="translate(12 .1)" fill={accent} stroke="none" d="M5.7 1.4C6.45 4.5 7 5.1 10 5.9c-3 .8-3.55 1.4-4.3 4.5C4.9 7.3 4.4 6.7 1.4 5.9c3-.8 3.5-1.4 4.3-4.5Z" />
  </>,

  // Everyday Actions, Copy & Time
  "plus-add": <>
    <rect fill={soft} x="2.9" y="2.9" width="18.2" height="18.2" rx="4.6" />
    <path stroke={accent} strokeWidth="2.5" d="M7 12h10m-5-5v10" />
  </>,
  "share-action": <>
    <path fill={soft} d="M7.3 9H5.8a2.4 2.4 0 0 0-2.4 2.4v7.5a2.4 2.4 0 0 0 2.4 2.4h12.4a2.4 2.4 0 0 0 2.4-2.4v-7.5A2.4 2.4 0 0 0 18.2 9h-1.5" />
    <path stroke={accent} strokeWidth="2.15" d="M12 15.4V2.6m-4 4 4-4 4 4" />
  </>,
  "download-export": <>
    <path fill={soft} d="M2.9 14.7h4.6l1.7 2.6h5.6l1.7-2.6h4.6v4.1a2.2 2.2 0 0 1-2.2 2.2H5.1a2.2 2.2 0 0 1-2.2-2.2Z" />
    <path stroke={accent} strokeWidth="2.15" d="M12 2.7v10.9m-4-4 4 4 4-4" />
  </>,
  "copy-clipboard": <>
    <path d="M7.6 4.7a2.3 2.3 0 0 1 2.3-2.3h8.7a2.3 2.3 0 0 1 2.3 2.3v9.6a2.3 2.3 0 0 1-2.3 2.3" />
    <rect fill={soft} x="3.1" y="6.9" width="13.2" height="14.7" rx="2.3" />
    <path stroke={accent} strokeWidth="1.95" d="M6.7 12h6m-6 4.3h4.15" />
  </>,
  "refresh-sync": <>
    <circle fill={soft} stroke="none" cx="12" cy="12" r="8.7" />
    <path strokeWidth="1.8" d="M3.3 10.1A8.9 8.9 0 0 1 18.7 6l2.1 2.4m-.1 5.5A8.9 8.9 0 0 1 5.3 18l-2.1-2.4" />
    <path stroke={accent} strokeWidth="2.3" d="M20.8 3.3v5.5h-5.5M3.2 20.7v-5.5h5.5" />
  </>,
  "clock-timeago": <>
    <path fill={soft} d="M3.3 8.5a9.35 9.35 0 1 1-.15 6.6" />
    <path d="M3.1 4v4.8h4.8" />
    <path stroke={accent} strokeWidth="2.15" d="M12 6.9V12l3.65 2.35" />
  </>,
  "pencil-edit": <>
    <path fill={soft} d="m2.6 21.4 1.35-5.9 10.4-10.4 4.55 4.55-10.4 10.4Z" />
    <path d="m4 15.5 4.5 4.5M14 21h7" />
    <path fill={accent} stroke="none" d="m15.5 3.6 .85-.85a2.4 2.4 0 0 1 3.4 0l1.5 1.5a2.4 2.4 0 0 1 0 3.4l-.85.85Z" />
  </>,
  "save-confirm": <>
    <path fill={soft} d="M5.1 3h11.1L21 7.8v11.1a2.1 2.1 0 0 1-2.1 2.1H5.1A2.1 2.1 0 0 1 3 18.9V5.1A2.1 2.1 0 0 1 5.1 3Z" />
    <path d="M7 20.9v-6.1a1.4 1.4 0 0 1 1.4-1.4h7.2a1.4 1.4 0 0 1 1.4 1.4v6.1" />
    <path fill={accent} stroke="none" d="M7 5h8v4a1.2 1.2 0 0 1-1.2 1.2H8.2A1.2 1.2 0 0 1 7 9Z" />
  </>,
  "delete": <>
    <path fill={soft} d="M5.2 9.1h13.6L18 19.4a2.1 2.1 0 0 1-2.1 1.9H8.1A2.1 2.1 0 0 1 6 19.4Z" />
    <path d="M8.8 5.6V3.8a1.5 1.5 0 0 1 1.5-1.5h3.4a1.5 1.5 0 0 1 1.5 1.5v1.8m-5.4 6.5.25 5.6m4.15-5.6-.25 5.6" />
    <path stroke={accent} strokeWidth="2.5" d="M4 5.7h16" />
  </>,
  "undo": <>
    <path fill={soft} d="M3 8.5h12.3a5.4 5.4 0 0 1 0 10.8H8" />
    <path stroke={accent} strokeWidth="2.4" d="m8 3.5-5 5 5 5" />
  </>,
  "redo": <>
    <path fill={soft} d="M21 8.5H8.7a5.4 5.4 0 0 0 0 10.8H16" />
    <path stroke={accent} strokeWidth="2.4" d="m16 3.5 5 5-5 5" />
  </>,
  "duplicate": <>
    <path d="M15.8 5a2.4 2.4 0 0 0-2.4-2.4H5A2.4 2.4 0 0 0 2.6 5v8.4A2.4 2.4 0 0 0 5 15.8" />
    <rect fill={soft} x="7.4" y="7.4" width="14" height="14" rx="2.6" />
    <path stroke={accent} strokeWidth="2.15" d="M11 14.4h6.8m-3.4-3.4v6.8" />
  </>,
  "link-chain": <>
    <g transform="rotate(-42 12 12)">
      <rect fill={soft} stroke="none" x="1" y="7.5" width="22" height="9" rx="4.5" />
      <path d="M10 7.5H5.5a4.5 4.5 0 0 0 0 9H10m4 0h4.5a4.5 4.5 0 0 0 0-9H14" />
      <path stroke={accent} strokeWidth="2.4" d="M7.4 12h9.2" />
    </g>
  </>,
  "unlink": <>
    <g transform="rotate(-42 12 12)">
      <path fill={soft} d="M8 7.5H5.5a4.5 4.5 0 0 0 0 9H8m8 0h2.5a4.5 4.5 0 0 0 0-9H16" />
      <path stroke={accent} strokeWidth="1.95" d="M12 4.6v3.7m0 7.4v3.7M6.9 12h2.15m5.9 0h2.15" />
    </g>
  </>,
  "calendar-date": <>
    <rect fill={soft} x="2.8" y="4.6" width="18.4" height="16.4" rx="2.5" />
    <path d="M7.5 2.5v4m9-4v4M2.8 9.2h18.4" />
    <path stroke={accent} strokeWidth="2.1" d="m8.1 15 2.7 2.7 5.1-5.3" />
  </>,
  "check-complete": <>
    <circle fill={soft} cx="12" cy="12" r="9.4" />
    <path stroke={accent} strokeWidth="2.35" d="m7.5 12.1 3.05 3.05 6.05-6.3" />
  </>,
} satisfies Record<string, ReactNode>;

/** Crafted site pack glyphs, keyed by their catalog slot ID. Each batch lives in its own module. */
export const siteGlyphs: Readonly<Record<string, ReactNode>> = {
  ...siteGlyphsBatch1,
  ...siteGlyphsBatch2,
  ...siteGlyphsBatch3,
};

/** The crafted glyph for a Shared Core or site pack slot, or null while the slot is planned. */
export function starterGlyph(id: string): ReactNode {
  if (Object.hasOwn(starterGlyphs, id)) return starterGlyphs[id as keyof typeof starterGlyphs];
  return Object.hasOwn(siteGlyphs, id) ? siteGlyphs[id] : null;
}

/** Palette defaults are applied first. A single glyph may opt into a different token value. */
export function resolveIconTokens(id: string, site?: SiteIconOverrides) {
  const tweaks = site?.overrides;
  const tweak = tweaks && Object.hasOwn(tweaks, id) ? tweaks[id] : undefined;
  return { tokens: { ...site?.palette, ...tweak }, tweak };
}

export function PackIcon({ id, siteOverrides, size = 24, label, className }: {
  id: string;
  siteOverrides?: SiteIconOverrides;
  size?: number;
  label?: string;
  className?: string;
}) {
  const glyph = starterGlyph(id);
  if (!glyph) return null;
  const { tokens } = resolveIconTokens(id, siteOverrides);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size}
      fill="none" stroke={ink} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      focusable="false" role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}
      className={className} style={iconTokenStyle(tokens)}>
      {label && <title>{label}</title>}
      {glyph}
    </svg>
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A photo-free avatar for a record title. It inherits the same four theme roles as PackIcon. */
export function SmartAvatar({ name, size = 32, label, tokens }: {
  name: string;
  size?: number;
  label?: string;
  tokens?: IconTokens;
}) {
  const words = name.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  const initials = words.slice(0, 2).map((word) => graphemes.segment(word.replace(/^[^\p{L}\p{N}]+/u, ""))[Symbol.iterator]().next().value?.segment).join("").toLocaleUpperCase();
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width={size} height={size}
      focusable="false" role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true}
      style={iconTokenStyle(tokens)}>
      <rect x="2.5" y="2.5" width="27" height="27" rx="9" fill={soft} stroke={ink} strokeWidth={strokeWidth} />
      <path d="M8 24c2.5-2.2 5.2-3.3 8-3.3s5.5 1.1 8 3.3a5 5 0 0 1-4 2H12a5 5 0 0 1-4-2Z" fill={accent} />
      {initials
        ? <text x="16" y="19.2" textAnchor="middle" fill={ink}
            fontFamily="system-ui, sans-serif" fontSize="9.5" fontWeight="700">{initials}</text>
        : <circle cx="16" cy="14" r="3" fill={accent} stroke={ink} strokeWidth={strokeWidth} />}
    </svg>
  );
}

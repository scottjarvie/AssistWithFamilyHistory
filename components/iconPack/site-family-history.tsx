import type { ReactNode } from "react";
import { accent, ink, soft } from "./roles";

// Family History site pack: archive folio and lineage diagrams.
// Every ink and soft layer paints before the accents; avatar slots sit on the shared rounded tile.
const tile = <rect fill={soft} x="2.5" y="2.5" width="19" height="19" rx="6" />;

export const familyHistoryGlyphs = {
  // Family History · portrait mounts, register pages and lineage branches
  "family-history-person-record": <>
    <rect fill={soft} x="2.45" y="4.1" width="19.1" height="15.8" rx="2" />
    <path d="M13.65 8.4h4.7m-4.7 3.6h4.7m-4.7 3.6h2.6" />
    <circle fill={accent} stroke="none" cx="8.1" cy="9.45" r="2.75" />
    <path fill={accent} stroke="none" d="M4.45 16.85c.25-4.65 7.05-4.65 7.3 0q-3.65 1.3-7.3 0Z" />
  </>,
  "family-history-family-tree": <>
    <path d="M12 8v3.6m-6.6 3.1v-1.3q0-1.8 1.8-1.8h9.6q1.8 0 1.8 1.8v1.3" />
    <rect fill={soft} x="2.1" y="14.8" width="6.6" height="6.4" rx="2" />
    <rect fill={soft} x="15.3" y="14.8" width="6.6" height="6.4" rx="2" />
    <path fill={accent} stroke="none" d="M12 8.7Q4.65 9.5 4.85 3q5.5-.3 7.15 5.7Zm.7-2Q12.6 1.1 19.6 1.55 19.25 8 13.4 8.5Z" />
  </>,
  "family-history-parent-child": <>
    <circle fill={soft} cx="8.2" cy="6.4" r="3.7" />
    <path fill={soft} d="M11.05 19.6H3.7q-1.3 0-1.3-1.3a5.85 5.85 0 0 1 10.2-3.9" />
    <circle fill={accent} stroke="none" cx="17.3" cy="11.25" r="2.9" />
    <path fill={accent} stroke="none" d="M12.35 20.65a4.95 4.95 0 0 1 9.9 0q-4.95 1.85-9.9 0Z" />
  </>,
  "family-history-marriage": <>
    <circle fill={soft} cx="8.25" cy="13.8" r="6.05" />
    <circle cx="15.75" cy="13.8" r="6.05" />
    <path fill={accent} stroke="none" d="M16 6.1 12.35 2.95l1.4-1.6h4.5l1.4 1.6Z" />
  </>,
  "family-history-birth": <>
    <path fill={soft} d="M2.4 11.9h19.2a6.5 6.5 0 0 1-6.5 6.5H8.9a6.5 6.5 0 0 1-6.5-6.5Z" />
    <path d="M8.3 18.7 7 21m8.7-2.3L17 21M4 20.5q8 2.55 16 0" />
    <path fill={accent} stroke="none" d="M2.45 9.9Q3 2.65 11.1 2v7.9ZM16.4 6.3c-1.95-2.45-5.25.65 0 3.65 5.25-3 1.95-6.1 0-3.65Z" />
  </>,
  "family-history-death": <>
    <path fill={soft} d="M5.35 19.4V9a6.65 6.65 0 1 1 13.3 0v10.4Z" />
    <path d="M2.8 21.4v-2.3h18.4v2.3" />
    <path fill={accent} stroke="none" d="M11.3 16.95Q8 11.3 15.8 6.1q1.5 8-3.2 9.35l1.1-4.6ZM10.5 12.1q-3.6-.25-3.2-4.6 3.45.6 3.2 4.6Z" />
  </>,
  "family-history-census": <>
    <rect fill={soft} x="2.5" y="3.4" width="19" height="17.2" rx="1.65" />
    <path d="M2.8 8h18.4M8.3 3.5v4.35m0 6v6.45M3 14.1h18M5.3 17.35h.15m6.2 0h5.1" />
    <rect fill={accent} stroke="none" x="4.45" y="9.7" width="15.1" height="2.75" rx=".55" />
  </>,
  "family-history-parish-register": <>
    <path fill={soft} d="M2 5q5-2.15 10 .85Q17 2.85 22 5v14q-5-2.15-10 .85Q7 16.85 2 19ZM12 5.85v14" />
    <path strokeWidth="1.3" d="M14.9 8.9q2.25-.9 4.2-.6m-4.2 3.85q2.25-.9 4.2-.6m-4.2 3.85q1.25-.6 2.5-.6" />
    <path fill={accent} stroke="none" d="M6 7h2v2.3h2v2H8v4H6v-4H4v-2h2Z" />
  </>,
  "family-history-record-match": <>
    <path fill={soft} d="M7.4 19.5H3.85q-1.65 0-1.65-1.65V4.75q0-1.6 1.65-1.6h7.65q1.5 0 1.5 1.6V10" />
    <path d="M5.3 7h4.55M5.3 10.5h3.1" />
    <circle fill={soft} cx="18.5" cy="6.7" r="2.8" />
    <path d="M17.85 11.55q3.35-.4 4.25 3.1" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M19.6 17.15a5.25 5.25 0 1 1-10.5 0 5.25 5.25 0 1 1 10.5 0Zm-8.7.25 2.85 2.65L17.9 15.4l-1.3-1.1-3 3.3-1.5-1.4Z" />
  </>,
  "family-history-source-conflict": <>
    <path fill={soft} d="M5.35 18H3.35q-1.4 0-1.4-1.4V4.5q0-1.4 1.4-1.4H9q1.4 0 1.4 1.4v5.1m8.25 8.4h2q1.4 0 1.4-1.4V4.5q0-1.4-1.4-1.4H15q-1.4 0-1.4 1.4v5.1" />
    <path strokeWidth="1.35" d="M4.4 7H8m-3.6 3.4h2.4M16 7h3.6m-2.4 3.4h2.4" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M11.05 11.15q.95-1.7 1.9 0l5.65 9.4q.85 1.45-.9 1.45H6.3q-1.75 0-.9-1.45ZM11.2 14v3.8h1.6V14Zm1.7 5.6a.9.9 0 1 1-1.8 0 .9.9 0 0 1 1.8 0Z" />
  </>,
  "family-history-ancestor-place": <>
    <path fill={soft} d="M4.8 5.95 2 7v14l6.4-2.65 7.2 2.65L22 18.35v-14L19.6 5.4" />
    <path d="M8.4 18.1v-3m7.2 5.6v-5.6" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12 16.95Q6.4 11 6.4 7.6a5.6 5.6 0 1 1 11.2 0q0 3.4-5.6 9.35Zm0-10.7c-2-2.2-5.35.75 0 4.25 5.35-3.5 2-6.45 0-4.25Z" />
  </>,
  "family-history-avatar-person": <>
    {tile}
    <ellipse strokeWidth="1.2" cx="12" cy="12" rx="6.55" ry="7.7" />
    <path fill={accent} stroke="none" d="M8.05 16.45q.4-1.75 2.35-2.55l.2-1.2C7.75 9.9 9.9 6.4 12.2 6.6q2.65.1 2.9 2.65l.95 1.7-.95.3q-.1 2.05-2.1 1.75l.3 1.25q1.85 1.05 2.05 2.7-3.9 2.75-7.3-.5Z" />
  </>,
  "family-history-avatar-household": <>
    {tile}
    <path strokeWidth="1.35" d="M4.95 10.4 12 5l7.05 5" />
    <circle fill={ink} stroke="none" cx="8.75" cy="12" r="1.95" />
    <path fill={ink} stroke="none" d="M5.4 17.75q.3-3.05 2.95-3.05t2.95 3.05Z" />
    <circle fill={accent} stroke="none" cx="15.25" cy="12" r="1.95" />
    <path fill={accent} stroke="none" d="M12.7 17.75q.3-3.05 2.95-3.05t2.95 3.05Z" />
  </>,
  "family-history-avatar-unidentified": <>
    {tile}
    <path strokeWidth="1.45" d="M6.2 18.6q.6-3.4 3.4-3.8m4.8 0q2.8.4 3.4 3.8M8.6 18.6h6.8" />
    <path stroke={accent} strokeWidth="2" d="M9 8.2c.75-3.65 6.2-3.2 6.2.15 0 2.6-3.2 2.05-3.2 4.15" />
    <circle fill={accent} stroke="none" cx="12" cy="15.45" r="1.1" />
  </>,
} satisfies Record<string, ReactNode>;

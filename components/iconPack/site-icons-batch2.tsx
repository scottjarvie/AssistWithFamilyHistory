import type { ReactNode } from "react";
import { accent, ink, soft } from "./roles";

// Keep the color detail last, with its counters cut out of the silhouette.
const tile = <rect fill={soft} x="2.5" y="2.5" width="19" height="19" rx="6" />;

export const siteGlyphsBatch2 = {
  // Homes · gables, cut paper and survey marks
  "homes-listing": <>
    <path d="M4 21V2.8M2 21h4M2 5h19M9 5v3m9-3v3" />
    <rect fill={soft} x="7" y="8" width="14" height="11.7" rx="2" />
    <path fill={accent} stroke="none" d="M9.5 13.6 14 10l4.5 3.6h-.9v4h-2.55V15h-2.1v2.6H10.4v-4Z" />
  </>,
  "homes-floor-plan": <>
    <rect fill={soft} x="3" y="3" width="18" height="18" rx="1.3" />
    <path d="M12 3v6M3 12h6m3 0h9m-6 0v3.1m0 4.7V21" />
    <path strokeWidth="1.15" d="M15 18.9q3.6-.2 3.6-3.6H15" />
    <path fill={accent} stroke="none" d="M5.1 5.1h4.8v4.8H5.1Z" />
  </>,
  "homes-bedrooms": <>
    <path fill={soft} d="M3 11.8h15.1q3.4 0 3.4 3.4v1.3H3Z" />
    <path d="M2.5 5v14.5m19-3v3M12 11.8V8.25Q20.2 6.5 21 13" />
    <rect fill={accent} stroke="none" x="4.5" y="6.6" width="5.6" height="3.4" rx="1.65" />
  </>,
  "homes-bathrooms": <>
    <path fill={soft} d="M3 11.8h18v1.4q0 6-6 6H9q-6 0-6-6Z" />
    <path d="M1.8 11.8h20.4M6.7 19 6 21m11.3-2 .7 2M5.2 11.8V6a2.5 2.5 0 0 1 5 0M9 6h2.4" />
    <circle fill={accent} stroke="none" cx="15.1" cy="8.3" r="1.65" />
    <circle fill={accent} stroke="none" cx="18.8" cy="5.1" r="2.1" />
    <path fill={accent} stroke="none" d="M5 14.1q3.45-1 7 0t7 0q-.4 3.1-4.2 3.1H9.1Q5.5 17.2 5 14.1Z" />
  </>,
  "homes-lot-boundary": <>
    <path fill={soft} d="M3.8 7.1 16.7 4l3.6 12.7L6.8 20Z" />
    <path strokeWidth="1.25" d="M8.3 10.3 13.9 9l1.15 4.85-5.6 1.3Z" />
    <circle fill={accent} stroke="none" cx="3.8" cy="7.1" r="2.35" />
    <circle fill={accent} stroke="none" cx="16.7" cy="4" r="2.35" />
    <circle fill={accent} stroke="none" cx="20.3" cy="16.7" r="2.35" />
    <circle fill={accent} stroke="none" cx="6.8" cy="20" r="2.35" />
  </>,
  "homes-neighborhood": <>
    <path fill={soft} d="M3.2 19.6v-8.1L9 6.1l5.8 5.4v8.1Z" />
    <path d="M1.8 12.8 9 6l7.2 6.8M7.1 19.5v-5.4h3.8v5.4M1.5 19.7h21M19.3 19.7V13" />
    <path fill={accent} stroke="none" d="M15.6 9.2c.5-3.1 2-6 3.65-6s3.5 5.25 3.5 7.65c0 2.8-2.65 4.15-4.55 3.15q.45-1.6-1-2.9Z" />
  </>,
  "homes-commute": <>
    <path fill={soft} d="M2.2 20.3v-6.4l4.7-4.1 4.7 4.1v6.4Z" />
    <path d="M6.9 20.3v-3.2m7.8 2.8q4.3-.6 4.6-5.2M3.3 6.9Q5 4.6 7.4 4.4" />
    <circle fill={soft} cx="15.9" cy="7.5" r="5.8" />
    <path stroke={accent} strokeWidth="1.95" d="M15.9 4.4v3.3l2.1 1.3" />
  </>,
  "homes-home-tour": <>
    <path fill={soft} d="M4 10.3v10.2h16V10.3L12 3.5Z" />
    <path d="M1.6 12.2 12 3.3l10.4 8.9M15.7 11.4h1.1v9.1" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M7.15 10.5 13.6 8.9v13.35l-6.45-1.8ZM12.45 15.85a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
  </>,
  "homes-inspection": <>
    <circle fill={soft} cx="10.2" cy="10.3" r="8" />
    <path strokeWidth="2.2" d="M16.1 16.1 21.4 21.4" />
    <path fill={accent} stroke="none" d="M4.8 10.6 10.2 6l5.4 4.6h-1.4v4H11.3v-3.2H9.1v3.2H6.2v-4Z" />
  </>,
  "homes-price-change": <>
    <path fill={soft} d="M10.6 18.3 2.7 10.4V4.6q0-2 2-2h5.8l7.8 7.8" />
    <circle fill={soft} cx="7.4" cy="7.3" r="1.5" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.4 16.9a5.55 5.55 0 1 1-11.1 0 5.55 5.55 0 1 1 11.1 0ZM16 13.6V18l-1.75-1.75-1.1 1.15 3.7 3.65 3.7-3.65-1.1-1.15L17.7 18v-4.4Z" />
  </>,
  "homes-hoa": <>
    <path fill={soft} stroke="none" d="M3 20v-9l3.4-3 2.2 2h6.8l2.2-2 3.4 3v9Z" />
    <path d="M3 20v-8.9l3.4-3.05 1.2 1M21 20v-8.9l-3.4-3.05-1.2 1" />
    <path d="M1.6 20h20.8M6 14v2m12-2v2" />
    <path fill={accent} stroke="none" d="M6.8 11.2 12 4.1l5.2 7.1h-1.7v7.2h-2.3v-4.3h-2.4v4.3H8.5v-7.2Z" />
  </>,
  "homes-offer": <>
    <path fill={soft} d="M11.9 21.3H5.4q-2 0-2-2V4.6q0-2 2-2h9l4.3 4.3v3" />
    <path d="M14 3v4.2h4.2M7 8h3.4M7 11.7h6M6.7 17.4q2.4-4.2 2.9-1.3.1 1.1 1.9.6" />
    <path fill={accent} stroke="none" d="M12.8 20.1l.6-3 6-6a1.75 1.75 0 0 1 2.45 2.45l-6 6Z" />
  </>,
  "homes-property-tax": <>
    <path fill={soft} d="M3.2 10.1v10.4h17.6V10.1L12 3Z" />
    <path d="M1.5 11.35 12 2.8l10.5 8.55M17.7 7V4h2v4.6" />
    <circle stroke={accent} strokeWidth="1.65" cx="9.1" cy="11.3" r="1.3" />
    <circle stroke={accent} strokeWidth="1.65" cx="14.9" cy="16.6" r="1.3" />
    <path stroke={accent} strokeWidth="1.9" d="M8.9 17.4 15 10.5" />
  </>,
  "homes-avatar-house": <>
    {tile}
    <path strokeWidth="1.35" d="M6.8 11v6.7h10.4V11M15.4 8.7V6.5h1.8v3.8" />
    <rect fill={ink} stroke="none" x="10.3" y="13.1" width="3.4" height="5" rx=".6" />
    <path fill={accent} stroke="none" d="M4.65 11.6 11 5.9q1-1 2 0l6.35 5.7H16L12 8l-4 3.6Z" />
  </>,
  "homes-avatar-townhome": <>
    {tile}
    <path strokeWidth="1.35" d="M11 17.8H5.6V10L9 6.8l2.1 2M9 17.8v-3.9" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M11 10.1 15.4 6l4.25 4.1h-1.1v8.35H12V10.1ZM14.35 14v4.45h2V14Zm0-4v1.95h2V10Z" />
  </>,
  "homes-avatar-condo": <>
    {tile}
    <path strokeWidth="1.35" d="M5.3 18.5h13.4M7 18.4V7.3L16.9 5v13.4" />
    <path fill={ink} stroke="none" d="M10.4 18.5v-3.6h3.2v3.6Z" />
    <path fill={accent} stroke="none" d="M8.85 8.6h2.3v1.9h-2.3Zm4 0h2.3v1.9h-2.3Zm-4 3.25h2.3v1.9h-2.3Zm4 0h2.3v1.9h-2.3Z" />
  </>,

  // Splinterlands · tournament crests and elemental seals
  "splinterlands-battle": <>
    <path fill={soft} d="M3 2.8 7.2 4l10.6 11-2.7 2.7L4 7.1Z" />
    <path d="M13 19.8 20 13m-3.2 3.8 4 4M4 13l6.9 6.8M7.4 16.7l-4.1 4.1" />
    <path fill={soft} stroke="none" d="M4 15 16.7 2H22v5L8.8 19Z" />
    <path fill={accent} stroke="none" d="M5.7 14.6 16.8 3.5l5-1.3-1.35 5L9.3 18.15Z" />
  </>,
  "splinterlands-battle-rule": <>
    <path fill={soft} d="M6.1 17V5.7Q6.1 3 8.8 3h10.5q2.35 0 2.35 2.35V7h-4.3v11q0 3-3 3H5.1q-2.9 0-2.9-2.9V17Z" />
    <path d="M12.1 17h-6m6 0q0 4 2.5 4m2.75-14q0-4 2-4" />
    <path fill={accent} stroke="none" d="M11.55 5.3 8.3 11.1h2.8l-.9 4.4 5.3-7.05h-3.2l2.1-3.15Z" />
  </>,
  "splinterlands-mana-cap": <>
    <path d="M2.4 8V4.7q0-2 2-2h15.2q2 0 2 2V8" />
    <path fill={soft} d="M12 5.6 19.1 10 12 21.6 4.9 10Z" />
    <path fill={accent} stroke="none" d="M8 10.6 12 8l4 2.6-4 6.7Z" />
  </>,
  "splinterlands-unit-card": <>
    <path fill={soft} d="M5 2.4h14l1.15 1.8v15.6L19 21.6H5l-1.15-1.8V4.2Z" />
    <path d="M7.4 18h5.1m3.8 0h.1" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M7 9q0-3.7 5-4.55 5 .85 5 4.55v4.4l-4 1.9v-4.1l2.35-.95V8.6L12 9.9 8.65 8.6v1.65l2.35.95v4.1l-4-1.9Z" />
  </>,
  "splinterlands-archon": <>
    <path fill={soft} d="M4.5 15.8 2.4 6.1 8 10l4-7.1 4 7.1 5.6-3.9-2.1 9.7Z" />
    <path d="M5.1 19.4q6.9 1.6 13.8 0" />
    <path fill={accent} stroke="none" d="M12 7.55 14.65 11.1 12 14.25 9.35 11.1Z" />
  </>,
  "splinterlands-ability": <>
    <path fill={soft} d="M9.2 3.3a9.1 9.1 0 0 0-4 15M14.8 20.7a9.1 9.1 0 0 0 4-15" />
    <path fill={accent} stroke="none" d="M14.7 1.35 5.9 13h5.35L9 22.65 18.25 10H13Z" />
  </>,
  "splinterlands-element": <>
    <path fill={soft} d="M3 13a9 9 0 1 0 18 0C21 9.3 17.8 6.4 12 2 6.2 6.4 3 9.3 3 13Z" />
    <path d="M6.7 15.8q2.55-2.2 5.3 0t5.3 0" />
    <path fill={accent} stroke="none" d="M7.7 12.3Q8 9.3 12.1 6q0 2.8 1.6 3.75l1.1-1.65q1.85 2.2 1.5 4.5c-3.95 1.7-4.65-2.2-8.6-.3Z" />
  </>,
  "splinterlands-rarity": <>
    <path fill={soft} d="M3.2 10.5 7 4.2h10l3.8 6.3L12 21Z" />
    <path d="M3.5 10.5H7m10 0h3.5" />
    <path fill={accent} stroke="none" d="M12 5.8c.65 3.1 1.8 4.25 4.25 4.7-2.45.75-3.6 2.4-4.25 5.9-.65-3.5-1.8-5.15-4.25-5.9C10.2 10.05 11.35 8.9 12 5.8Z" />
  </>,
  "splinterlands-foil": <>
    <path fill={soft} stroke="none" d="M4.2 3.1h14.6v17.8H4.2Z" />
    <path d="M12.1 3H6.2q-2.3 0-2.3 2.3v13.4q0 2.3 2.3 2.3h10.4q2.3 0 2.3-2.3v-6.1" />
    <path fill={ink} stroke="none" d="M6.3 13.2 12 7.5v2.4l-5.7 5.7Z" />
    <path fill={accent} stroke="none" d="M17.9 1.1q.8 4.05 4.85 5.1-4.05 1-4.85 5.1-.9-4.1-4.95-5.1 4.05-1.05 4.95-5.1ZM6.8 18.7l8-8 1.75 1.8-6.2 6.2Z" />
  </>,
  "splinterlands-level": <>
    <path fill={soft} d="M3.9 5.7 12 2.3l8.1 3.4v6.6c0 4-4.3 7.4-8.1 9.4-3.8-2-8.1-5.4-8.1-9.4Z" />
    <path fill={accent} stroke="none" d="M6.3 9.1 12 5.9l5.7 3.2v3.15L12 9l-5.7 3.25Zm1 4.7 4.7-2.7 4.7 2.7-1.45 2.05L12 14l-3.25 1.85Z" />
  </>,
  "splinterlands-format": <>
    <path fill={soft} d="M3.4 8.8 6.7 3h10.6l3.3 5.8v10.3a2 2 0 0 1-2 2H5.4a2 2 0 0 1-2-2Z" />
    <path d="M3.4 8.8h17.2M7.9 6h8.2" />
    <path fill={accent} stroke="none" d="M7 11.3h10v3.6h-2.45L12 17.65l-2.55-2.75H7Z" />
  </>,
  "splinterlands-lineup": <>
    <path fill={soft} d="M6.4 7.1H2.2v10.2h4.2m11.2 0h4.2V7.1h-4.2" />
    <path d="M3 20.6h3.1m11.8 0H21M10 19h4" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M7.9 3.1h8.2v13H7.9Zm4.1 2.7-2.45 3.65L12 13l2.45-3.55Z" />
  </>,
  "splinterlands-rental": <>
    <path fill={soft} d="M10 19.5H4.8q-2 0-2-2V4.8q0-2 2-2h9.4q2 0 2 2v2.25" />
    <path d="M6.4 7.3h6.15M6.4 11h3.3" />
    <path fill={ink} stroke="none" d="M12.6 9.5h9.5v1.7h-9.5Zm0 11h9.5v1.7h-9.5Z" />
    <path fill={accent} stroke="none" d="M13.8 12.2h7.1c-.2 1.6-1.5 2.75-2.5 3.65 1 .9 2.3 2.1 2.5 3.65h-7.1c.2-1.55 1.5-2.75 2.5-3.65-1-.9-2.3-2.05-2.5-3.65Z" />
  </>,
  "splinterlands-avatar-fire": <>
    {tile}
    <path fill={ink} stroke="none" d="M12.1 19.4q-4.2-1.2.1-6.25 3.8 5.1-.1 6.25Z" />
    <path fill={accent} stroke="none" d="M9.05 18.6C4.8 17 4.9 11.9 8 9.5q.15 2.4 1.55 2.8c-1-3.55 2.05-4.65 1.1-8.2 3.4 1.35 5.1 4.15 4.7 7.2q1.55-1.1 1.35-2.6C20 12.8 18 17.5 15 18.6q1.35-3.3-2.8-7.65-4.55 4.7-3.15 7.65Z" />
  </>,
  "splinterlands-avatar-water": <>
    {tile}
    <path strokeWidth="1.35" d="M5.9 16.4q2.15-1.8 5.95.5 3.65 2.3 6.25-.6" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M6.8 14c-1.3-3.4 3.2-6.7 5.2-9.75 2.05 3.15 7.35 7.2 4.35 10.95C13.4 16.1 11.3 12.1 6.8 14Zm6.7-3.7q.95 1.1.55 2.5c-.2.8 1.15 1.1 1.45.2q.5-1.95-.9-3.65c-.6-.7-1.65.2-1.1.95Z" />
  </>,
  "splinterlands-avatar-earth": <>
    {tile}
    <path strokeWidth="1.45" d="M5.8 18.5 12.4 11.9" />
    <path fill={accent} stroke="none" d="M6.3 15.2C4.95 8 11.3 5.3 18.9 5.2 18.6 12.4 16.45 18.35 9.2 17.9l5.55-5.65c1.8-1.8-.7-4.3-2.5-2.65Z" />
  </>,

  // Finances · ledger rulings and folded paper
  "finances-account": <>
    <path fill={soft} d="M2.7 8q0-2.2 2.1-2.8l11-2.6q1.9-.45 1.9 1.6v3H5a2.3 2.3 0 0 1-2.3-1.3Z" />
    <path fill={soft} d="M20.6 10.1v-.8q0-2.1-2.1-2.1H5q-1.65 0-2.3-1.05v12.1q0 2.2 2.2 2.2h13.6q2.1 0 2.1-2.1v-.9" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M21.8 11v5.55h-6.35a2.775 2.775 0 1 1 0-5.55Zm-4.9 2.75a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
  </>,
  "finances-transaction": <>
    <path fill={soft} d="M4.6 2.5 7 4l2.5-1.5L12 4l2.5-1.5L17 4l2.4-1.5v19L17 20l-2.5 1.5L12 20l-2.5 1.5L7 20l-2.4 1.5Z" />
    <path d="M8 8h5.2m2.8 0h.1M8 11.4h3.6m4.4 0h.1" />
    <rect fill={accent} stroke="none" x="7.4" y="14.3" width="9.2" height="2.7" rx=".8" />
  </>,
  "finances-transfer": <>
    <rect fill={soft} x="2.2" y="12.75" width="8.9" height="8.3" rx="1.8" />
    <rect fill={soft} x="12.9" y="2.95" width="8.9" height="8.3" rx="1.8" />
    <path stroke={accent} strokeWidth="1.95" d="M3.3 9.6V7.9q0-2 2-2h4.3m-2.7-2.7 2.7 2.7-2.7 2.7m13.8 5.8v1.7q0 2-2 2h-4.3m2.7 2.7-2.7-2.7 2.7-2.7" />
  </>,
  "finances-budget": <>
    <rect fill={soft} x="2.25" y="5.15" width="19.5" height="14.2" rx="2.2" />
    <path d="M2.8 6.2 10.6 13q1.4 1.2 2.8 0l7.8-6.8M3.15 18.65l4.6-4.35m8.5 0 4.6 4.35" />
    <path fill={accent} stroke="none" d="M6.75 7.3h10.5L12 11.8Z" />
  </>,
  "finances-cash-flow": <>
    <rect fill={soft} x="3" y="4" width="3.35" height="7.8" rx=".8" />
    <rect fill={soft} x="12.9" y="7.5" width="3.35" height="4.3" rx=".8" />
    <path d="M1.7 12h20.6" />
    <path fill={accent} stroke="none" d="M7.9 13.7h3.5v4.5q0 .9-.9.9H8.8q-.9 0-.9-.9Zm10 0h3.5v6.6q0 .9-.9.9h-1.7q-.9 0-.9-.9Z" />
  </>,
  "finances-recurring-charge": <>
    <path d="M3.2 11.7a8.9 8.9 0 0 1 15.5-5.8L20 7m0-4.5V7h-4.5m5.3 5.3a8.9 8.9 0 0 1-15.5 5.8L4 17m0 4.5V17h4.5" />
    <circle fill={soft} cx="12" cy="12" r="5.2" />
    <rect fill={accent} stroke="none" x="10.65" y="9" width="2.7" height="6" rx="1.35" />
  </>,
  "finances-incoming": <>
    <path fill={soft} d="M2.3 13.5h5.2l1.8 3h5.4l1.8-3h5.2v5.6q0 1.9-2 1.9H4.3q-2 0-2-1.9Z" />
    <path d="M2.3 13.5 5.4 8.2m16.3 5.3-3.1-5.3" />
    <path fill={accent} stroke="none" d="M10.3 2.5h3.4v6.3h3.15L12 14 7.15 8.8h3.15Z" />
  </>,
  "finances-reconcile": <>
    <rect fill={soft} x="2.1" y="3.1" width="8.15" height="13" rx="1.6" />
    <rect fill={soft} x="13.75" y="3.1" width="8.15" height="13" rx="1.6" />
    <path strokeWidth="1.3" d="M4.6 7h3.2m-3.2 3.6h2.1M16.2 7h3.2m-3.2 3.6h2.1" />
    <circle fill={soft} stroke="none" cx="12" cy="17.7" r="6.6" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M17.2 17.5a5.2 5.2 0 1 1-10.4 0 5.2 5.2 0 1 1 10.4 0Zm-8.6.1 2.75 2.75 4.15-4.55-1.25-1.15-2.95 3.25-1.5-1.5Z" />
  </>,
  "finances-savings-goal": <>
    <path fill={soft} d="M7.9 8.7q4-.95 8.7.1l3.3-2q.45 2.4-.4 4.15l.85 1.4h1.9v4.1l-2.8.8-2.05 2.4v1.7h-2.9v-1.8H9.4v1.8H6.5v-2.5C2.7 16.5 3 11 6.2 9.6" />
    <path d="M4.1 13.1q-3.5-.1-2.25-3M9 11h4.6" />
    <circle fill={ink} stroke="none" cx="17.1" cy="13.25" r="1" />
    <circle fill={accent} stroke="none" cx="11.1" cy="3.65" r="2.75" />
  </>,
  "finances-statement": <>
    <path fill={soft} d="M5 2.5h9l5.8 5.8v11.2q0 2-2 2H5q-1.5 0-1.5-1.5V4Q3.5 2.5 5 2.5Z" />
    <path d="M13.7 2.7v4.6q0 1.3 1.3 1.3h4.4M6.9 13h5.2m3.8 0h.45M6.9 17h3.7m5.3 0h.45" />
    <path fill={accent} stroke="none" d="M6.5 10V7.5h2V10Zm3.1 0V5h2v5Z" />
  </>,
  "finances-category": <>
    <path fill={soft} d="M10.5 3.3a8.8 8.8 0 1 0 10.2 10.2H10.5Z" />
    <path d="M10.5 13.5 5.9 18.1" />
    <path fill={accent} stroke="none" d="M13 1.9a9.1 9.1 0 0 1 9.1 9.1H13Z" />
  </>,
  "finances-avatar-bank": <>
    {tile}
    <path strokeWidth="1.4" d="M5.6 18.3h12.8M7.3 16v-4.2m4.7 4.2v-4.2m4.7 4.2v-4.2" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M4.4 10 12 5l7.6 5Zm8.55-2.1a.95.95 0 1 1-1.9 0 .95.95 0 0 1 1.9 0Z" />
  </>,
  "finances-avatar-card": <>
    {tile}
    <rect fill={soft} strokeWidth="1.35" x="5" y="6.7" width="14" height="10.6" rx="1.8" />
    <path strokeWidth="1.4" d="M5.2 10h13.6" />
    <rect fill={ink} stroke="none" x="7" y="12.5" width="3.6" height="2.6" rx=".55" />
    <circle fill={accent} stroke="none" cx="14.35" cy="13.9" r="1.6" />
    <circle fill={accent} stroke="none" cx="16.3" cy="13.9" r="1.6" />
  </>,
  "finances-avatar-cash": <>
    {tile}
    <path strokeWidth="1.35" d="M5.1 8.35q3.3-2 6.9-.6t6.9-.6v9q-3.3 2-6.9.6t-6.9.6Z" />
    <circle fill={ink} stroke="none" cx="7.65" cy="12.1" r=".8" />
    <circle fill={ink} stroke="none" cx="16.35" cy="12.3" r=".8" />
    <ellipse fill={accent} stroke="none" transform="rotate(-17 12 12.25)" cx="12" cy="12.25" rx="2.4" ry="3.2" />
  </>,

  // Travel · transit lines, ticket stubs and distant horizons
  "travel-itinerary": <>
    <path fill={soft} d="M2.4 5.6 8.7 3l6.6 2.6L21.6 3v15.4L15.3 21l-6.6-2.6L2.4 21Z" />
    <path strokeWidth="1.35" d="M8.7 3.5v4.2m6.6 9.1v3.8" />
    <path stroke={accent} strokeWidth="2" d="M5.6 15.4c.6-5 4.6-6 6.3-3.7s5-.1 6.1-3.6" />
    <circle fill={accent} stroke="none" cx="5.6" cy="15.4" r="1.75" />
    <circle fill={accent} stroke="none" cx="18" cy="8.1" r="1.75" />
  </>,
  "travel-flight": <>
    <path fill={soft} d="M8.85 11.95 2.1 7.55l2.55-1.9 8.75 1.4Zm3.2 3.2 4.4 6.75 1.9-2.55-1.4-8.75Z" />
    <path fill={accent} stroke="none" d="M4.65 16.1 15.8 4.95c1.65-1.65 5-3.65 6-2.65s-1 4.35-2.65 6L8 19.45l.35 3.05-1.45.35-2.45-3.3L1.15 17.1l.35-1.45Z" />
  </>,
  "travel-rail": <>
    <path fill={soft} d="M4.4 6.5q0-4.4 7.6-4.4t7.6 4.4v8.1q0 3.7-3.7 3.7H8.1q-3.7 0-3.7-3.7Z" />
    <path d="M7.7 18.6 5 21.8m11.3-3.2 2.7 3.2M8.4 21h7.2" />
    <circle fill={ink} stroke="none" cx="8.1" cy="14.6" r="1.15" />
    <circle fill={ink} stroke="none" cx="15.9" cy="14.6" r="1.15" />
    <path fill={accent} stroke="none" d="M6.65 7q0-2.4 5.35-2.4T17.35 7v3q-5.35 1.35-10.7 0Z" />
  </>,
  "travel-lodging": <>
    <path fill={soft} d="M3 17.7v-4.2a2 2 0 0 1 2-2h14q2 0 2 2v4.2Z" />
    <path d="M3 20.25v-2.7h18v2.7M5 11.4V6.85q0-1.6 1.6-1.6h3.85M8.3 11.1V8.55h3.4" />
    <path fill={accent} stroke="none" d="M18.7 1.9a4.65 4.65 0 1 0 3.5 6.4q-6.6.1-3.5-6.4Z" />
  </>,
  "travel-reservation": <>
    <path fill={soft} d="M2.1 9.7V6.6q0-1.7 1.7-1.7h16.4q1.7 0 1.7 1.7v3.1a2.3 2.3 0 0 0 0 4.6v3.1q0 1.7-1.7 1.7H3.8q-1.7 0-1.7-1.7v-3.1a2.3 2.3 0 0 0 0-4.6Z" />
    <path strokeWidth="1.45" d="M15.9 5.2v2.4m0 3.3v2.2m0 3.3v2.4" />
    <path stroke={accent} strokeWidth="2.3" d="M6.6 12.2 9.1 14.6 13 9.7" />
  </>,
  "travel-passport": <>
    <rect fill={soft} x="3.65" y="2.15" width="16.7" height="19.7" rx="2.4" />
    <path d="M9 18.45h6" />
    <circle stroke={accent} strokeWidth="1.65" cx="12" cy="10.2" r="5.05" />
    <path stroke={accent} strokeWidth="1.35" d="M7.2 10.2h9.6M12 5.3q-4.6 4.9 0 9.8 4.6-4.9 0-9.8Z" />
  </>,
  "travel-visa": <>
    <path fill={soft} d="M10 11c.4-2.25-1.65-3.65-1.65-5.5a3.65 3.65 0 1 1 7.3 0C15.65 7.35 13.6 8.75 14 11Z" />
    <rect fill={soft} x="3.6" y="11.1" width="16.8" height="5.5" rx="1.7" />
    <path stroke={accent} strokeWidth="2.5" d="M5.4 20.5h13.2" />
  </>,
  "travel-destination": <>
    <path fill={soft} stroke="none" d="M4.5 17.6q7.5-2 15 0v2.8q-7.5 2-15 0Z" />
    <path d="M6.2 16.9c-7.4 1.95-3.45 4.9 5.8 4.9s13.2-2.95 5.8-4.9" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12 19.25Q4.7 12 4.7 8.7a7.3 7.3 0 1 1 14.6 0Q19.3 12 12 19.25ZM15 8.7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" />
  </>,
  "travel-local-time": <>
    <circle fill={soft} cx="10.3" cy="10.4" r="8.2" />
    <path strokeWidth="1.35" d="M2.35 10.4h9.05M10.3 2.2q-7.45 8.2 0 16.4M10.3 2.2Q13 5.2 13 8.1" />
    <circle fill={soft} stroke="none" cx="16.9" cy="16.5" r="7" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.6 16.6a5.7 5.7 0 1 1-11.4 0 5.7 5.7 0 1 1 11.4 0ZM16 13v4l3.05 2.15 1-1.4-2.3-1.6V13Z" />
  </>,
  "travel-packing-list": <>
    <rect fill={soft} x="3.4" y="6.3" width="17.2" height="13.7" rx="2.7" />
    <path d="M9 6.2V3.9q0-1.5 1.5-1.5h3q1.5 0 1.5 1.5v2.3M7.3 6.5v13.2M7 20v1.7M17 20v1.7" />
    <path stroke={accent} strokeWidth="2.15" d="M10.6 13.2 13 15.5l4.55-5.15" />
  </>,
  "travel-ground-transport": <>
    <path fill={soft} d="M2.7 16.9v-3.4l1.7-2.7 1.55-5q.5-1.35 2.1-1.35h7.9q1.6 0 2.1 1.35l1.55 5 1.7 2.7v3.4q0 1.4-1.4 1.4H4.1q-1.4 0-1.4-1.4Z" />
    <path d="M5.5 18.5v2.2m13-2.2v2.2M6 14.4h1.7m8.6 0H18" />
    <path fill={accent} stroke="none" d="M6.8 10.8 8 6.65h8l1.2 4.15Z" />
  </>,
  "travel-avatar-city": <>
    {tile}
    <path strokeWidth="1.35" d="M5.5 18.4v-7.5H9V6.8h5.5v11.6ZM11.75 6.8V5m-3.2 9v1.6m3-5.9v.55m0 2.7v.55" />
    <path fill={accent} stroke="none" d="M15.85 10.75 19 12v7.1h-3.15Z" />
  </>,
  "travel-avatar-coast": <>
    {tile}
    <path strokeWidth="1.4" d="M5.2 13.7q1.8-2.3 4-.5t3.6.65q3-2.3 6 .2M6 17q2-1.75 4 .1t4 .1 4-.1" />
    <circle fill={accent} stroke="none" cx="14.3" cy="8.1" r="3.05" />
  </>,
  "travel-avatar-road-trip": <>
    {tile}
    <path strokeWidth="1.4" d="M5.3 12.2 8.9 8l2.4 2.15 3.35-4.6L19 11.25" />
    <path fill={accent} stroke="none" d="M6 18.8q.7-3.05 6-4.6t.65-3.6c7.8 2.4 3.15 3.85.6 5.15q-2.2 1.05-1.8 3.05Z" />
  </>,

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

  // Food · kitchen tools, produce and pantry labels
  "food-recipe": <>
    <path fill={soft} d="M6 2.6h13q1.5 0 1.5 1.5v15.8q0 1.5-1.5 1.5H6q-1.5 0-1.5-1.5V4.1q0-1.5 1.5-1.5Z" />
    <path d="M2.4 7h4M2.4 12h4m-4 5h4M10.4 17.8h5.95" />
    <path fill={accent} stroke="none" d="M10.45 11.75c-2.65-.65-2.05-4.9.55-4.55q1.95-3.85 4.35 0c3.45-.4 4.05 3.95 1.05 4.55v3.1h-5.95Z" />
  </>,
  "food-ingredient": <>
    <path fill={soft} d="M2.1 20.7Q5 12.5 10 7.8c2.85-2.65 8.95 3.3 6.2 6.15q-5 5-13.1 7.8-1.6.6-1-1.05Z" />
    <path strokeWidth="1.4" d="M8.6 9.6l2.6 2.5m.3 5.4-1.6-1.65" />
    <path fill={accent} stroke="none" d="M14 6.4q-1.55-3 .55-5.15 2.25 1.8 1.65 4.8 2-3.7 5.8-3.6-.1 3.65-3.6 5.65 2.8-.65 4.8 1.5-2.45 2.3-5.75.85Z" />
  </>,
  "food-pantry": <>
    <rect fill={soft} x="5" y="2.5" width="14" height="3.7" rx="1.1" />
    <path fill={soft} d="M6.6 6.3v1.4c0 1.4-2.6 1.3-2.6 4v7.1q0 2.7 2.7 2.7h10.6q2.7 0 2.7-2.7v-7.1c0-2.7-2.6-2.6-2.6-4V6.3Z" />
    <path strokeWidth="1.35" d="M8.4 3.9v.9M12 3.9v.9m3.6-.9v.9" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M6.3 12.1q5.7-2.7 11.4 0v5.7q-5.7 2.7-11.4 0Zm3.1 4.65q5.2.7 5.35-3.85-4.55-.1-5.35 3.85Z" />
  </>,
  "food-fridge": <>
    <rect fill={soft} x="5" y="2.2" width="14" height="18.6" rx="2.3" />
    <path d="M5.3 10.3h13.4M8.2 13.4v3.3m-.5 4.4v1m8.6-1v1" />
    <path fill={accent} stroke="none" d="M7.2 4.4h9.6v3.75H7.2Z" />
  </>,
  "food-meal-plan": <>
    <rect fill={soft} x="2.75" y="4.2" width="18.5" height="17.1" rx="2.3" />
    <path d="M7.7 2v4.1M16.3 2v4.1M3 8.9h18" />
    <path strokeWidth="1.3" d="M6.3 11.9v2.35q0 1.4 1.4 1.4t1.4-1.4V11.9M7.7 15.7v2.6" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M18.25 15.1a3.85 3.85 0 1 1-7.7 0 3.85 3.85 0 1 1 7.7 0Zm-2.2 0a1.65 1.65 0 1 1-3.3 0 1.65 1.65 0 1 1 3.3 0Z" />
  </>,
  "food-grocery-list": <>
    <path fill={soft} d="M2.1 10h19.8l-2.15 9q-.35 1.7-2.2 1.7H6.45q-1.85 0-2.2-1.7Z" />
    <path d="M1.5 10h21M8 13.5l.5 3.75m7.5-3.75-.5 3.75M12 13.5v3.75" />
    <path fill={accent} stroke="none" d="M4.25 8.25Q3.1 6.6 4.7 5.2 5 2.1 7.35 2.6q2.4.5 2.5 5.65Zm7.2 0q.5-3.75 4.15-3.65l1.15-3.3 1.85.8-1.35 2.85q2.6.65 2.6 3.3Z" />
  </>,
  "food-serving": <>
    <circle fill={soft} strokeWidth="1.5" cx="12.05" cy="12" r="6.5" />
    <path strokeWidth="1.35" d="M1.2 4v4.6q0 1.6 1.25 1.6T3.7 8.6V4M2.45 10.2V20m20 0V4q-1.95 1.9-1.95 8.6h1.95" />
    <circle fill={accent} stroke="none" cx="12.05" cy="12" r="4.15" />
  </>,
  "food-timer": <>
    <circle fill={soft} cx="11.7" cy="13.25" r="8.45" />
    <path d="M11.7 4.8V2.1m-2.45 0h4.9m3.8 5.1 2.5-2.5m-.95-.9 1.9 1.8" />
    <path strokeWidth="1.3" d="M5.9 13.25h.6m5.2 5.2v.6M7.6 9.1l.45.45" />
    <path fill={accent} stroke="none" d="M10.65 7.05q6.5-.9 7.35 5.15l-5.8 2.25q-1.55.45-1.55-1.2Z" />
  </>,
  "food-substitution": <>
    <path d="M10.5 6.6H21l-3.3-3.3m3.3 3.3-3.3 3.3m-4.2 7.5H3l3.3-3.3M3 17.4l3.3 3.3" />
    <circle fill={soft} cx="5.3" cy="6.6" r="3.15" />
    <path fill={accent} stroke="none" d="M14.05 18.6q-.1-6.55 8.15-5.4-.1 7.5-6.25 7.45l3.35-4.75Z" />
  </>,
  "food-nutrition": <>
    <path fill={soft} d="M12 7.55c-6.6-4.45-11.95 2.9-6.9 11.3C8 23.5 10 20.5 12 20.5s4 3 6.9-1.65c5.05-8.4-.3-15.75-6.9-11.3Z" />
    <path d="M12 7.6Q12 4 9 2.5" />
    <path fill={accent} stroke="none" d="M13.25 5.35Q14 1 19.3 1.45q-.75 4.45-6.05 3.9ZM7.4 17v-3.6h2.1V17Zm3.55 0v-5.55h2.1V17Zm3.55 0V10h2.1v7Z" />
  </>,
  "food-allergen": <>
    <path strokeWidth="1.45" d="M7.7 21.5V7" />
    <path fill={soft} strokeWidth="1.4" d="M7.7 7.75Q4.3 4.3 7.7 1.5q3.4 2.8 0 6.25ZM7.7 12Q2 11.8 2.4 6.75 7.5 7.2 7.7 12Zm0 5.8q-5.7-.2-5.3-5.25 5.1.45 5.3 5.25ZM8 12q5.7-.2 5.3-5.25Q8.2 7.2 8 12Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M15.4 10.6q.85-1.6 1.7 0l5.65 9.8q.7 1.2-.8 1.2h-11.4q-1.5 0-.8-1.2Zm0 3.05v3.65h1.7v-3.65Zm1.75 5.6a.9.9 0 1 1-1.8 0 .9.9 0 1 1 1.8 0Z" />
  </>,
  "food-avatar-recipe": <>
    {tile}
    <path strokeWidth="1.35" d="M5 13q.85 5.65 7 5.65T19 13Z" />
    <path stroke={accent} strokeWidth="1.85" d="M8 10.1q-1.2-1.45 0-3m4 3c-1.95-2.4 1.3-2.85.05-5m3.95 5q-1.2-1.45 0-3" />
  </>,
  "food-avatar-produce": <>
    {tile}
    <path fill={ink} stroke="none" d="M11.6 9.35Q6.8 9.2 6.7 5.2q4.7.1 4.9 4.15Zm1.15 0q-.6-5.2 5.3-4.85-.6 4.5-5.3 4.85Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12 10.4C6.3 7 3.5 13.8 8 18.25c1.5 1.45 2.7.05 4 .05s2.5 1.4 4-.05C20.5 13.8 17.7 7 12 10.4Zm-3.3 4.45q-.5-1.55 1.1-2.05c.95-.25.55-1.65-.35-1.45q-2.8.5-2.2 3.7c.2.95 1.75.75 1.45-.2Z" />
  </>,
  "food-avatar-staple": <>
    {tile}
    <path strokeWidth="1.4" d="M7.4 5.5h9.2L15.5 9l2.35 7.7q.55 1.85-1.65 1.85H7.8q-2.2 0-1.65-1.85L8.5 9ZM8 9h8" />
    <ellipse fill={accent} stroke="none" transform="rotate(-32 10.35 14.25)" cx="10.35" cy="14.25" rx="1.15" ry="2.2" />
    <ellipse fill={accent} stroke="none" transform="rotate(30 13.7 13.7)" cx="13.7" cy="13.7" rx="1.15" ry="2.15" />
  </>,

  // Health · care records, readings and daily routines
  "health-symptom": <>
    <path fill={soft} d="M7.3 13.7V5.2a3 3 0 0 1 6 0v8.5a4.65 4.65 0 1 1-6 0Z" />
    <path d="M16.2 5H20m-3.8 3.6h2.1M16.2 12H20" />
    <path fill={accent} stroke="none" d="M9.35 8a.95.95 0 0 1 1.9 0v7a2.45 2.45 0 1 1-1.9 0Z" />
  </>,
  "health-medication": <>
    <rect fill={soft} transform="rotate(43 12 12)" x="6.7" y="1.25" width="10.6" height="21.5" rx="5.3" />
    <path d="M8.15 8.4l7.7 7.2" />
    <path fill={accent} stroke="none" transform="rotate(43 12 12)" d="M8.75 13.1h6.5v4.4a3.25 3.25 0 0 1-6.5 0Z" />
  </>,
  "health-dose": <>
    <circle fill={soft} cx="9.1" cy="9.4" r="6.6" />
    <path d="M4.6 14 13.7 4.9" />
    <circle fill={soft} stroke="none" cx="16.6" cy="16.4" r="7.15" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.2 16.4a5.6 5.6 0 1 1-11.2 0 5.6 5.6 0 0 1 11.2 0Zm-6.45-3.5v4l3.1 2.05.9-1.45-2.35-1.5v-3.1Z" />
  </>,
  "health-appointment": <>
    <rect fill={soft} x="2.6" y="4.1" width="18.8" height="17.25" rx="2.7" />
    <path d="M7.5 2v4m9-4v4M3 8.8h18" />
    <path fill={accent} stroke="none" d="M10.5 10.9h3v2.65h2.65v3H13.5v2.65h-3v-2.65H7.85v-3h2.65Z" />
  </>,
  "health-lab-result": <>
    <path fill={soft} d="M6.5 2.5h11M8.8 2.5v6.3l-6 9.6q-1.7 3 1.65 3h15.1q3.35 0 1.65-3l-6-9.6V2.5Z" />
    <circle fill={accent} stroke="none" cx="11.1" cy="10.5" r="1.1" />
    <circle fill={accent} stroke="none" cx="13.9" cy="13.2" r=".95" />
    <path fill={accent} stroke="none" d="M8 14.2c3.25-.5 4.3 2.75 8.35.55l2.7 4.55H4.85Z" />
  </>,
  "health-vital-sign": <>
    <path fill={soft} stroke="none" d="M3.15 12.2C-.6 5.25 7.1.15 12 6.6 17 .15 24.5 5.25 20.85 12.2L12 21.1Z" />
    <path d="M2.9 11C.65 4.3 7.45.7 12 6.35 16.55.7 23.35 4.3 21.1 11M5.7 15.9 12 21.25l6.3-5.35" />
    <path stroke={accent} strokeWidth="2" d="M1.7 13.35h5.7l2.25-4.6 3.6 8 2.25-5.9 1.6 2.5h5.2" />
  </>,
  "health-sleep": <>
    <path fill={soft} d="M10.1 2.8A9.35 9.35 0 1 0 21 14.1 8.6 8.6 0 0 1 10.1 2.8Z" />
    <path fill={accent} stroke="none" d="M16.8 1.55q.7 4.05 4.65 4.85-3.95.8-4.65 4.85-.7-4.05-4.65-4.85 3.95-.8 4.65-4.85Z" />
  </>,
  "health-movement": <>
    <path fill={soft} d="M2.2 15.5V6.2q0-1.6 1.5-1.35l3.3.8q.65 3.1 4.1 1.65L16.55 12q1.7 1.25 3.8 1.45 1.55.2 1.55 2.1v2.3q0 1.65-1.7 1.65H3.8q-1.6 0-1.6-1.65Z" />
    <path d="M2.35 16.05h19.4m-9.55-7.7-1.85 2.2m4.65.05-1.75 2.15" />
    <path fill={accent} stroke="none" d="M4.1 9.1q4.4.8 4.85 5.1H4.1Z" />
  </>,
  "health-pain-scale": <>
    <path fill={soft} d="M2.25 16.8a9.75 9.75 0 0 1 19.5 0v1.7H2.25Z" />
    <path d="M5.2 10.4 7 12m5-4.7v2.15" />
    <path fill={accent} stroke="none" d="M17.85 9.25 14 16a2.2 2.2 0 1 1-3.15-2.85Z" />
  </>,
  "health-care-plan": <>
    <path fill={soft} d="M7.7 4.3H5.6q-1.85 0-1.85 1.85V19.5q0 2.05 2.05 2.05h12.4q2.05 0 2.05-2.05V6.15q0-1.85-1.85-1.85h-2.1" />
    <rect fill={soft} x="8" y="2.25" width="8" height="4.1" rx="1.4" />
    <path d="M13.6 11.4h3.65m-3.65 5.45h2.8" />
    <path stroke={accent} strokeWidth="1.95" d="M6.7 11.2 8.3 12.8 11 9.9m-4.3 6.75 1.6 1.6 2.7-2.9" />
  </>,
  "health-provider": <>
    <path fill={soft} d="M4.8 3H3.1v4.1a5 5 0 0 0 10 0V3h-1.7" />
    <path d="M8.1 12.3v3.9a5.5 5.5 0 0 0 11 0v-2.8" />
    <path fill={ink} stroke="none" d="M4.25 1.4h2.1v3.2h-2.1Zm5.4 0h2.1v3.2h-2.1Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.8 10.25a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 1 1 7.4 0Zm-2.35 0a1.35 1.35 0 1 1-2.7 0 1.35 1.35 0 1 1 2.7 0Z" />
  </>,
  "health-avatar-person": <>
    {tile}
    <circle strokeWidth="1.4" cx="12" cy="8.7" r="3.1" />
    <path fill={accent} stroke="none" d="M5.55 18.15c.5-6.8 12.4-6.8 12.9 0q-6.45 1.65-12.9 0Z" />
  </>,
  "health-avatar-provider": <>
    {tile}
    <circle strokeWidth="1.4" cx="12" cy="8.2" r="2.9" />
    <path strokeWidth="1.4" d="M12 18.5H5.4q.25-4.55 4.05-5.15l2.1 2.4 2.1-2.4" />
    <path fill={accent} stroke="none" d="M15.75 13.4h1.95v1.75h1.75v1.95H17.7v1.75h-1.95V17.1H14v-1.95h1.75Z" />
  </>,
  "health-avatar-lab": <>
    {tile}
    <path strokeWidth="1.4" d="M8.6 5.5h6.8M10 5.5v4.35l-3.85 6.9q-.95 1.8 1.1 1.8h9.5q2.05 0 1.1-1.8L14 9.85V5.5" />
    <circle fill={accent} stroke="none" cx="11.75" cy="11.2" r=".95" />
    <path fill={accent} stroke="none" d="M10.4 13.35q1.15 1.65 3.45.5l1.75 3H8.5Z" />
  </>,
} satisfies Record<string, ReactNode>;

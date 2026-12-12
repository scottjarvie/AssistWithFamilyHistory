import type { ReactNode } from "react";
import { accent, ink, soft } from "./roles";

/*
 * Tier 2 site packs, batch 1: Animals, Plants, Adventures, HD Universe, How You Rank and Buying.
 * Same grammar as the Shared Core: a 24x24 canvas, rounded ink strokes over a soft fill, and the accent
 * on the part that carries the meaning. Avatar slots sit on one rounded tile so a missing photo still
 * reads as a portrait of the record's kind.
 */

const tile = <rect fill={soft} x="2.5" y="2.5" width="19" height="19" rx="6" />;

export const siteGlyphsBatch1 = {
  // Field notebook and animal care
  "animals-species-guide": <>
    <path fill={soft} d="M2 5.1q5.6-1.95 10 1.1 4.4-3.05 10-1.1v14q-5.6-1.95-10 1.1-4.4-3.05-10-1.1ZM12 6.2v14" />
    <path strokeWidth="1.35" d="M5 9q2-.25 4 .6m-4 2.9q2-.25 3 .2" />
    <g fill={accent} stroke="none">
      <path d="M14.55 14.1c0-1.05 1.4-2.9 2.45-2.9s2.45 1.85 2.45 2.9c0 1.85-1.7 1.1-2.45 1.1s-2.45.75-2.45-1.1Z" />
      <ellipse cx="17" cy="8.9" rx="1" ry="1.28" />
      <ellipse cx="14.45" cy="10.3" rx=".88" ry="1.13" transform="rotate(-25 14.45 10.3)" />
      <ellipse cx="19.55" cy="10.3" rx=".88" ry="1.13" transform="rotate(25 19.55 10.3)" />
    </g>
  </>,
  "animals-animal-profile": <>
    <rect fill={soft} x="2" y="4.25" width="20" height="15.5" rx="2.8" />
    <path d="M15.4 10h3.5m-3.5 4h2.25" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M5.1 12.5V7.9q0-.9.8-.45L8.3 9q1.1-.25 2.15 0l2.05-1.6q.75-.5.75.4v4.7c0 5.6-8.15 5.6-8.15 0Zm3.65-.5a.84.84 0 1 0-1.68 0 .84.84 0 1 0 1.68 0Zm2.9 0a.84.84 0 1 0-1.68 0 .84.84 0 1 0 1.68 0Z" />
  </>,
  "animals-encounter": <>
    <path fill={soft} d="M2.05 14.6 5.3 5.3q.4-1.1 1.7-1.1h1.4q1.1 0 1.2 1.3l.8 10m11.55-.9L18.7 5.3q-.4-1.1-1.7-1.1h-1.4q-1.1 0-1.2 1.3l-.8 10" />
    <path d="M10 8.6q2-1 4 0M10.5 12h3" />
    <circle fill={soft} cx="6.15" cy="15.6" r="4.35" />
    <circle fill={soft} cx="17.85" cy="15.6" r="4.35" />
    <path fill={accent} stroke="none" d="M4.15 15.6a2 2 0 0 1 4 0 2 2 0 0 1-4 0Zm11.7 0a2 2 0 0 1 4 0 2 2 0 0 1-4 0Z" />
  </>,
  "animals-feed-bowl": <>
    <path fill={soft} d="M2 13h20l-2.1 6.1q-.5 1.4-2.1 1.4H6.2q-1.6 0-2.1-1.4Z" />
    <path strokeWidth="1.4" d="M9.7 16.75h4.6" />
    <g transform="rotate(-11 12 7)">
      <path fill={accent} stroke="none" d="M8.45 4.9h7.1c.75-3.95 6.55-2.15 3.35 1.55 3.2 3.7-2.6 5.5-3.35 1.55h-7.1C7.7 11.95 1.9 10.15 5.1 6.45 1.9 2.75 7.7.95 8.45 4.9Z" />
    </g>
  </>,
  "animals-water-bowl": <>
    <path fill={soft} d="M2 13h20l-2.1 6.1q-.5 1.4-2.1 1.4H6.2q-1.6 0-2.1-1.4Z" />
    <path strokeWidth="1.4" d="M6.8 16.75q1.3-1.1 2.6 0t2.6 0 2.6 0 2.6 0" />
    <path fill={accent} stroke="none" d="M12 1.25C10.65 3.5 8.35 5.6 8.35 7.7a3.65 3.65 0 0 0 7.3 0C15.65 5.6 13.35 3.5 12 1.25Z" />
  </>,
  "animals-habitat": <>
    <path fill={soft} d="M3 5.45h18V18a2.35 2.35 0 0 1-2.35 2.35H5.35A2.35 2.35 0 0 1 3 18Z" />
    <path d="M1.7 2.25h20.6M3 17.4q4.4-3 8-1t10-.5M14.6 17q-.2-4 1.2-5.6" />
    <path fill={accent} stroke="none" d="M5.35 14.03c.4-4.6 5.3-5.35 6.4.45q-3.15-1.4-6.4-.45ZM14.2 12c-.1-3 1.8-4.35 5-4.45.05 3.1-1.6 4.75-5 4.45Z" />
  </>,
  "animals-weight-check": <>
    <path fill={soft} d="M6 6.4h12l2.45 11.9a2 2 0 0 1-2 2.4H5.55a2 2 0 0 1-2-2.4Z" />
    <path d="M2.6 3.1q.3 3.3 3.4 3.3h12q3.1 0 3.4-3.3" />
    <path strokeWidth="1.4" d="M7.35 14a4.65 4.65 0 0 1 9.3 0" />
    <path fill={accent} stroke="none" d="M14.3 12.25 13.6 16a1.75 1.75 0 1 1-2.85-1.65Z" />
  </>,
  "animals-vet-visit": <>
    <path fill={soft} d="M3 4.5v5a5 5 0 0 0 10 0v-5" />
    <path d="M2.2 3.6h2.3m7 0h2.3M8 14.5v1.2a5.25 5.25 0 0 0 10.5 0v-1.8" />
    <circle fill={soft} cx="18.5" cy="10.8" r="3.8" />
    <circle fill={accent} stroke="none" cx="18.5" cy="10.8" r="1.95" />
  </>,
  "animals-vaccination": <>
    <g transform="rotate(45 12 12)">
      <path fill={soft} d="M8.5 5.8h7v11l-2 2h-3l-2-2Z" />
      <path d="M9.7 1.1h4.6M12 1.1v4.6m-5.4 0h10.8M12 19v4M8.5 9.15H11" />
      <path fill={accent} stroke="none" d="M10.3 11.55h3.4v4.6l-.85.85h-1.7l-.85-.85Z" />
    </g>
  </>,
  "animals-medicine": <>
    <rect fill={soft} x="5" y="6.8" width="14" height="14.8" rx="2.5" />
    <rect fill={soft} x="4.5" y="2.2" width="15" height="4.6" rx="1.4" />
    <path fill={accent} stroke="none" d="M10.35 9.7h3.3v2.85h2.85v3.3h-2.85v2.85h-3.3v-2.85H7.5v-3.3h2.85Z" />
  </>,
  "animals-breed": <>
    <path fill={soft} d="M8.3 12.45 4.6 20l4-.8 1.65 2.55L12 17l1.75 4.75 1.65-2.55 4 .8-3.7-7.55Z" />
    <circle fill={soft} cx="12" cy="9.25" r="7" />
    <g fill={accent} stroke="none">
      <path d="M8.75 11.65c0-1.3 1.95-3.5 3.25-3.5s3.25 2.2 3.25 3.5c0 2.15-2.15 1.25-3.25 1.25s-3.25.9-3.25-1.25Z" />
      <ellipse cx="12" cy="5.99" rx="1.1" ry="1.32" />
      <ellipse cx="8.85" cy="7.5" rx="1.03" ry="1.32" />
      <ellipse cx="15.15" cy="7.5" rx="1.03" ry="1.32" />
    </g>
  </>,
  "animals-behavior": <>
    <path fill={soft} d="M5.65 16.95c0-2.6 3.95-6.15 6.35-6.15s6.35 3.55 6.35 6.15c0 4.5-4.05 3.25-6.35 3.25s-6.35 1.25-6.35-3.25Z" />
    <path strokeWidth="1.55" d="M1.45 7.8q.55-2.3 2.35-3.55M22.55 7.8q-.55-2.3-2.35-3.55" />
    <g fill={accent} stroke="none">
      <ellipse cx="9.35" cy="5.4" rx="1.88" ry="2.85" />
      <ellipse cx="14.65" cy="5.4" rx="1.88" ry="2.85" />
      <ellipse cx="4.8" cy="10.15" rx="1.83" ry="2.47" />
      <ellipse cx="19.2" cy="10.15" rx="1.83" ry="2.47" />
    </g>
  </>,
  "animals-adoption": <>
    <path fill={soft} d="M12 21.4C9.6 19.6 2 14.45 2 9.2c0-5.5 5.9-8.05 10-3.7 4.1-4.35 10-1.8 10 3.7 0 5.25-7.6 10.4-10 12.2Z" />
    <g fill={accent} stroke="none">
      <path d="M8.25 14.35c0-1.45 2.35-3.9 3.75-3.9s3.75 2.45 3.75 3.9c0 2.4-2.5 1.55-3.75 1.55s-3.75.85-3.75-1.55Z" />
      <ellipse cx="12" cy="8.55" rx="1.12" ry="1.25" />
      <ellipse cx="8.35" cy="9.75" rx="1.24" ry="1.6" />
      <ellipse cx="15.65" cy="9.75" rx="1.24" ry="1.6" />
    </g>
  </>,
  "animals-litter": <>
    <path strokeWidth="1.45" d="M5 13.25V13q0-1.3 1.3-1.3h11.4q1.3 0 1.3 1.3v.25M12 9v4.35" />
    <path fill={soft} strokeWidth="1.45" d="M2.1 14.5 3.8 16h2.4l1.7-1.5v3.55a2.9 2.9 0 0 1-5.8 0Zm14 0 1.7 1.5h2.4l1.7-1.5v3.55a2.9 2.9 0 0 1-5.8 0Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M8 2.3 10.6 4h2.8L16 2.3v3.8a4 4 0 0 1-8 0ZM9.65 6.4a.8.8 0 1 0 1.6 0 .8.8 0 1 0-1.6 0Zm3.1 0a.8.8 0 1 0 1.6 0 .8.8 0 1 0-1.6 0Z" />
    <path fill={accent} stroke="none" d="M9.5 14.5 11.15 16h1.7l1.65-1.5v4a2.5 2.5 0 0 1-5 0Z" />
  </>,
  "animals-avatar-dog": <>
    {tile}
    <path strokeWidth="1.35" d="M8.4 8.3c1.5-2.6 5.7-2.6 7.2 0M7 12.3v1.4c0 2.75 1.55 4.7 3.3 4.7q1 0 1.7-.75.7.75 1.7.75c1.75 0 3.3-1.95 3.3-4.7v-1.4" />
    <g fill={ink} stroke="none">
      <ellipse cx="9.8" cy="11.65" rx=".86" ry="1.06" />
      <ellipse cx="14.2" cy="11.65" rx=".86" ry="1.06" />
      <path d="M10.15 14.05c0-1.1 3.7-1.1 3.7 0 0 .7-1.15 1.9-1.85 1.9s-1.85-1.2-1.85-1.9Z" />
    </g>
    <path fill={accent} stroke="none" d="M9.3 7.3C8 6 5.2 8 4.6 11.6c-.5 3.1 2.1 3.8 3.1 1.6.8-1.8 1-4.1 1.6-5.9Zm5.4 0c1.3-1.3 4.1.7 4.7 4.3.5 3.1-2.1 3.8-3.1 1.6-.8-1.8-1-4.1-1.6-5.9Z" />
  </>,
  "animals-avatar-cat": <>
    {tile}
    <path strokeWidth="1.35" d="M6.55 11.5c-.55-1.85-.42-4.4.04-5.7 1.55.3 2.87 1.3 3.72 2.5a7 7 0 0 1 3.38 0c.85-1.2 2.17-2.2 3.72-2.5.46 1.3.59 3.85.04 5.7M8.75 17.2q3.25 2.3 6.5 0" />
    <path d="m5.15 13.2 2.9.5m-2.8 2.45 2.8-.65m10.8-2.3-2.9.5m2.8 2.45-2.8-.65" strokeWidth="1.1" />
    <path fill={ink} stroke="none" d="M10.7 14c-.4-.6 3-.6 2.6 0L12 15.5Z" />
    <g fill={accent} stroke="none">
      <ellipse cx="9.55" cy="11.7" rx="1" ry="1.35" />
      <ellipse cx="14.45" cy="11.7" rx="1" ry="1.35" />
    </g>
  </>,
  "animals-avatar-bird": <>
    {tile}
    <path strokeWidth="1.32" d="M5.75 17.95 8 14m.2-2.6c2.2-2.5 2.9-5.4 6.1-5.4 2.1 0 3.4 1.8 3.4 4.1 0 4.55-3.45 8.1-8.1 6.2l-3.85 1.65" />
    <path fill={ink} stroke="none" d="M17.6 8.3 20 9.7l-2.4 1.05Z" />
    <circle fill={ink} stroke="none" cx="14.7" cy="9" r=".85" />
    <path fill={accent} stroke="none" d="M14.9 11.45C13.65 14.8 9.4 15.9 4.7 14.5c3.25-.8 4.65-5.15 8.1-4.1.85.2 1.55.6 2.1 1.05Z" />
  </>,
  "animals-avatar-reptile": <>
    {tile}
    <path strokeWidth="1.32" d="m11.8 9.6-2.1-2.4-2.2.9m2.2-.9-.1-1.3M14.4 11.5l2.3 1.9 1.3-1.15m-1.3 1.15.2 1.5m-7.1-2.6L7 11.15l-1.2 1.7m1.2-1.7-1.2-.7m6.9 3.1 1.35 2.8-1.55 1.8m1.55-1.8 1.45.7" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M5.6 15.2c.5 1.95 3.15 2.15 3.15.25 0-3.85.35-5.6 3.6-6.7-.2-2.2 3.5-3.65 5.25-3.5 1.5.15 1.45 1.55.95 3.25-.55 1.9-1.85 3.1-3.75 2.95-.65 2.45-3.65 2.75-4.1 4.9C9.85 20.2 4 18.85 5.6 15.2ZM15.9 7.7a.76.76 0 1 1-1.52 0 .76.76 0 1 1 1.52 0Zm1.4 1.45a.76.76 0 1 1-1.52 0 .76.76 0 1 1 1.52 0Z" />
  </>,

  // Herbarium, greenhouse and garden beds
  "plants-plant-record": <>
    <rect fill={soft} x="4" y="3.3" width="16.5" height="17.9" rx="2.1" />
    <path d="M2.5 7h3m-3 5h3m-3 5h3" />
    <path strokeWidth="1.4" d="M9.25 17.35q.6-1.4 1.8-2.9" />
    <path fill={accent} stroke="none" d="M10.05 14.1C7.6 9 12.3 6.7 17.55 6.65c.9 5.85-1.6 9.5-6.05 8.8l3.15-5.1Z" />
  </>,
  "plants-species-id": <>
    <circle fill={soft} cx="10.4" cy="10.35" r="7.85" />
    <path strokeWidth="2.45" d="m16.1 16.2 5.05 5.15" />
    <path fill={accent} stroke="none" d="M7.15 13.8C4.85 9.6 8 6.55 14.7 6.2c.5 5.55-1.75 9.5-6.35 8.5l3.05-5Z" />
  </>,
  "plants-water-can": <>
    <path fill={soft} d="M2.5 10h11.4v1.5l5.9-5.2 1.55 1.85-7.45 8.6v1.05a2.4 2.4 0 0 1-2.4 2.4H4.9a2.4 2.4 0 0 1-2.4-2.4Z" />
    <path d="M4.25 10V7.65a3.95 3.95 0 0 1 7.9 0V10m6.7-4.85 3.35 4" />
    <path fill={accent} stroke="none" d="M20.5 12.8q-1.95 2.4-1.95 3.65a1.95 1.95 0 0 0 3.9 0q0-1.25-1.95-3.65ZM5.2 13.1h6v2.1h-6Z" />
  </>,
  "plants-sun-exposure": <>
    <circle fill={soft} cx="12" cy="12" r="6.3" />
    <path d="M12 1.6v1.8m0 17.2v1.8M1.6 12h1.8m17.2 0h1.8M4.55 4.55l1.3 1.3m12.3 12.3 1.3 1.3m0-14.9-1.3 1.3m-12.3 12.3-1.3 1.3" />
    <circle fill={accent} stroke="none" cx="12" cy="12" r="4.05" />
  </>,
  "plants-soil-mix": <>
    <rect fill={soft} x="2.5" y="4" width="19" height="16" rx="2" />
    <path strokeWidth="1.45" d="M2.7 14.35q4.25-2.3 9.3 0t9.3 0" />
    <g fill={ink} stroke="none">
      <circle cx="7" cy="16.5" r="1" />
      <circle cx="10.6" cy="16.95" r=".85" />
      <circle cx="17.3" cy="17.5" r=".78" />
    </g>
    <path fill={accent} stroke="none" d="M4.5 6.25h15v5.55q-3.25 1.35-7.4-.3-4.4-1.65-7.6-.45Z" />
  </>,
  "plants-seed-packet": <>
    <g transform="rotate(-9 12 12)">
      <rect fill={soft} x="4.25" y="2.8" width="15.5" height="18.4" rx="1.8" />
      <path d="M4.4 7.1h15.2" />
      <path fill={accent} stroke="none" d="M9.15 17.3q-3.45-3.5 3.2-8.35 5.85 6.35 1.3 9.1-1.75.95-3.15.15l1.85-5.7Z" />
    </g>
  </>,
  "plants-germination": <>
    <path fill={soft} d="M2.4 18q3.85-2.85 8.45-.85 5.6-2.7 10.75.85v3.2H2.4Z" />
    <path d="M12 16.35c0-3.7.3-5.2 1.35-6.9m-1.4 4.4-1.75-1.6" />
    <path fill={accent} stroke="none" d="M11.2 11.45C11.5 7.3 7.7 5.8 3 6c.4 4.8 2.3 7 7 6.7L6.9 9Zm1.2-2.55C12 4.4 15.55 2.1 21.2 2.35c-.05 5.1-2.65 7.65-7.35 7.65l3.6-4.4Z" />
  </>,
  "plants-propagation": <>
    <path fill={soft} d="M5.3 10.4h13.4l-1.25 2.8.7 5.65a2.35 2.35 0 0 1-2.3 2.65h-7.7a2.35 2.35 0 0 1-2.3-2.65l.7-5.65Z" />
    <path strokeWidth="1.4" d="M6.8 13.8h10.4M10 6l2.4 4.45-.5 5.65-2.1 2.1m2.15-2.6 2.25 1.75M12 9.7l2-3.45" />
    <path fill={accent} stroke="none" d="M11.35 7.7c-4.8.2-6.75-1.75-7-5.4 4.55-.2 6.9 1.95 7 5.4Zm1.1-.55c.9-3.9 3.6-5.6 8.4-5.4-.5 4.2-3.4 6.35-8.4 5.4Z" />
  </>,
  "plants-repot": <>
    <path fill={soft} d="M4 13.35h16l-1.7 6.85q-.3 1.25-1.65 1.25h-9.3q-1.35 0-1.65-1.25Z" />
    <rect fill={soft} x="2.9" y="10.4" width="18.2" height="3.4" rx="1" />
    <path stroke={accent} strokeWidth="2.2" d="M5.5 6.85C7.3 2 14.5 1 18.05 6.35M18.3 2.65l.2 4.5-4.45-.15" />
  </>,
  "plants-fertilizer": <>
    <path fill={soft} d="M8 6.25h8v2.1l3.15 3.25v7.9q0 1.95-2.05 1.95H6.9q-2.05 0-2.05-1.95v-7.9L8 8.35Z" />
    <rect fill={soft} x="7.15" y="2.4" width="9.7" height="3.85" rx="1" />
    <path fill={accent} stroke="none" d="M8.8 17.65c-1.25-4.25 2.25-6.4 7.05-6.45.1 5.25-1.8 7.7-5.85 7.35l2.6-4.05Z" />
  </>,
  "plants-leaf-damage": <>
    <path fill={soft} d="M6 18c-4.5-7.15.2-13.9 14.25-15.5l.2 4.45c-4.3-.95-5.15 4.85-.65 5.1C18.5 19.1 12.65 21.9 6 18Z" />
    <path d="M2.65 21.35 13.9 10.1" />
    <g fill={accent} stroke="none">
      <circle cx="9.1" cy="8.95" r="1.45" />
      <circle cx="14.55" cy="14.8" r="1.9" />
    </g>
  </>,
  "plants-pest-watch": <>
    <path d="M9.45 5.7 7.4 2.65m7.15 3.05 2.05-3.05M6.5 10.4 3 8.3m3.1 6.05H2.45m4.5 3.6L4 20.65M17.5 10.4 21 8.3m-3.1 6.05h3.65m-4.5 3.6L20 20.65" />
    <path fill={soft} d="M8.45 8.45a3.55 3.55 0 0 1 7.1 0Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M11.25 9.5V21C4.55 20.45 4 10.4 11.25 9.5Zm1.5 0V21C19.45 20.45 20 10.4 12.75 9.5Zm-5.05 5a1.05 1.05 0 1 0 2.1 0 1.05 1.05 0 1 0-2.1 0Zm6.5 0a1.05 1.05 0 1 0 2.1 0 1.05 1.05 0 1 0-2.1 0Z" />
  </>,
  "plants-flowering": <>
    <path d="M11.8 13.2q-.45 4.55.2 8.5" />
    <path fill={ink} stroke="none" d="M12 21.5q1.25-4.85 7.4-5.25-1.7 5.55-7.4 5.25Z" />
    <path fill={soft} d="M8.8 5.1a3.2 3.2 0 0 1 6.4 0c5-1.35 6.05 4.8 1.95 5.9 1.25 3.65-3.4 5.45-5.15 2.15-2.55 3.55-7.2 1.05-5.15-2.15-4.55-1.25-2.45-7.1 1.95-5.9Z" />
    <circle fill={accent} stroke="none" cx="12" cy="8.55" r="2.6" />
  </>,
  "plants-harvest": <>
    <path fill={soft} d="M2.2 11.7h19.6l-2.05 7.5q-.45 1.5-2 1.5H6.25q-1.55 0-2-1.5Z" />
    <path strokeWidth="1.5" d="M7.1 14.75l.7 3.15M12 14.75v3.15m4.9-3.15-.7 3.15M8.2 6.8l-1.6-3.15M15 6.25q.95-2.5 3.75-3.4" />
    <path fill={accent} stroke="none" d="M4.1 9.85C3.75 5.55 8.8 4.15 11 7.1q-.7 1.05-.75 2.75Zm7.55 0c.85-6.3 8.85-5.2 8.25 0Z" />
  </>,
  "plants-garden-bed": <>
    <rect fill={soft} x="2" y="12" width="20" height="8.4" rx="1.4" />
    <path strokeWidth="1.45" d="M2 16.15h20M6.7 12V8m10.6 4V8" />
    <path fill={accent} stroke="none" d="M6.8 9.5q-4.25.45-5.1-4.7 3.4-.2 4.5 1.95.5-3.25 5.15-3.65Q11.05 8.55 6.8 9.5Zm10.4 0q4.25.45 5.1-4.7-3.4-.2-4.5 1.95-.5-3.25-5.15-3.65.3 5.45 4.55 6.4Z" />
  </>,
  "plants-avatar-succulent": <>
    {tile}
    <g stroke="none">
      <path fill={ink} d="M9.05 9.15Q7.5 7.75 5.3 7.55q.1 1.9 1.25 3.7 1.45.3 3.1 1.45-.55-1.55-.6-3.55Zm5.9 0q1.55-1.4 3.75-1.6-.1 1.9-1.25 3.7-1.45.3-3.1 1.45.55-1.55.6-3.55ZM8.7 16.7Q10.5 19 12 19.45q1.5-.45 3.3-2.75-2.1.45-3.3-.4-1.2.85-3.3.4Z" />
      <path fill={accent} d="M12 4.75c-2.8 3.65-2.45 6.05 0 9.7 2.45-3.65 2.8-6.05 0-9.7ZM4.4 12.15q4-.05 6.55 3.4c-3.45.85-5.55-.75-6.55-3.4Zm15.2 0q-4-.05-6.55 3.4c3.45.85 5.55-.75 6.55-3.4Z" />
    </g>
  </>,
  "plants-avatar-houseplant": <>
    {tile}
    <path strokeWidth="1.3" d="M12.5 15.2c0-2.4.25-3.2 1.2-4.9M12.35 14.2 10 12" />
    <path fill={ink} stroke="none" d="M10.45 8.6c-1.4-1.45-3.2-1.55-5.3-1.25.25 3.6 1.75 5.5 5.2 5.35L7.9 9.5l3.65 2.25q0-2.15-1.1-3.15Z" />
    <path fill={accent} stroke="none" d="M12.6 10.5c-.65-3.9 2.75-5.8 6.4-5.35l-.15 2.3-2.55.8 2.15.35q-.85 3.1-4.9 3.1l2.6-4.2Z" />
    <path fill={accent} stroke="none" d="M7.6 14.8h8.8l-.95 3.55a1.3 1.3 0 0 1-1.3.95h-4.3a1.3 1.3 0 0 1-1.3-.95Z" />
  </>,
  "plants-avatar-tree": <>
    {tile}
    <path strokeWidth="1.45" d="M12 19V11.15m0 4.4L8.5 13m3.5 1.45 3.5-2.35M9.6 19h4.8" />
    <path fill={accent} stroke="none" d="M8.55 15.15C4.05 15.75 3.2 9.7 7.2 8.8 8.25 3.6 15.65 3.45 16.6 8.2c4.5 1.2 3.3 7.65-1.7 6.75l1.9-1.65c1.55-1.45-.35-4-2.05-2.65l-.95.7v-.55a1.8 1.8 0 0 0-3.6 0v1.3l-.75-.55c-1.8-1.3-3.85 1.35-2 2.75Z" />
  </>,

  // Topo maps and the expedition log
  "adventures-summit": <>
    <path fill={soft} d="M2 20.5 10.3 7l4.35 7.05 2.1-3.1L22 20.5Z" />
    <path d="m6.8 12.7 2.1 1.55 2.2-2 2.7.45m.85 1.35 1.65 2.7M10.3 7V2.3" />
    <path fill={accent} stroke="none" d="M11.8 2.25c2-1.1 4.1 1.4 7 .25l-1.6 2 1.6 1.8c-2.9 1.15-5-1.35-7-.25Z" />
  </>,
  "adventures-trailhead": <>
    <path fill={soft} d="M11 12H5l-3.25 3.15L5 18.3h6Z" />
    <path d="M11 2v19.25m-4.75.2h9.5" />
    <path fill={accent} stroke="none" d="M12.65 3.45h6.5l3.35 3.4-3.35 3.4h-6.5Z" />
  </>,
  "adventures-trail-loop": <>
    <path fill={soft} stroke="none" d="M8 19C1 19 .5 11 5.8 9.35c5.9-1.75 4.7-7.7 11-6 8.8 2.4 3.1 16.5-8.8 15.65Z" />
    <path d="M5.3 18.25C1 16.45 1.45 10.7 5.8 9.35c5.9-1.75 4.7-7.7 11-6 8 2.15 3.8 13.45-4.4 15.35M14.4 16l-2.5 3.05 3.75 1.4" />
    <path strokeWidth="1.25" d="M7.15 13.3c5-.9 6.3-6.85 8.4-5.6q2 1.2-.4 4.25" />
    <circle fill={accent} stroke="none" cx="7.65" cy="19" r="2.8" />
  </>,
  "adventures-elevation-profile": <>
    <path fill={soft} d="M2.25 16.6 6.4 11l3.05 3.2 5.45-8.6 4.45 6.85 2.4-2.6V20H2.25Z" />
    <path strokeWidth="1.25" d="M14.8 11.4v1.8m0 2.45v1.8" />
    <circle fill={accent} stroke="none" cx="14.9" cy="5.7" r="3.05" />
  </>,
  "adventures-waypoint": <>
    <path fill={soft} d="M8.35 15.6c-9.25 1-8.4 6.15 1.35 5.9 7.2-.15 15.85-3.35 10.35-6.5l-3.65-1.35" />
    <path strokeWidth="1.3" d="M3 13.65q1.5-1.35 3.45-1.75M18 11q2.35.45 3.7 1.55" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12 18.55C10.25 16.75 5.85 11.55 5.85 8a6.15 6.15 0 1 1 12.3 0c0 3.55-4.4 8.75-6.15 10.55ZM9.55 8a2.45 2.45 0 1 0 4.9 0 2.45 2.45 0 1 0-4.9 0Z" />
  </>,
  "adventures-campsite": <>
    <path fill={soft} d="M2 19.75 10.4 5.1h4.25L22 19.75Z" />
    <path d="M8.85 2.5l10 17.25M12 2.5l-1.6 2.6" />
    <path fill={accent} stroke="none" d="M6.3 18.05 10.4 10.15l4.15 7.9Z" />
  </>,
  "adventures-permit": <>
    <g transform="rotate(-8 12 12)">
      <path fill={soft} d="M2 5.3h20v4.3a2.4 2.4 0 0 0 0 4.8v4.3H2v-4.3a2.4 2.4 0 0 0 0-4.8Z" />
      <path strokeWidth="1.35" d="M16.75 5.4v2.3m0 3v2.6m0 3v2.3" />
      <path fill={accent} stroke="none" d="M5.25 15.75 9.15 8l2.05 4.05 1.35-2.1 2.55 5.8Z" />
    </g>
  </>,
  "adventures-gear-list": <>
    <path d="M9 5.85v-.8a3 3 0 0 1 6 0v.8M4.15 13H2.3v5.5q0 1.1 2.2 1.1M19.85 13h1.85v5.5q0 1.1-2.2 1.1" />
    <rect fill={soft} x="4.4" y="5.4" width="15.2" height="16.2" rx="3.9" />
    <path d="M4.5 10h15M9 10v1.75M15 10v1.75" />
    <rect fill={accent} stroke="none" x="7.45" y="14.1" width="9.1" height="4.8" rx="1.4" />
  </>,
  "adventures-bucket-list": <>
    <path fill={soft} d="M13.5 3.3h4.1q2.8 0 2.8 2.8v12.35q0 2.45-2.45 2.45H6.05q-2.45 0-2.45-2.45v-6.3" />
    <path d="M13.55 8.1H17M8 13h9m-9 4.2h6" />
    <path fill={accent} stroke="none" d="M6.85 1.1 8.6 4.45l3.8.65-2.7 2.7.55 3.7-3.4-1.7-3.4 1.7L4 7.8 1.3 5.1l3.8-.65Z" />
  </>,
  "adventures-completed-outing": <>
    <path fill={soft} d="M10 19.85H1.65l8.55-15.9 3.55 6.5 2.45-4.1 1.6 2.75" />
    <path d="M7.05 9.8 9 11.15l1.65-1.35 2.65.3" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.7 16.65a5.6 5.6 0 1 1-11.2 0 5.6 5.6 0 1 1 11.2 0Zm-8.9.3 2.05 2a.85.85 0 0 0 1.25 0l3.4-3.8a.85.85 0 1 0-1.3-1.1l-2.8 3.15-1.4-1.45a.85.85 0 0 0-1.2 1.2Z" />
  </>,
  "adventures-conditions": <>
    <path fill={soft} d="M7.1 18a3.5 3.5 0 1 1 .35-6.95A5.7 5.7 0 0 1 18.7 12 3 3 0 0 1 19 18Z" />
    <path strokeWidth="1.4" d="M6.95 1.65v1.4m-4.05.4 1.15 1.1M1.3 8h1.5m6.75 13.75.7-1.4m4.1 1.4.7-1.4" />
    <path fill={accent} stroke="none" d="M4.15 9.65C2.25 5.65 7.2 2.3 10.05 5.3Q7.05 6.5 6.3 9.25Z" />
  </>,
  "adventures-water-source": <>
    <path fill={soft} d="M6.05 15C.4 16.1.45 19.7 6.75 21c6.45 1.35 15.05-.05 15.05-3.15q0-1.95-3.85-2.85" />
    <path strokeWidth="1.25" d="M7.25 17.85q4.75 1.6 9.5 0" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12 1.3c-1.95 3.2-5.3 6.3-5.3 9.1a5.3 5.3 0 1 0 10.6 0c0-2.8-3.35-5.9-5.3-9.1Zm-3.6 9.6q.2 2.4 2.4 3.05c1 .25 1.3-1.1.45-1.45q-1.2-.5-1.4-1.75c-.15-.85-1.45-.75-1.45.15Z" />
  </>,
  "adventures-field-journal": <>
    <rect fill={soft} x="3.3" y="3.1" width="17.4" height="17.8" rx="2.25" />
    <path d="M7.15 3.35v17.3M11 16.95h5.9" />
    <path fill={accent} stroke="none" d="M9.15 14 12.8 7.25l2.15 3.8 1.45-2.25 2.35 5.2Z" />
  </>,
  "adventures-avatar-hike": <>
    {tile}
    <path strokeWidth="1.35" d="M5.85 17.5h3.2l1.6-.95 1.8.95h5.65m-11.8.2v.9m7.1-.9v.9m3-.9v.9" />
    <path fill={accent} stroke="none" d="M5.6 15.4V6.65q0-1 1-1h4.75v1.9H8.9V9h2.9l.65 1.15H9.8v1.45h4.15q1.05.4 2.3.5 2.7.15 2.7 3.3h-6.2l-2.15-1.1-1.85 1.1Z" />
  </>,
  "adventures-avatar-camp": <>
    {tile}
    <path strokeWidth="1.35" d="M4.95 17.95 10.8 7.3l6 10.65Zm5.85-10.65-1-1.8m1 1.8 1-1.8" />
    <path fill={accent} stroke="none" d="M8.25 16.15 10.8 11.3l2.65 4.85ZM16.45 5.35a2.65 2.65 0 0 0 2.4 4.05A2.88 2.88 0 1 1 16.45 5.35Z" />
  </>,
  "adventures-avatar-paddle": <>
    {tile}
    <path strokeWidth="1.3" d="M5.6 17.65q1.6 1.35 3.2 0t3.2 0 3.2 0 3.2 0M10 13.8l5.15-8.15m-1.5-.45 2.6 1.4" />
    <path fill={accent} stroke="none" d="M4.55 10.8q7.15 2.35 14.9 0-1.45 5-7.45 5.05-6-.05-7.45-5.05Z" />
  </>,

  // Night sky and bodygraph
  "hd-universe-bodygraph": <>
    <g strokeWidth="1.1">
      <path d="M12 6v3m-1.5.4L4 15.1m9.5-5.7L20 15M4.5 17.7 10 21m9.5-3.3L14 21M6 16.5l4.6.6M12 18v2.5m1.3-3.5 3-2" />
      <path fill={soft} d="M2.7 13.6v5.15l4.1-2.6ZM21.3 13.6v5.15l-3.2-2.6Z" />
      <path fill={ink} stroke="none" d="m12 1 2.45 3H9.55ZM9.55 5h4.9L12 7.7ZM9.2 8.3h5.6v1.85H9.2ZM9 20.6h6l1.2 2H7.8Z" />
      <circle fill={soft} cx="12" cy="17.5" r="1.45" />
      <circle fill={ink} stroke="none" cx="16.15" cy="14.85" r=".92" />
    </g>
    <path fill={accent} stroke="none" d="M12 15.65c-1.35-1.1-3.1-2.1-3.1-3.35 0-1.55 1.85-2.05 3.1-.7 1.25-1.35 3.1-.85 3.1.7 0 1.25-1.75 2.25-3.1 3.35Z" />
  </>,
  "hd-universe-type": <>
    <circle fill={soft} cx="12" cy="12" r="9.55" />
    <path strokeWidth="1.3" d="M12 2.55v2.9m0 13.1v2.9M2.55 12h2.9m13.1 0h2.9" />
    <path fill={accent} stroke="none" d="M12 7.1Q12.85 11 17 12q-4.15 1-5 4.9Q11.15 13 7 12q4.15-1 5-4.9Z" />
  </>,
  "hd-universe-strategy": <>
    <circle fill={soft} cx="12" cy="12" r="9.45" />
    <path strokeWidth="1.3" d="M12 2.6v2m0 14.8v2M2.6 12h2m14.8 0h2" />
    <path fill={ink} stroke="none" d="M6.35 17.65 9 11.7l3.3 3.3Z" />
    <path fill={accent} stroke="none" d="M17.95 6.05 14 14.25 9.75 10Z" />
  </>,
  "hd-universe-authority": <>
    <path d="M12 4.2v16.3M7.75 21h8.5M4.4 9 19.6 6" />
    <path fill={soft} d="M1.5 15.25 4.6 9l3.1 6.25a3.1 3.1 0 0 1-6.2 0Zm0 0h6.2M16.3 12.25 19.4 6l3.1 6.25a3.1 3.1 0 0 1-6.2 0Zm0 0h6.2" />
    <circle fill={accent} stroke="none" cx="12" cy="4.15" r="2.65" />
  </>,
  "hd-universe-profile-lines": <>
    <rect fill={soft} stroke="none" x="1.45" y="2" width="9.6" height="20" rx="2" />
    <rect fill={soft} stroke="none" x="12.95" y="2" width="9.6" height="20" rx="2" />
    <path strokeWidth="1.55" d="M3.3 3.6h5.9m-5.9 3.3h5.9m-5.9 3.3h5.9m-5.9 6.9h5.9m-5.9 3.3h5.9m5.6-16.8h5.9m-5.9 3.3h5.9m-5.9 3.3h5.9m-5.9 3.3h5.9m-5.9 3.3h5.9" />
    <rect fill={accent} stroke="none" x="2" y="12.45" width="8.5" height="2.6" rx="1.25" />
    <rect fill={accent} stroke="none" x="13.5" y="19.05" width="8.5" height="2.6" rx="1.25" />
  </>,
  "hd-universe-defined-center": <>
    <path d="M12 1.9v3.3m0 13.6v3.3M1.9 12h3.3m13.6 0h3.3" />
    <rect fill={soft} x="5.2" y="5.2" width="13.6" height="13.6" rx="2.35" />
    <rect fill={accent} stroke="none" x="7.5" y="7.5" width="9" height="9" rx="1.15" />
  </>,
  "hd-universe-open-center": <>
    <path d="M12 1.9v3.3m0 13.6v3.3M1.9 12h3.3m13.6 0h3.3" />
    <rect fill={soft} stroke="none" x="5.2" y="5.2" width="13.6" height="13.6" rx="2.35" />
    <path d="M5.2 14.45v-4.9M9.55 5.2h4.9m4.35 4.35v4.9m-4.35 4.35h-4.9" />
    <path stroke={accent} strokeWidth="1.85" d="M5.2 7.1q0-1.9 1.9-1.9m9.8 0q1.9 0 1.9 1.9m0 9.8q0 1.9-1.9 1.9m-9.8 0q-1.9 0-1.9-1.9" />
  </>,
  "hd-universe-channel": <>
    <path fill={soft} d="M2.2 5.75 9 12l-6.8 6.25Z" />
    <rect fill={soft} x="15.25" y="7.9" width="6.6" height="8.2" rx="1.2" />
    <path d="M6.15 9.35h9.1m-9.1 5.3h9.1" />
    <rect fill={accent} stroke="none" x="9.55" y="10.85" width="4.75" height="2.3" rx=".75" />
  </>,
  "hd-universe-gate": <>
    <circle fill={soft} cx="12" cy="12" r="9.45" />
    <circle fill={soft} cx="12" cy="12" r="4.85" />
    <path d="M12 2.55v4.5M2.55 12h4.5m9.9 0h4.5M12 16.95v4.5M5.3 5.3l3.2 3.2m7 7 3.2 3.2m-13.4 0 3.2-3.2" />
    <circle fill={ink} stroke="none" cx="12" cy="12" r="1.5" />
    <path fill={accent} stroke="none" d="M13.4 4.2A7.92 7.92 0 0 1 19.8 10.6h-2.05a5.95 5.95 0 0 0-4.35-4.35Z" />
  </>,
  "hd-universe-incarnation-cross": <>
    <g transform="rotate(22 12 12)">
      <circle fill={soft} cx="12" cy="12" r="7.2" />
      <path d="M12 2.45v19.1M2.45 12h19.1" />
      <circle fill={accent} stroke="none" cx="12" cy="2.45" r="2.05" />
      <circle fill={accent} stroke="none" cx="12" cy="21.55" r="2.05" />
      <circle fill={accent} stroke="none" cx="2.45" cy="12" r="2.05" />
      <circle fill={accent} stroke="none" cx="21.55" cy="12" r="2.05" />
    </g>
  </>,
  "hd-universe-planetary-placement": <>
    <g transform="rotate(-23 12 12)">
      <circle fill={soft} cx="12" cy="12" r="7.4" />
      <path d="M4.95 9.35C-1 10.5-.8 15.1 12 15.1s13-4.6 7.05-5.75" />
      <path fill={accent} stroke="none" d="M6.65 12a5.35 5.35 0 1 1 10.7 0q0 .55-.1 1-5 .65-10.5 0Z" />
    </g>
  </>,
  "hd-universe-transit": <>
    <circle fill={soft} cx="11.25" cy="12.65" r="4.65" />
    <path d="M20.5 11.9a9.35 9.35 0 1 1-8.2-8.5" />
    <path strokeWidth="1.25" d="M3.25 17.2q7.5-.35 13-9.4" />
    <path fill={accent} stroke="none" d="M18 1.3c.85 3.35 1.6 4.05 4.9 4.9-3.3.85-4.05 1.55-4.9 4.9-.85-3.35-1.6-4.05-4.9-4.9 3.3-.85 4.05-1.55 4.9-4.9Z" />
  </>,
  "hd-universe-connection-chart": <>
    <path fill={soft} d="M10.3 5.55a7 7 0 1 0 0 12.9M13.7 5.55a7 7 0 1 1 0 12.9" />
    <path fill={accent} stroke="none" d="M12 5.75c-4.7 3-4.7 9.5 0 12.5 4.7-3 4.7-9.5 0-12.5Z" />
  </>,
  "hd-universe-avatar-generator": <>
    {tile}
    <path strokeWidth="1.35" d="M12 5v2M5 12h2m10 0h2m-7 5v2M6.65 6.65l1.4 1.4m7.9 7.9 1.4 1.4m0-10.7-1.4 1.4m-7.9 7.9-1.4 1.4" />
    <rect fill={accent} stroke="none" x="8.65" y="8.65" width="6.7" height="6.7" rx="1.1" />
  </>,
  "hd-universe-avatar-projector": <>
    {tile}
    <path strokeWidth="1.35" d="M4.7 12q7.3-10.3 14.6 0-7.3 10.3-14.6 0Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M8.6 12a3.4 3.4 0 1 0 6.8 0 3.4 3.4 0 1 0-6.8 0Zm2.1 0a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0Z" />
  </>,
  "hd-universe-avatar-reflector": <>
    {tile}
    <path fill={ink} stroke="none" d="M16.05 5.65Q16.4 8.3 19 8.85q-2.6.55-2.95 3.2-.4-2.65-3-3.2 2.6-.55 3-3.2Z" />
    <path fill={accent} stroke="none" d="M12.6 5.2a6.9 6.9 0 1 0 5.95 10.2A6.55 6.55 0 0 1 12.6 5.2Z" />
  </>,

  // Game shelf and scorepad
  "how-you-rank-rank-ladder": <>
    <path fill={soft} d="M2 20.65v-8.8h5.35v8.8Zm14.65 0v-6.3H22v6.3Z" />
    <path fill={ink} stroke="none" d="M12 1.3 13.3 3.8l2.8.45-2.05 2 .4 2.85L12 7.8 9.55 9.1l.4-2.85-2.05-2 2.8-.45Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M9.2 10.45h5.6v10.9H9.2Zm.9 3.55.8 1 .6-.45v4.25H13v-6.25h-1.1Z" />
  </>,
  "how-you-rank-pairwise-choice": <>
    <g transform="rotate(-8 6.7 12)">
      <rect fill={soft} x="2.15" y="5.45" width="7.75" height="13.9" rx="1.65" />
      <path d="M4.5 15.8h3.05" />
    </g>
    <g transform="rotate(8 17 12)">
      <path fill={accent} stroke="none" fillRule="evenodd" d="M13.65 3.8h6.1q2.1 0 2.1 2.1v10.7q0 2.1-2.1 2.1h-6.1q-2.1 0-2.1-2.1V5.9q0-2.1 2.1-2.1Zm-.2 8 2.25 2.05q.65.5 1.3-.15l3-4a.9.9 0 0 0-1.45-1.1l-2.5 3.35-1.4-1.35a.85.85 0 1 0-1.2 1.2Z" />
    </g>
  </>,
  "how-you-rank-catalog-game": <>
    <rect fill={soft} x="2.35" y="3.9" width="19.3" height="16.35" rx="2.15" />
    <path d="M2.35 8h19.3" />
    <path fill={accent} stroke="none" d="M10.55 13.05a2 2 0 1 1 2.9 0c4.2.9 4.4 2.9.85 2.8l1.55 2.75h-2.9l-.95-1.45-.95 1.45h-2.9l1.55-2.75c-3.55.1-3.35-1.9.85-2.8Z" />
  </>,
  "how-you-rank-edition": <>
    <path fill={soft} d="M12.45 5.4h-8A2.15 2.15 0 0 0 2.3 7.55v10.7q0 2.05 2.15 2.05h13q2.15 0 2.15-2.05V17" />
    <path d="M5.6 11.5h5.25M5.6 16h3.55" />
    <path fill={ink} stroke="none" d="m14.65 10.65-.85 5.5 3.65-1.8 3.65 1.8-.85-5.5Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12.85 7.15a4.6 4.6 0 1 1 9.2 0 4.6 4.6 0 1 1-9.2 0Zm2.65 0a1.95 1.95 0 1 0 3.9 0 1.95 1.95 0 1 0-3.9 0Z" />
  </>,
  "how-you-rank-game-mechanic": <>
    <path fill={soft} d="M10 2h4l.6 2.35 1.35.55 2.1-1.15 2.2 2.2-1.15 2.1.55 1.35L22 10v4l-2.35.6-.55 1.35 1.15 2.1-2.2 2.2-2.1-1.15-1.35.55L14 22h-4l-.6-2.35-1.35-.55-2.1 1.15-2.2-2.2 1.15-2.1-.55-1.35L2 14v-4l2.35-.6.55-1.35-1.15-2.1 2.2-2.2 2.1 1.15 1.35-.55Z" />
    <g transform="rotate(12 12 12)">
      <path fill={accent} stroke="none" fillRule="evenodd" d="M9.25 7.3h5.5q1.95 0 1.95 1.95v5.5q0 1.95-1.95 1.95h-5.5q-1.95 0-1.95-1.95v-5.5q0-1.95 1.95-1.95Zm-.4 2.6a1.05 1.05 0 1 0 2.1 0 1.05 1.05 0 1 0-2.1 0Zm2.1 2.1a1.05 1.05 0 1 0 2.1 0 1.05 1.05 0 1 0-2.1 0Zm2.1 2.1a1.05 1.05 0 1 0 2.1 0 1.05 1.05 0 1 0-2.1 0Z" />
    </g>
  </>,
  "how-you-rank-player-count": <>
    <path fill={soft} d="M8.95 17.8 7.45 15.35 6.05 18H2.6l2.25-5c-4.7.15-4.25-3.3 1.1-4.4a2.85 2.85 0 1 1 3.7 0q1.25.2 1.75.6" />
    <path fill={accent} stroke="none" d="M13.95 11a3.25 3.25 0 1 1 4.25 0c5.65 1.2 6.3 4.4 1.2 4.5l2.05 4.4q.35.8-.6.8H17.7l-1.65-2.85-1.65 2.85h-3.15q-.95 0-.6-.8l2.05-4.4c-5.1-.1-4.45-3.3 1.25-4.5Z" />
  </>,
  "how-you-rank-play-length": <>
    <path fill={soft} d="M5.85 3.2c0 5.55 2.4 5.8 5.05 8.8-2.65 3-5.05 3.25-5.05 8.8h12.3c0-5.55-2.4-5.8-5.05-8.8 2.65-3 5.05-3.25 5.05-8.8Z" />
    <path strokeWidth="2" d="M4 2.95h16M4 21.05h16" />
    <path fill={accent} stroke="none" d="M8.3 6.35h7.4L12 10.5Zm-.4 12.6q4.1-6.7 8.2 0Z" />
  </>,
  "how-you-rank-scorepad": <>
    <rect fill={soft} x="4" y="4.3" width="16" height="17" rx="2.2" />
    <path d="M8 2.4V6m8-3.6V6M4 8.5h16m-7.75.2v12.5M6.85 12.3h2.7m-2.7 4h2.7m5.4 0h2.35" />
    <path fill={accent} stroke="none" d="m16.1 9.8.85 1.45 1.6.32-1.15 1.2.12 1.6-1.42-.72-1.47.72.19-1.6-1.15-1.2 1.6-.32Z" />
  </>,
  "how-you-rank-rulebook": <>
    <path fill={soft} d="M5.25 17.25h14.1V2.75H5.65a2.7 2.7 0 0 0-2.7 2.7v14.1a2.3 2.3 0 0 1 2.3-2.3Z" />
    <path d="M19.35 21.55H5.25a2.15 2.15 0 1 1 0-4.3M7 3v14" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M10.65 6.5h5.05A1.25 1.25 0 0 1 17 7.8v4.9a1.25 1.25 0 0 1-1.3 1.3h-5.05q-1.3 0-1.3-1.3V7.8q0-1.3 1.3-1.3Zm.65 3.75 1.9 2.45 1.9-2.45-1.9-2.45Z" />
  </>,
  "how-you-rank-player-aid": <>
    <rect fill={soft} x="3.65" y="2.45" width="16.7" height="19.1" rx="2" />
    <path d="M12.45 7h4.25m-4.25 5h4.25m-4.25 5h2.6" />
    <g fill={accent} stroke="none">
      <circle cx="8" cy="7" r="1.75" />
      <path d="M8 9.75 10.25 12 8 14.25 5.75 12Z" />
      <rect x="6.35" y="15.45" width="3.3" height="3.3" rx=".45" />
    </g>
  </>,
  "how-you-rank-session-log": <>
    <rect fill={soft} x="2.45" y="4.4" width="19.1" height="16.7" rx="2.4" />
    <path d="M7 2.1v4.5m10-4.5v4.5M2.5 9.1h19" />
    <g transform="rotate(-11 12 15)">
      <path fill={accent} stroke="none" fillRule="evenodd" d="M9.55 10.75h4.9q1.8 0 1.8 1.8v4.9q0 1.8-1.8 1.8h-4.9q-1.8 0-1.8-1.8v-4.9q0-1.8 1.8-1.8Zm-.25 2.6a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 1 0-2.2 0Zm3.2 3.3a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 1 0-2.2 0Z" />
    </g>
  </>,
  "how-you-rank-expansion": <>
    <path fill={soft} d="M9 17.25H4.4q-2 0-2-2V5.3q0-2 2-2h10.45q2 0 2 2v3.1M2.4 7.7h14.45" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M13 10h6.7q2.35 0 2.35 2.35v6.7q0 2.35-2.35 2.35H13q-2.35 0-2.35-2.35v-6.7Q10.65 10 13 10Zm2.45 2.45v2.35H13.1v1.8h2.35v2.35h1.8V16.6h2.35v-1.8h-2.35v-2.35Z" />
  </>,
  "how-you-rank-collection-shelf": <>
    <path fill={soft} d="M3 18V5.75h4.1V18Zm11.25-1.25 3.55-11 3.7 1.25-3.55 11Z" />
    <path d="M1.85 21v-2.65h20.3V21M3.3 9h3.55" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M9 2.45h3.85V17H9Zm.8 11.7h2.25v-1.6H9.8Z" />
  </>,
  "how-you-rank-avatar-card-game": <>
    {tile}
    <g strokeWidth="1.25" transform="rotate(-18 10 13)">
      <rect x="6" y="6.2" width="7.7" height="10.8" rx="1.2" />
      <path d="M8.15 8.6v1.1" />
    </g>
    <g transform="rotate(14 14 13) translate(-.1 -.1)">
      <rect stroke="none" fill={soft} x="8.7" y="5.9" width="10.4" height="13.2" rx="2.1" />
      <path fill={accent} stroke="none" fillRule="evenodd" d="M11.1 6.9h5.6a1.4 1.4 0 0 1 1.4 1.4v8.4a1.4 1.4 0 0 1-1.4 1.4h-5.6a1.4 1.4 0 0 1-1.4-1.4V8.3a1.4 1.4 0 0 1 1.4-1.4Zm2.8 2.6-2.25 3 2.25 3 2.25-3Z" />
    </g>
  </>,
  "how-you-rank-avatar-board-game": <>
    {tile}
    <path strokeWidth="1.4" d="m5.8 17.65 6.2 1.7 6.2-1.7" />
    <path fill={accent} stroke="none" transform="translate(0 .15) scale(1 .94)" d="M10.1 9a2.65 2.65 0 1 1 3.8 0c3.25.35 5.35 1.85 4.55 3-.45.6-1.55.9-3.3.9l1.9 3.4q.3.65-.45.65h-2.8q-.6 0-.8-.5L12 14.7l-1 1.75q-.2.5-.8.5H7.4q-.75 0-.45-.65l1.9-3.4c-1.75 0-2.85-.3-3.3-.9-.8-1.15 1.3-2.65 4.55-3Z" />
  </>,
  "how-you-rank-avatar-party-game": <>
    {tile}
    <path strokeWidth="1.35" d="M12.65 10.8q3.95.5 5.25-2.85M9.5 9.35q-.5-2.2 1.85-3.85M14.95 14.1l3.45-.8" />
    <circle fill={ink} stroke="none" cx="15" cy="6.5" r="1" />
    <path fill={accent} stroke="none" d="M5.25 17.8 6.35 14.5l3.25 3.25-3.35 1.1q-1.4.45-1-1.05ZM6.8 13.05l1.1-3.15 6.35 6.35-3.15 1.05ZM5.15 8.1l1-1.9 1.4 1.4ZM16 16.4l2.25-.55-.65 2.2Z" />
  </>,

  // Comparison bench and purchase notebook
  "buying-product": <>
    <path fill={soft} d="M2.45 8.45 5.15 3.6h13.7l2.7 4.85v10.1q0 2-2 2H4.45q-2 0-2-2Z" />
    <path d="M2.45 8.45h19.1M5.65 16.8h4" />
    <path fill={accent} stroke="none" d="M10.25 4.9h3.5l.65 3.5v5.4l-2.4-1.25-2.4 1.25V8.4Z" />
  </>,
  "buying-compare": <>
    <rect fill={soft} x="2" y="4.3" width="8.4" height="15.4" rx="1.8" />
    <rect fill={soft} x="13.6" y="4.3" width="8.4" height="15.4" rx="1.8" />
    <path strokeWidth="1.35" d="M4.55 12.8h3.3m-3.3 3.4h1.7m9.9-3.4h3.3m-3.3 3.4h2.4" />
    <path d="M4.65 8.55h3.1" />
    <path stroke={accent} strokeWidth="1.85" d="m15.95 8.5 1.3 1.3 2.5-2.65" />
  </>,
  "buying-price-history": <>
    <path fill={soft} stroke="none" d="m3 15 5.8-5 4.2 3.3 7.3-7.5V20H3Z" />
    <path d="M3 3.6v15.2A1.2 1.2 0 0 0 4.2 20h17" />
    <path d="m3 15 5.8-5 4.2 3.3 5.45-5.6" />
    <circle fill={accent} stroke="none" cx="19.6" cy="6.5" r="2.75" />
  </>,
  "buying-offer": <>
    <path fill={soft} d="M10.2 20.6H5A2.2 2.2 0 0 1 2.8 18.4V5.25A2.2 2.2 0 0 1 5 3.05h11.2q2.2 0 2.2 2.2v5.4" />
    <rect x="6" y="6.2" width="9.2" height="4.3" rx=".7" />
    <path d="M6 14h3.5m-3.5 3.4h2.55" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M13.75 12.6H19l3.8 4.2L19 21h-5.25q-1.55 0-1.55-1.55v-5.3q0-1.55 1.55-1.55Zm.8 4.2a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0Z" />
  </>,
  "buying-seller": <>
    <path fill={soft} d="M4.1 10.6h15.8v10H4.1Z" />
    <path d="M2.2 20.6h19.6M8.9 20.5v-6.1h6.2v6.1" />
    <path fill={accent} stroke="none" d="M4.05 3.35h4.3l-.95 5.9a2.85 2.85 0 0 1-5.65-.6Zm5.7 0h4.5l.65 5.5a2.91 2.91 0 0 1-5.8 0Zm5.9 0h4.3l2.3 5.3a2.85 2.85 0 0 1-5.65.6Z" />
  </>,
  "buying-shortlist": <>
    <path fill={soft} d="M11.4 3.4H5.9a2.2 2.2 0 0 0-2.2 2.2v13.2A2.2 2.2 0 0 0 5.9 21h10.55q2.2 0 2.2-2.2v-5.15" />
    <path d="M7.3 8.35h3.5M7.3 12.5h4.05m-5.3 4.15h7.35" />
    <path fill={accent} stroke="none" d="M13 3.4q0-1.2 1.2-1.2h5.2q1.2 0 1.2 1.2v8.75L16.8 9.6 13 12.15Z" />
  </>,
  "buying-tradeoff": <>
    <path fill={soft} d="M12 13.15 7.6 20h8.8Z" />
    <path d="M5 20h14M2 15.65l20-5.1" />
    <g transform="rotate(-14 12 13.1)">
      <rect fill={soft} x="15.25" y="6.45" width="5.9" height="6.65" rx=".75" />
      <circle fill={accent} stroke="none" cx="5.85" cy="8.6" r="3.45" />
    </g>
  </>,
  "buying-receipt": <>
    <path fill={soft} d="M5 2.8h14v18.5l-3.5-2.2-3.5 2.2-3.5-2.2L5 21.3Z" />
    <path d="M8.2 6.85h7.6m-7.6 3.5h4.3m3.3 0h.05" />
    <rect fill={accent} stroke="none" x="7.7" y="13.25" width="8.6" height="3.1" rx=".9" />
  </>,
  "buying-warranty": <>
    <path fill={soft} d="M12 2.1q4.25 2.55 8.6 3.2v5.4q0 7.15-8.6 11.2-8.6-4.05-8.6-11.2V5.3q4.35-.65 8.6-3.2Z" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M6.5 11.35a5.5 5.5 0 1 0 11 0 5.5 5.5 0 1 0-11 0Zm4.6-3.3v3.3q0 .5.45.8l2.35 1.5a.85.85 0 1 0 .95-1.4l-2-1.35V8.05a.875.875 0 1 0-1.75 0Z" />
  </>,
  "buying-return-window": <>
    <path fill={soft} d="M3.25 8a9.55 9.55 0 1 1-.15 7.3" />
    <path d="M3 3.3v4.9h4.25" />
    <path fill={accent} stroke="none" d="M8.35 10.85h3.35v2.75h2v-2.75h3.35v6.05h-8.7Zm.5-1.35 1.35-2.3h5l1.35 2.3Z" />
  </>,
  "buying-delivery": <>
    <path fill={soft} d="M2 5.35h12.45V17.7H2v-3.1M14.45 8.75h4.15L22 13v4.7h-7.55Z" />
    <path d="M2 8.6h5.4M1.35 11.7h3.9M17.55 9v4.25H22" />
    <g fill={accent} stroke="none">
      <circle cx="6.1" cy="18.05" r="2.95" />
      <circle cx="18" cy="18.05" r="2.95" />
    </g>
  </>,
  "buying-review-evidence": <>
    <path fill={soft} d="M2.1 5.85q0-2.3 2.3-2.3h15.2q2.3 0 2.3 2.3v9.25q0 2.3-2.3 2.3H12l-5.65 4.1v-4.1H4.4q-2.3 0-2.3-2.3Z" />
    <path fill={accent} stroke="none" d="M12 5.35 13.65 8.6l3.65.55-2.65 2.6.6 3.65L12 13.7l-3.25 1.7.6-3.65-2.65-2.6 3.65-.55Z" />
  </>,
  "buying-owned-item": <>
    <path fill={soft} d="M10.9 21.5 2.5 17V7.15L11 2.6l8.55 4.55V10" />
    <path d="M2.5 7.15 11 11.7l8.55-4.55M11 11.7v9.8" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.7 16.85a5.1 5.1 0 1 1-10.2 0 5.1 5.1 0 1 1 10.2 0Zm-8.2.35 1.9 1.9q.6.6 1.25 0l3.05-3.45a.8.8 0 1 0-1.2-1.05l-2.5 2.8-1.35-1.35a.82.82 0 0 0-1.15 1.15Z" />
  </>,
  "buying-avatar-electronics": <>
    {tile}
    <path strokeWidth="1.35" d="M6.3 15.3V7.7q0-1.5 1.5-1.5h8.4q1.5 0 1.5 1.5v7.6M4.95 15.3h14.1l-1.3 1.8q-.5.65-1.5.65h-8.5q-1 0-1.5-.65Z" />
    <path stroke={accent} strokeWidth="1.65" d="M9 8.85l2.1 2-2.1 2m3.9-.1h2.15" />
  </>,
  "buying-avatar-home-goods": <>
    {tile}
    <path strokeWidth="1.4" d="M12 11.1v6.95M9 18.05h6m.4-6.15v2.5" />
    <path fill={accent} stroke="none" d="M8.85 5.65h6.3q.95 0 1.3 1l1.95 5.9H5.6l1.95-5.9q.35-1 1.3-1Z" />
  </>,
  "buying-avatar-outdoor-gear": <>
    {tile}
    <path strokeWidth="1.3" d="M8.65 8.55a3.35 3.5 0 1 1 6.7 0M6.55 8.55h10.9M7.75 8.55l-.7 9.9h9.9l-.7-9.9M6.3 18.45h11.4" />
    <path fill={accent} stroke="none" d="M12 10.3c-.7 1.5-2.2 2.6-2.2 4a2.2 2.2 0 0 0 4.4 0c0-1.4-1.5-2.5-2.2-4Z" />
  </>,
} satisfies Record<string, ReactNode>;

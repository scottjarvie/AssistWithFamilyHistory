import type { ReactNode } from "react";
import { accent, ink, soft } from "./roles";

// All ink and soft layers precede the accents, including inherited strokes.
const tile = <rect fill={soft} x="2.5" y="2.5" width="19" height="19" rx="6" />;

export const siteGlyphsBatch3 = {
  // Languages · phrase slips, spoken exercises and a lesson at sunrise
  "languages-word-card": <>
    <path d="M5.1 5.1 17.6 2.9q2.2-.4 2.6 1.8l1.9 10.8" />
    <rect fill={soft} x="2.2" y="7.8" width="16.7" height="13" rx="2.4" />
    <path strokeWidth="1.45" d="M12.8 12.8H16m-3.2 3.3h2" />
    <path stroke={accent} strokeWidth="1.85" d="M5 17.4 7.5 11l2.55 6.4m-4.2-1.9h3.4" />
  </>,
  "languages-phrase": <>
    <path fill={soft} d="M3 10.8C3 5.5 7 3 12.4 3c5.5 0 9.4 3 9.4 7.8 0 4.6-3.9 7.7-9.4 7.7l-1.8-.15q-2.1 2.1-6.4 2.65 1.5-2.1 1.6-4.5Q3 14.4 3 10.8Z" />
    <path fill={accent} stroke="none" d="M7 10.4q0-2.5 2-2.5a2 2 0 0 1 1.7 3.1L8 14.6H6.6l1.55-3Q7 11.5 7 10.4Zm6.1 0q0-2.5 2-2.5a2 2 0 0 1 1.7 3.1l-2.7 3.6h-1.4l1.55-3q-1.15-.1-1.15-1.2Z" />
  </>,
  "languages-pronunciation": <>
    <path fill={soft} d="M2.2 10q0-1.5 1.5-1.5h2.4l5.2-4.4v15.8l-5.2-4.4H3.7q-1.5 0-1.5-1.5Z" />
    <path stroke={accent} strokeWidth="2.1" d="M15 8.6a5 5 0 0 1 0 6.8M18.4 5.4a9.5 9.5 0 0 1 0 13.2" />
  </>,
  "languages-speaking-practice": <>
    <path fill={soft} d="M5.6 21v-4.4Q2 14.1 2.2 9.7A7.3 7.3 0 0 1 16.7 9l1.5 3.2q.4 1-1 1h-1v2.6q0 2.4-2.4 2.4h-2V21Z" />
    <circle fill={ink} stroke="none" cx="13" cy="9.6" r="1" />
    <path stroke={accent} strokeWidth="1.95" d="M19.5 7.7 21.6 6m-3.9-1.8.8-2m1 13.6 2.1 1.3" />
  </>,
  "languages-listening-practice": <>
    <path fill={soft} stroke="none" d="M2.6 14V12a9.4 9.4 0 0 1 18.8 0v2h-3.6v-2a5.8 5.8 0 0 0-11.6 0v2Z" />
    <path d="M2.6 15v-3a9.4 9.4 0 0 1 18.8 0v3" />
    <path strokeWidth="1.35" d="M7 8.4q5-6.2 10 0" />
    <path fill={accent} stroke="none" d="M7.8 12v7.4q0 2-2 1.7-4.2-.6-4.2-5.2t4.2-5.4q2-.4 2 1.5Zm8.4 0v7.4q0 2 2 1.7 4.2-.6 4.2-5.2t-4.2-5.4q-2-.4-2 1.5Z" />
  </>,
  "languages-grammar": <>
    <rect fill={soft} x="2.3" y="4" width="19.4" height="16" rx="2.5" />
    <path strokeWidth="1.5" d="M5.8 8.4h3m7 0h2.4M7 11.5l1.8 3.8h7.6" />
    <path fill={accent} stroke="none" d="M9.9 10.4 11.5 6h3.9l-1.6 4.4Z" />
  </>,
  "languages-translation": <>
    <path strokeWidth="1.55" d="M13.2 3.5h3.3a3.4 3.4 0 0 1 3.4 3.4v1.8m-2.1-2.1 2.1 2.1 2-2.1M10.7 20.5H7.5a3.4 3.4 0 0 1-3.4-3.4v-1.8m2.1 2.1-2.1-2.1-2 2.1" />
    <rect fill={soft} stroke="none" x="1.7" y="2" width="10.4" height="10.4" rx="2.2" />
    <path strokeWidth="1.85" d="M3.7 11 6.9 3.6l3.2 7.4m-5.25-2.3h4.1" />
    <path stroke={accent} strokeWidth="1.75" d="M11.5 13.5H22M16.7 11.2v2.1m3.1.4q-1.2 5-8 7.6m2-5.5q2.1 3.9 7.8 5.5" />
  </>,
  "languages-review-stack": <>
    <path d="M6 5.7h12M9 2.6h6" />
    <rect fill={soft} x="2.5" y="8.8" width="19" height="12.4" rx="2.5" />
    <path stroke={accent} strokeWidth="2.25" d="m8.1 14.9 2.7 2.6 5-5.1" />
  </>,
  "languages-writing-system": <>
    <rect fill={soft} stroke="none" x="3" y="3" width="18" height="18" rx="3" />
    <path d="M2.6 17v2.2q0 2 2 2H7m10 0h2.4q2 0 2-2V17m0-10V4.8q0-2-2-2H17m-10 0H4.6q-2 0-2 2V7" />
    <path strokeWidth="1.35" d="M6 17.2h2.8m6.4 0H18" />
    <path stroke={accent} strokeWidth="2.05" d="M7.5 17 11.7 6.8q.3-.8.6 0L16.5 17m-7.3-3.5h5.6" />
  </>,
  "languages-verb-forms": <>
    <path d="M6.3 12H10m4.4-7H12a2 2 0 0 0-2 2v10q0 2 2 2h2.4M10 12h6" />
    <rect fill={soft} x="14.2" y="2.9" width="7.2" height="4.2" rx="1.7" />
    <rect fill={soft} x="15.7" y="9.9" width="6" height="4.2" rx="1.7" />
    <rect fill={soft} x="14.2" y="16.9" width="7.2" height="4.2" rx="1.7" />
    <circle fill={accent} stroke="none" cx="4.6" cy="12" r="3.35" />
  </>,
  "languages-quiz": <>
    <path fill={soft} d="M5.2 3.2h13.6q2 0 2 2v11.1l-5 5H5.2q-2 0-2-2V5.2q0-2 2-2Z" />
    <path d="M15.8 21.1v-3.2q0-1.6 1.6-1.6h3.2" />
    <path stroke={accent} strokeWidth="2.2" d="M8.8 9a3.1 2.7 0 1 1 4.7 2.3q-1.9 1-1.9 2.3" />
    <circle fill={accent} stroke="none" cx="11.6" cy="17" r="1.18" />
  </>,
  "languages-avatar-language": <>
    {tile}
    <path strokeWidth="1.35" d="M7.1 15.7Q5 14.3 5 11.3 5 5.6 12 5.6t7 5.7q0 5.8-7.4 5.8l-4.9 2Z" />
    <path stroke={accent} strokeWidth="1.75" d="M9.4 14 12 8.45 14.6 14m-4.4-1.55h3.6" />
  </>,
  "languages-avatar-lesson": <>
    {tile}
    <path strokeWidth="1.35" d="M5.3 10.7q3.6-.6 6.7 1.6 3.1-2.2 6.7-1.6V17q-3.6-.6-6.7 1.6-3.1-2.2-6.7-1.6Zm6.7 1.6v6.3" />
    <path fill={accent} stroke="none" d="M8.9 9.1a3.1 3.1 0 0 1 6.2 0L12 10.2Z" />
    <path stroke={accent} strokeWidth="1.3" d="M6.5 6.6 7 7.2m10.5-.6-.5.6" />
  </>,
  "languages-avatar-speaker": <>
    {tile}
    <path strokeWidth="1.3" d="M6.3 18q.7-2.1 3.1-2.9M7 10.5c0 6.7 8.3 6.7 8.3 0" />
    <circle fill={ink} stroke="none" cx="10.8" cy="10.8" r=".85" />
    <circle fill={ink} stroke="none" cx="14" cy="10.8" r=".85" />
    <path fill={accent} stroke="none" d="M6.2 13.9C3.5 9.3 6.5 5 11 5q3.2 0 4.9 2.5Q13 9.7 9.4 8.3q-.5 3.5-3.2 5.6Z" />
    <path stroke={accent} strokeWidth="1.45" d="M17.5 10.5l1.3-.6m-1.5 3.4 1.4.5m-3.4 1.7 1 1.1" />
  </>,

  // People · a desk Rolodex, keepsakes and portraits
  "people-contact": <>
    <rect fill={soft} x="2.3" y="4.2" width="19.4" height="14.6" rx="2.7" />
    <path d="M7 19v2.5M17 19v2.5m-3.1-12h4.3m-4.3 3.9h2.7" />
    <circle fill={accent} stroke="none" cx="8.2" cy="9.2" r="2.05" />
    <path fill={accent} stroke="none" d="M4.7 15.9a3.5 3.3 0 0 1 7 0Z" />
  </>,
  "people-relationship": <>
    <path fill={soft} stroke="none" d="M3.5 15q8.5 7 17 0v3q-8.5 7-17 0Z" />
    <path d="M3 17.2q9 7 18 0" />
    <circle fill={soft} cx="5.3" cy="7.2" r="2.6" />
    <circle fill={soft} cx="18.7" cy="7.2" r="2.6" />
    <path d="M1.9 13.8q.9-2.6 3.9-2.5m16.3 2.5q-.9-2.6-3.9-2.5" />
    <path fill={accent} stroke="none" d="M12 16.1c-1.8-1.4-4.1-2.8-4.1-4.7 0-2.1 2.5-2.9 4.1-.9 1.6-2 4.1-1.2 4.1.9 0 1.9-2.3 3.3-4.1 4.7Z" />
  </>,
  "people-interaction": <>
    <path fill={soft} d="M9.8 3Q2 3 2 9q0 3.1 3 4.8L4.4 17l4.7-2.1q8.5.3 8.5-5.9 0-6-7.8-6Z" />
    <path strokeWidth="1.5" d="M6.7 9h.1m2.9 0h.1m2.9 0h.1" />
    <path fill={accent} stroke="none" d="M19.4 10.1c3.8 2.3 3.8 6.5.4 8.3l.5 3.1-4.2-2c-3.2 0-5.2-.9-6.2-2.7 5.3 0 8.6-2.4 9.5-6.7Z" />
  </>,
  "people-follow-up": <>
    <path fill={soft} d="M10.5 20H4.7q-2.2 0-2.2-2.2V6.5q0-2.2 2.2-2.2h11.6q2.2 0 2.2 2.2v2.9" />
    <path d="M6.7 2.4v3.7m7.6-3.7v3.7M2.5 9h12M6 12.7h3.5" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M22.4 16.7a5.6 5.6 0 1 1-11.2 0 5.6 5.6 0 1 1 11.2 0Zm-6.4-3v3q0 .5.45.8l2.2 1.4a.8.8 0 0 0 .8-1.4l-1.85-1.2v-2.6a.8.8 0 0 0-1.6 0Z" />
  </>,
  "people-birthday": <>
    <path fill={soft} d="M3.8 20.9V13q0-3 3-3h10.4q3 0 3 3v7.9Z" />
    <path d="M2.2 21h19.6M3.8 14q2.05 3.7 4.1 1.1t4.1 0 4.1 0 4.1-1.1M12 10V7.6" />
    <path fill={accent} stroke="none" d="M12.8 1.2c.1 2.2 2 2.8 1.6 4.7-.6 3-5.2 2.3-4.8-.7.2-1.5 1.6-2.7 3.2-4Z" />
  </>,
  "people-occasion": <>
    <rect fill={soft} x="4.4" y="11.9" width="15.2" height="9.1" rx="1.6" />
    <rect fill={soft} x="2.7" y="7.4" width="18.6" height="4.5" rx="1.45" />
    <path d="M12 7.1C3.2 7.5 5 1 8.1 2.6Q10.3 3.3 12 7.1c8.8.4 7-6.1 3.9-4.5Q13.7 3.3 12 7.1Z" />
    <path fill={accent} stroke="none" d="M10.35 6.7h3.3v15h-3.3Z" />
  </>,
  "people-contact-group": <>
    <path fill={soft} d="M2 7q0-2.3 2.3-2.3H9l2.3 2.4h8.4Q22 7.1 22 9.4V18q0 2.3-2.3 2.3H4.3Q2 20.3 2 18Z" />
    <circle fill={ink} stroke="none" cx="15.9" cy="11.8" r="1.8" />
    <path strokeWidth="1.5" d="M13.8 15.6q3.6-1.9 5 1.4" />
    <circle fill={accent} stroke="none" cx="9.1" cy="12" r="2.1" />
    <path fill={accent} stroke="none" d="M5 17.9q.35-3 4.1-3t4.1 3Z" />
  </>,
  "people-shared-place": <>
    <path fill={soft} d="M20.1 10.1c0 5.2-5.7 10.1-8.1 11.9-2.4-1.8-8.1-6.7-8.1-11.9a8.1 8.1 0 0 1 16.2 0Z" />
    <path fill={accent} stroke="none" d="M12 14.8c-1.8-1.55-4.8-3.3-4.8-5.5 0-2.7 3.1-3.5 4.8-1.3 1.7-2.2 4.8-1.4 4.8 1.3 0 2.2-3 3.95-4.8 5.5Z" />
  </>,
  "people-introduction": <>
    <circle fill={soft} cx="5.4" cy="12.8" r="2.75" />
    <circle fill={soft} cx="18.6" cy="12.8" r="2.75" />
    <path d="M1.9 20.4q.4-2.9 3.5-2.9t3.5 2.9m6.2 0q.4-2.9 3.5-2.9t3.5 2.9" />
    <path fill={accent} stroke="none" d="M12 1.5q.85 4.6 5.3 5.5-4.45.9-5.3 5.5Q11.15 7.9 6.7 7q4.45-.9 5.3-5.5Z" />
    <path stroke={accent} strokeWidth="1.55" d="M4.3 4.6l1 1m14.4-1-1 1" />
  </>,
  "people-preference": <>
    <path fill={soft} d="M3 4.9Q3 3 4.9 3h14.2Q21 3 21 4.9v11.2q0 1.9-1.9 1.9h-6.6l-4.7 3.4V18H4.9Q3 18 3 16.1Z" />
    <path d="M14.4 9h3.3m-3.3 3.5h2.1" />
    <path fill={accent} stroke="none" d="M8.8 14c-1.4-1.2-3.7-2.8-3.7-4.5 0-2.1 2.5-2.6 3.7-.8 1.2-1.8 3.7-1.3 3.7.8 0 1.7-2.3 3.3-3.7 4.5Z" />
  </>,
  "people-private-note": <>
    <path fill={soft} d="M9.2 21H5q-2 0-2-2V5q0-2 2-2h9.8q2 0 2 2v2.2" />
    <path d="M6.6 7.5h5.8m-5.8 3.6h4m-4 3.6h2M13.6 14v-1.7a3 3 0 0 1 6 0V14" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M13.2 13h6.8q1.8 0 1.8 1.8v5.1q0 1.8-1.8 1.8h-6.8q-1.8 0-1.8-1.8v-5.1q0-1.8 1.8-1.8Zm2.55 3.5v1.9a.85.85 0 0 0 1.7 0v-1.9a.85.85 0 0 0-1.7 0Z" />
  </>,
  "people-avatar-contact": <>
    {tile}
    <path strokeWidth="1.35" d="M6.9 18.3q.9-2.1 3.3-3.1m3.6 0q2.4 1 3.3 3.1M7 10q0 5.4 5 5.4t5-5.4" />
    <circle fill={ink} stroke="none" cx="10" cy="11.3" r=".85" />
    <circle fill={ink} stroke="none" cx="14" cy="11.3" r=".85" />
    <path fill={accent} stroke="none" d="M5.9 11.6Q4 8 7.5 7q.7-2.9 4.5-1.6Q15.3 4 16.2 7q3.7.5 1.9 4.6-2.6-1.6-3.3-3.7-2.4 2-6.6 1Z" />
  </>,
  "people-avatar-couple": <>
    {tile}
    <circle strokeWidth="1.4" cx="8.15" cy="11.5" r="2.6" />
    <path strokeWidth="1.4" d="M5.7 17.5q1.4-3.5 5.1-1.4" />
    <circle fill={accent} stroke="none" cx="15.3" cy="11.5" r="2.65" />
    <path fill={accent} stroke="none" d="M11.6 18.1q.35-2.9 3.5-2.9t3.5 2.9ZM12 9q-3.7-2.4-2.2-3.7 1-.7 2.2.5 1.2-1.2 2.2-.5Q15.7 6.6 12 9Z" />
  </>,
  "people-avatar-group": <>
    {tile}
    <circle fill={ink} stroke="none" cx="7" cy="9.2" r="1.8" />
    <circle fill={ink} stroke="none" cx="17" cy="9.2" r="1.8" />
    <path strokeWidth="1.35" d="M5.1 14.1q.6-2.2 2.9-1.7m10.9 1.7q-.6-2.2-2.9-1.7" />
    <circle fill={accent} stroke="none" cx="12" cy="11.8" r="2.3" />
    <path fill={accent} stroke="none" d="M7.6 18.4q.45-3.3 4.4-3.3t4.4 3.3Z" />
  </>,

  // Research · the reference desk, source material and evidence
  "research-question": <>
    <circle fill={soft} cx="10.3" cy="10.3" r="8.05" />
    <path strokeWidth="2.45" d="M16.3 16.3 21.4 21.4" />
    <path stroke={accent} strokeWidth="2" d="M7.7 8.1c.7-3.1 5.6-2.6 5.3.4-.15 1.7-2.7 1.8-2.7 3.5" />
    <circle fill={accent} stroke="none" cx="10.3" cy="14.8" r="1.1" />
  </>,
  "research-hypothesis": <>
    <path fill={soft} d="M9 17c0-3.25-3.6-3.7-3.6-8.1a6.6 6.6 0 1 1 13.2 0c0 4.4-3.6 4.85-3.6 8.1Z" />
    <path d="M9.3 19.5h5.4m-3.9 2.4h2.4M2 6.5l.9.4m18.2 0 .9-.4" />
    <path fill={accent} stroke="none" d="M12 5.1q.6 3.6 4 4.3-3.4.7-4 4.3-.6-3.6-4-4.3 3.4-.7 4-4.3Z" />
  </>,
  "research-bibliography": <>
    <rect fill={soft} x="2.6" y="5.3" width="4.9" height="14.3" rx=".9" />
    <path fill={soft} d="M13.8 6.5 18 5.2l4 13-4.3 1.3Z" />
    <path d="M2 20h20M3 9h4" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M9 3h4.4v16.2H9Zm1.5 3v4.6h1.4V6Z" />
  </>,
  "research-paper": <>
    <path fill={soft} d="M4 4.6q0-2 2-2h8l6 6v10.8q0 2-2 2H6q-2 0-2-2Z" />
    <path d="M14 2.8v4.5q0 1.3 1.3 1.3h4.4M7.4 13.4h9.2m-9.2 3.8h5.9" />
    <rect fill={accent} stroke="none" x="7.2" y="6.4" width="4.45" height="3.6" rx=".8" />
  </>,
  "research-excerpt": <>
    <path fill={soft} d="M5.8 4.8H5q-1.7 0-1.7 1.7v13q0 1.7 1.7 1.7h14q1.7 0 1.7-1.7v-13q0-1.7-1.7-1.7" />
    <path d="M7 14h10m-10 3.7h6.6" />
    <path fill={accent} stroke="none" d="M6.7 9q0-4.6 4.5-6.8l.7 1.5q-2.5 1.6-2.6 3.2A2.15 2.15 0 1 1 6.7 9Zm6 0q0-4.6 4.5-6.8l.7 1.5q-2.5 1.6-2.6 3.2A2.15 2.15 0 1 1 12.7 9Z" />
  </>,
  "research-claim": <>
    <path fill={soft} d="M2.3 21q4.2-7.5 11.4-4 3.7-1 8 4Z" />
    <path d="M6.6 17V2.7" />
    <path fill={accent} stroke="none" d="M8.5 3.2C12.3 1.1 16 6.1 21.7 3l-2.5 4.7 2.3 3.9c-5.5 3-9.3-1.8-13 .2Z" />
  </>,
  "research-evidence": <>
    <path fill={soft} d="M10 21H4.5q-2 0-2-2V5q0-2 2-2h11q2 0 2 2v2" />
    <path d="M6.1 7.4h6.3m-6.3 3.7h2.8m-2.8 3.7h1.2m11.6 3.6 3.1 3.1" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M21 14.5a5.7 5.7 0 1 1-11.4 0 5.7 5.7 0 1 1 11.4 0Zm-8.85.6 2 2q.65.65 1.3 0l3.35-3.8a.85.85 0 0 0-1.3-1.1l-2.8 3.1-1.4-1.4a.83.83 0 0 0-1.15 1.2Z" />
  </>,
  "research-contradiction": <>
    <path fill={soft} d="M9.8 4H4q-2 0-2 2v12q0 2 2 2h3.3M16.7 4H20q2 0 2 2v12q0 2-2 2h-5.8" />
    <path d="M5.1 8.5h2.7m9 7h2.3" />
    <path fill={accent} stroke="none" d="M15.3 1.4 8.2 12.9h4L9.1 22.6l7-12.1h-4Z" />
  </>,
  "research-method": <>
    <path fill={soft} d="M8.1 3h7.8m-6.5 0v6.6l-6 8.8q-1.6 2.7 1.7 2.7h13.8q3.3 0 1.7-2.7l-6-8.8V3" />
    <circle fill={ink} stroke="none" cx="12.5" cy="10.8" r=".95" />
    <path fill={accent} stroke="none" d="M6 19.1l2.3-3.5q1.2-.7 3.6.2t4.1.3l2 3Z" />
    <circle fill={accent} stroke="none" cx="10.6" cy="13" r=".88" />
  </>,
  "research-reading-queue": <>
    <path d="M7 3h10M4.8 6H19" />
    <rect fill={soft} x="2.4" y="9" width="19.2" height="12.4" rx="2.3" />
    <path d="M5.7 13.5h5.1m-5.1 3.7h3.1" />
    <path fill={accent} stroke="none" d="M13.5 8.3h5.5v9.9l-2.75-2.1-2.75 2.1Z" />
  </>,
  "research-synthesis": <>
    <path d="M6 4.6c5.5 0 4.2 7.4 9.2 7.4H6m0 7.4c5.5 0 4.2-7.4 9.2-7.4" />
    <circle fill={soft} cx="4.5" cy="4.6" r="2.25" />
    <circle fill={soft} cx="4.5" cy="12" r="2.25" />
    <circle fill={soft} cx="4.5" cy="19.4" r="2.25" />
    <path fill={accent} stroke="none" d="M18 6.1q.85 4.9 5 5.9-4.15 1-5 5.9-.85-4.9-5-5.9 4.15-1 5-5.9Z" />
  </>,
  "research-avatar-paper": <>
    {tile}
    <path strokeWidth="1.35" d="M7 6h6.7l3.7 3.7V18H7Zm6.5.1V10h3.7" />
    <path stroke={accent} strokeWidth="1.7" d="M9.6 12.6h5.2m-5.2 2.7H13.4" />
  </>,
  "research-avatar-archive": <>
    {tile}
    <path strokeWidth="1.4" d="M6.6 18h10.8M7.6 11.7v3.7m4.4-3.7v3.7m4.4-3.7v3.7" />
    <path fill={accent} stroke="none" d="M5 9.6 12 4.85l7 4.75Z" />
  </>,
  "research-avatar-dataset": <>
    {tile}
    <path strokeWidth="1.4" d="M6.1 8.1v7.7c0 3.9 11.8 3.9 11.8 0V8.1M6.1 12c0 3.9 11.8 3.9 11.8 0" />
    <ellipse fill={accent} stroke="none" cx="12" cy="8.1" rx="6.6" ry="2.9" />
  </>,

  // Scriptures · bound volumes, reading ribbons and notes in the margin
  "scriptures-volume": <>
    <path fill={soft} d="M4 18.4V5.6q0-3 3-3h13v18.6H6.8a2.8 2.8 0 0 1 0-5.6H20" />
    <path d="M7.8 2.7v12.8M8 18.4h6.6" />
    <path fill={accent} stroke="none" d="M11 2h5.9v10.7l-3-2.3-2.9 2.3Z" />
  </>,
  "scriptures-book": <>
    <path fill={soft} d="M2 5q5.8-2.15 10 1.1Q16.2 2.85 22 5v14.2q-5.8-2.15-10 1.1-4.2-3.25-10-1.1ZM12 6.1v14.2" />
    <path strokeWidth="1.35" d="M5 8.8q2.1-.2 4 .8M5 12.4q1.5-.1 3 .5" />
    <path fill={accent} stroke="none" d="M14.7 4.1q2.2-.9 4.7-.5v10.1L17 12l-2.3 2.5Z" />
  </>,
  "scriptures-chapter": <>
    <rect fill={soft} x="3.3" y="2.7" width="17.4" height="18.6" rx="2.1" />
    <path d="M14.8 7H17m-2.2 3.6H17M7 14.2h10m-10 3.6h6.1" />
    <path stroke={accent} strokeWidth="1.9" d="M7.1 7.8 9.4 6v5.1M7.5 11h3.8" />
  </>,
  "scriptures-verse": <>
    <path fill={soft} d="M5.2 3.4H3.8q-1.4 0-1.4 1.4v14.4q0 1.4 1.4 1.4h1.4" />
    <path d="M7.5 5h12m-12 14h8.9" />
    <rect fill={accent} stroke="none" x="5.6" y="9.5" width="16.5" height="5" rx="1.7" />
  </>,
  "scriptures-cross-reference": <>
    <path fill={soft} d="M8.1 14.9H4.3q-2 0-2-2v-8q0-2 2-2h7.2q2 0 2 2v1.9M15.9 9.1h3.8q2 0 2 2v8q0 2-2 2h-7.2q-2 0-2-2v-1.9" />
    <path d="M5.6 6.6h4.5" />
    <path stroke={accent} strokeWidth="1.95" d="M6.2 10.9h2.3c4.1 0 2.2 5.1 6.4 5.1h2.8m-2.3-2.5 2.5 2.5-2.5 2.5" />
  </>,
  "scriptures-study-note": <>
    <path fill={soft} d="M20 13.8v5.1q0 2-2 2H5.9q-2 0-2-2V5.1q0-2 2-2h7.6" />
    <path d="M2.4 7.5h3.1m-3.1 4.5h3.1m-3.1 4.5h3.1M9 17h6.3" />
    <path fill={accent} stroke="none" d="M9.1 14.2l.65-4.1 6-6 3.45 3.45-6 6Zm7.75-11.25.85-.85q1.3-1.3 3 .4t.45 3.05l-.85.85Z" />
  </>,
  "scriptures-highlight": <>
    <path fill={soft} stroke="none" d="M2.5 17.3h11v4.6h-11Z" />
    <path d="M2.7 4h11M2.7 8.3h6.1M2.7 12.6h3.2" />
    <path fill={soft} d="M10.7 12.2 17.9 3q.9-1.2 2.1-.3l1.5 1.2q1.1.9.2 2l-7.2 9.2Z" />
    <path fill={accent} stroke="none" d="M10.2 13.5 13.4 16l-2.1 1.9H7.6Z" />
    <rect fill={accent} stroke="none" x="2" y="18.9" width="13.5" height="2.5" rx="1.25" />
  </>,
  "scriptures-reading-plan": <>
    <rect fill={soft} x="2.7" y="4.2" width="18.6" height="16.7" rx="2.6" />
    <path d="M7.2 2.4v3.7m9.6-3.7v3.7M2.8 9h18.4" />
    <path fill={accent} stroke="none" d="M5.9 11.7q3.5-.8 5.4.9v6q-2.1-1.6-5.4-1Zm12.2 0q-3.5-.8-5.4.9v6q2.1-1.6 5.4-1Z" />
  </>,
  "scriptures-topic": <>
    <path fill={soft} d="M3.5 5.3q0-2.4 2.4-2.4H17v18.2H5.9q-2.4 0-2.4-2.4Z" />
    <path d="M7.1 3v18m3.2-13.2h3.5m-3.5 3.8h2.1M17 13h2.7q1.3 0 1.3 1.3v3q0 1.3-1.3 1.3H17" />
    <path fill={accent} stroke="none" d="M16.3 5.1h4.3q1.4 0 1.4 1.4v3.1q0 1.4-1.4 1.4h-4.3Z" />
  </>,
  "scriptures-translation": <>
    <path fill={soft} d="M2 4.4h6.2q2.3 0 2.3 2.3v13.5q-.6-1.7-3.1-1.7H2ZM22 4.4h-6.2q-2.3 0-2.3 2.3v13.5q.6-1.7 3.1-1.7H22Z" />
    <path strokeWidth="1.35" d="M4.7 8h3.2m8.2 7H19" />
    <path stroke={accent} strokeWidth="1.8" d="M4.7 12H8m-3.3 3H7m9.2-7h3.1m-3.1 3H18" />
  </>,
  "scriptures-memorize": <>
    <path fill={soft} d="M12 21.3C9.9 19.4 2.1 14.5 2.1 8.6c0-5.8 6.9-7.9 9.9-2.9 3-5 9.9-2.9 9.9 2.9 0 5.9-7.8 10.8-9.9 12.7Z" />
    <path fill={accent} stroke="none" d="M6.1 8.8q3.2-.8 5.2.9v6q-2-1.6-5.2-1Zm11.8 0q-3.2-.8-5.2.9v6q2-1.6 5.2-1Z" />
  </>,
  "scriptures-avatar-volume": <>
    {tile}
    <path strokeWidth="1.35" d="M6.7 16.5V7.4q0-1.7 1.7-1.7h9v12.6H8.5a1.8 1.8 0 1 1 0-3.6h8.9" />
    <path fill={accent} stroke="none" d="M10.1 5.2h4.5v7.2l-2.25-1.6-2.25 1.6Z" />
  </>,
  "scriptures-avatar-reading": <>
    {tile}
    <path strokeWidth="1.35" d="M5.4 9.4q3.4-1 6.6 1.1 3.2-2.1 6.6-1.1V17q-3.4-1-6.6 1.1Q8.8 16 5.4 17Zm6.6 1.1v7.6" />
    <path stroke={accent} strokeWidth="1.7" d="m9.3 6.4 1.8 1.4 3.3-3.1" />
  </>,
  "scriptures-avatar-study": <>
    {tile}
    <path strokeWidth="1.35" d="M6.5 17.6q4.6-5 8.4-8.6" />
    <path fill={accent} stroke="none" d="M8 12.8q1.1-7 10.4-7.1-.2 3.2-1.1 5.2l-3.4 1.2 2.4.4q-1.9 2.2-6.1 2.3l5.4-6.9Z" />
    <path stroke={accent} strokeWidth="1.65" d="M10.6 18.1h7.3" />
  </>,

  // Moving · parcel seams, room plans and delivery day
  "moving-box": <>
    <path fill={soft} d="M2.5 6.8 12 2.3l9.5 4.5v10.4L12 21.7l-9.5-4.5Z" />
    <path d="M2.6 6.8 12 11.3l9.4-4.5M12 11.3v10.4" />
    <path fill={accent} stroke="none" d="M6 8.4 15.8 4l3 1.4-9.7 4.8v4.7l-1.6-1.8-1.5.4Z" />
  </>,
  "moving-room": <>
    <path fill={soft} stroke="none" d="M3 3h18v18H3Z" />
    <path d="M11.5 21H3V3h18v18M3 12h6m3-9v5" />
    <path fill={soft} d="M11.5 21v-9.5A9.5 9.5 0 0 1 21 21" />
    <path fill={accent} stroke="none" d="M13.25 13.6a7.35 7.35 0 0 1 5.7 5.7h-5.7Z" />
  </>,
  "moving-inventory": <>
    <rect fill={soft} x="2" y="12.6" width="10" height="8.2" rx="1.3" />
    <rect fill={soft} x="12" y="12.6" width="10" height="8.2" rx="1.3" />
    <path d="M7 12.8v2.5m10-2.5v2.5" />
    <path fill={accent} stroke="none" d="M6.7 4.5Q6.7 3 8.2 3H11v3.1h2V3h2.8q1.5 0 1.5 1.5v6.3H6.7Z" />
  </>,
  "moving-label": <>
    <g transform="translate(1.6 1.55) scale(.87) rotate(-34 12 12)">
      <path fill={soft} d="M2.3 11.1 7.4 5.7h12.9q2 0 2 2v8.6q0 2-2 2H7.4l-5.1-5.4q-.8-.9 0-1.8Z" />
      <circle cx="7.2" cy="12" r="1.45" />
      <path fill={accent} stroke="none" d="M11 8.4h2.3v7.2H11Zm3.7 0h1.2v7.2h-1.2Zm2.5 0h2.3v7.2h-2.3Z" />
    </g>
  </>,
  "moving-fragile": <>
    <path fill={soft} d="M5.9 2.7h12.2L17.4 9a5.45 5.45 0 0 1-10.8 0Z" />
    <path d="M12 14v7m-4.6.2h9.2" />
    <path fill={accent} stroke="none" d="M8.1 7q2.3.7 4.4-.1t3.5-.5l-.5 2.4a3.54 3.54 0 0 1-7-.1Z" />
  </>,
  "moving-truck": <>
    <path fill={soft} d="M4 17.5H2V6q0-1.8 1.8-1.8H14v13.3H8m6-9.7h4.1q1.1 0 1.6 1l2.3 4.1v4.6h-1.6m-4.4 0h-2" />
    <path d="M14 12.9h7.9" />
    <path fill={ink} stroke="none" fillRule="evenodd" d="M9 18.3a2.9 2.9 0 1 1-5.8 0 2.9 2.9 0 1 1 5.8 0Zm-1.9 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
    <path fill={ink} stroke="none" fillRule="evenodd" d="M21.1 18.3a2.9 2.9 0 1 1-5.8 0 2.9 2.9 0 1 1 5.8 0Zm-1.9 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
    <path fill={accent} stroke="none" d="M4.3 8.1h2.9v2h1.5v-2h3v6.8H4.3Z" />
  </>,
  "moving-storage-unit": <>
    <path fill={soft} d="M2.4 21V8.1L12 2.6l9.6 5.5V21Z" />
    <path d="M6 21V9.5h12V21M6.1 13h11.8" />
    <path fill={accent} stroke="none" d="M7.8 15h3.4v1.6h1.6V15h3.4v4H7.8Z" />
  </>,
  "moving-checklist": <>
    <path fill={soft} d="M10.2 21H5q-2 0-2-2V5.5q0-2 2-2h11.6q2 0 2 2v5.8" />
    <path d="m6.1 8.4 1.2 1.2 2.3-2.7m2.4 1.5h3.4m-9.3 5.8 1.2 1.2 2.3-2.7" />
    <path fill={accent} stroke="none" d="M11.1 16.4 17 11.5l5.8 4.9-1.2 1V22H18v-3.6h-2V22h-3.7v-4.6Z" />
  </>,
  "moving-quote": <>
    <path fill={soft} d="M4.3 2.6h15.4v18.8l-3.85-2.3L12 21.4l-3.85-2.3-3.85 2.3Z" />
    <path d="M7.6 6.7h8.8m-8.8 3.6h4.7m2.9 0h1.2" />
    <rect fill={accent} stroke="none" x="7.2" y="13.3" width="9.6" height="3.1" rx="1.3" />
  </>,
  "moving-handoff": <>
    <path fill={soft} stroke="none" d="M4 9.4a8.8 8.8 0 0 1 15.8-1L15.9 10q-5.8-4-11.9-.6Z" />
    <path d="M4 9.4a8.8 8.8 0 0 1 15.8-1m.6-4.2-.2 4.7-4.4-.7M10 16h11.7m-2.2.2v4.2m-3.8-4.2v2.5" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M12.3 16.2a5.35 5.35 0 1 1-10.7 0 5.35 5.35 0 1 1 10.7 0Zm-6 0a1.35 1.35 0 1 1-2.7 0 1.35 1.35 0 1 1 2.7 0Z" />
  </>,
  "moving-donation": <>
    <path fill={soft} d="M4.3 12H19.7v7q0 2-2 2H6.3q-2 0-2-2Z" />
    <path d="M4.3 12 1.9 7.9M19.7 12l2.4-4.1M10 15.4h4" />
    <path fill={accent} stroke="none" d="M12 10.7C9.9 9.2 6.6 7 6.6 4.9c0-2.8 3.7-3.7 5.4-1.1 1.7-2.6 5.4-1.7 5.4 1.1 0 2.1-3.3 4.3-5.4 5.8Z" />
  </>,
  "moving-avatar-room": <>
    {tile}
    <path strokeWidth="1.35" d="M7 16.7V18m10-1.3V18M5.6 12q0-1.7 1.55-1.7T8.7 12v1.2h6.6V12q0-1.7 1.55-1.7T18.4 12v4.7H5.6Z" />
    <path fill={accent} stroke="none" d="M6.9 8.5q.1-2.7 2.7-2.7h4.8q2.6 0 2.7 2.7-2.9 0-3.2 3.1h-3.8q-.3-3.1-3.2-3.1Z" />
  </>,
  "moving-avatar-box": <>
    {tile}
    <path strokeWidth="1.4" d="M5.8 9.3 8 6.4h8l2.2 2.9V18H5.8ZM6 9.5h12" />
    <path fill={accent} stroke="none" d="M10.2 5.9h3.6v6.3L12 11l-1.8 1.2Z" />
    <rect fill={accent} stroke="none" x="8.6" y="13.7" width="6.8" height="2.5" rx=".6" />
  </>,
  "moving-avatar-mover": <>
    {tile}
    <path strokeWidth="1.35" d="M5.1 14.1h13.8v-2.5l-2.1-3h-3.4v5.3" />
    <circle fill={ink} stroke="none" cx="7.9" cy="17" r="1.65" />
    <circle fill={ink} stroke="none" cx="16.6" cy="17" r="1.65" />
    <rect fill={accent} stroke="none" x="4.9" y="6" width="7" height="6.5" rx="1.3" />
  </>,

  // Music · vinyl, tape and a studio session
  "music-track": <>
    <path fill={soft} stroke="none" d="M10.5 3.1q1.8 3 5.2 3.8 4 1.1 4.6 6.6-3.3-3.7-9.8-3.7Z" />
    <path strokeWidth="1.85" d="M10.5 17.3V2.6c1.7 5 10 3.2 9.8 11.1q-3.2-4.1-9.8-4.1" />
    <ellipse fill={accent} stroke="none" cx="7.1" cy="17.7" rx="4.9" ry="3.5" transform="rotate(-23 7.1 17.7)" />
  </>,
  "music-album": <>
    <rect fill={soft} x="2" y="3.5" width="12" height="17" rx="1.6" />
    <path d="M5.1 17.2h5.8M5.1 7h3" />
    <path fill={accent} stroke="none" d="M15.9 4.6a7.5 7.5 0 0 1 0 14.8v-4.1a3.45 3.45 0 0 0 0-6.6Z" />
    <circle fill={accent} stroke="none" cx="16.5" cy="12" r="1.4" />
  </>,
  "music-artist": <>
    <path fill={soft} d="M10.7 8.8 2.6 18.9l2.7 2.6 10-8.9Z" />
    <path d="M7.9 12.5 11.6 16" />
    <path fill={accent} stroke="none" d="M10.2 7.5a5.6 5.6 0 0 0 5.6 5.6q2.1 0 3.35-1.15L11.35 4.2Q10.2 5.4 10.2 7.5Zm2.45-4.55 7.8 7.75a5.6 5.6 0 0 0-7.8-7.75Z" />
  </>,
  "music-playlist": <>
    <path d="M2.6 5.3h15.7m-15.7 5h8.7m-8.7 5h5.3" />
    <path fill={soft} stroke="none" d="M2.6 6.45h9.7v2.7H2.6Z" />
    <path stroke={accent} strokeWidth="2.1" d="M16.9 17.3V9.2l4.5 1.3" />
    <ellipse fill={accent} stroke="none" cx="14.15" cy="17.65" rx="3.95" ry="3" transform="rotate(-20 14.15 17.65)" />
  </>,
  "music-lyrics": <>
    <path fill={soft} d="M20 14.8v3.9q0 2.2-2.2 2.2H5.6q-2.2 0-2.2-2.2V5.5q0-2.2 2.2-2.2h7" />
    <path d="M6.9 7.8h5.2m-5.2 4.4h3m-3 4.4h8.3" />
    <path stroke={accent} strokeWidth="1.8" d="M18.3 10.4V2.6L22 4.1" />
    <ellipse fill={accent} stroke="none" cx="15.95" cy="10.9" rx="3.4" ry="2.6" transform="rotate(-20 15.95 10.9)" />
  </>,
  "music-demo": <>
    <rect fill={soft} x="2" y="4.4" width="20" height="15.4" rx="2.2" />
    <path d="M6 19.7 7.8 16h8.4l1.8 3.7" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M7.6 7.3h8.8a3.25 3.25 0 0 1 0 6.5H7.6a3.25 3.25 0 0 1 0-6.5Zm1.5 3.25a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Zm8.8 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z" />
  </>,
  "music-take": <>
    <path fill={soft} d="M3.1 10.5h17.8V19q0 2-2 2H5.1q-2 0-2-2Z" />
    <path fill={soft} d="M3.1 10.5 2.2 6l17.4-3.6.9 4.5Z" />
    <path d="M9.3 4.7 7.7 9.5m7.6-6.2-1.6 4.9M6.4 14.2h4.3m-4.3 3.4h2.4" />
    <path fill={accent} stroke="none" d="M13.3 12.7q0-.6.6-.25l4.6 2.85q.6.4 0 .8l-4.6 2.85q-.6.35-.6-.25Z" />
  </>,
  "music-waveform": <>
    <rect fill={soft} stroke="none" x="2" y="6.2" width="20" height="11.6" rx="5.8" />
    <path strokeWidth="1.85" d="M2.4 10.6v2.8m3.2-6v9.2M8.8 5v14m6.4-11v8m3.2-10v12m3.2-8v4" />
    <path stroke={accent} strokeWidth="2.1" d="M12 5v16.8" />
    <circle fill={accent} stroke="none" cx="12" cy="4.1" r="2.45" />
  </>,
  "music-tempo": <>
    <path fill={soft} stroke="none" d="M3.7 21 8.6 3h5.6l5 18Z" />
    <path d="M3.7 21 8.6 3h5.6l1.2 4.6M17.6 14.7l1.6 6.3H3.7M5 16.5h12.9" />
    <path stroke={accent} strokeWidth="1.95" d="M11.3 16.4l9-12.7" />
    <rect fill={accent} stroke="none" x="13.65" y="7.65" width="5.3" height="3.85" rx=".8" transform="rotate(35 16.3 9.575)" />
  </>,
  "music-musical-key": <>
    <rect fill={soft} x="2.1" y="4" width="19.8" height="16" rx="2.2" />
    <path d="M7.05 12v8M12 12v8m4.95-8v8" />
    <path fill={ink} stroke="none" d="M5.5 4h3.1v8.5H5.5Zm9.9 0h3.1v8.5h-3.1Z" />
    <path fill={accent} stroke="none" d="M10.45 3.5h3.1v9h-3.1Z" />
  </>,
  "music-mix": <>
    <rect fill={soft} x="2" y="3.3" width="20" height="17.4" rx="2.2" />
    <path strokeWidth="1.4" d="M6.4 6.4v11.2M12 6.4v11.2m5.6-11.2v11.2" />
    <rect fill={ink} stroke="none" x="4.6" y="12" width="3.6" height="3.6" rx="1" />
    <rect fill={ink} stroke="none" x="15.8" y="9" width="3.6" height="3.6" rx="1" />
    <rect fill={accent} stroke="none" x="9.7" y="7" width="4.6" height="4.2" rx="1.15" />
  </>,
  "music-avatar-artist": <>
    {tile}
    <path strokeWidth="1.4" d="M5.9 13.4V12a6.1 6.1 0 0 1 12.2 0v1.4m-9.5 2.2q3.4 5 6.8 0" />
    <circle fill={ink} stroke="none" cx="10.2" cy="12.6" r=".8" />
    <circle fill={ink} stroke="none" cx="13.8" cy="12.6" r=".8" />
    <rect fill={accent} stroke="none" x="4.7" y="10.9" width="3.25" height="5.4" rx="1.55" />
    <rect fill={accent} stroke="none" x="16.05" y="10.9" width="3.25" height="5.4" rx="1.55" />
    <path fill={accent} stroke="none" d="M8.6 10.3q1.6-3 4-2.5 1.5.25 2.6 2.1-1.4.7-3-.3-1.5 1-3.6.7Z" />
  </>,
  "music-avatar-album": <>
    {tile}
    <circle strokeWidth="1.4" cx="12" cy="12" r="6.7" />
    <path strokeWidth="1.2" d="M7.4 11.9q.3-3.3 3.6-4.4m5.5 4.4q0 3.6-3.8 4.6" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0Zm-2.3 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z" />
  </>,
  "music-avatar-recording": <>
    {tile}
    <path strokeWidth="1.6" d="M12.2 10v4m3-6.8v9.6m3-7.1v4.6" />
    <circle fill={accent} stroke="none" cx="7.9" cy="12" r="2.95" />
  </>,

  // Memory · library tabs, saved prompts and revision marks
  "memory-document": <>
    <path fill={soft} d="M4 4.8q0-2 2-2h12q2 0 2 2v14.4q0 2-2 2H6q-2 0-2-2Z" />
    <path d="M7.3 8.6h4.1m-4.1 4.3h9.4m-9.4 4.2h6.4" />
    <path fill={accent} stroke="none" d="M13.6 2.1h4.6v8.4L15.9 9l-2.3 1.5Z" />
  </>,
  "memory-prompt": <>
    <path fill={soft} d="M21.6 11.4v5.4q0 2.6-2.6 2.6H5q-2.6 0-2.6-2.6V7.3q0-2.6 2.6-2.6h7.4" />
    <path strokeWidth="1.9" d="m6.3 9 3.4 3.3-3.4 3.3m6.1-.2h4.5" />
    <path fill={accent} stroke="none" d="M18.2 1.25q.65 4.1 4.65 4.95-4 .85-4.65 4.95-.65-4.1-4.65-4.95 4-.85 4.65-4.95Z" />
  </>,
  "memory-folder": <>
    <path fill={soft} d="M2.5 18V6.2q0-2.1 2.1-2.1h4.6l2.9 2.7h6.8q2 0 2 2v1.5" />
    <path fill={soft} d="M2.5 18.6 4 11.9q.35-1.5 1.9-1.5h15q1.4 0 1.1 1.4l-1.5 6.8q-.35 1.5-1.9 1.5H4q-1.8 0-1.5-1.5Z" />
    <path fill={accent} stroke="none" d="M6.6 13.1h7.2l-.6 2.7H6Z" />
  </>,
  "memory-version-stack": <>
    <path d="M8.5 2.6h11q2 0 2 2v11" />
    <path d="M5.5 5.9h10.6q2 0 2 2v10.3" />
    <rect fill={soft} x="2.4" y="9.2" width="12.4" height="12" rx="2.1" />
    <path stroke={accent} strokeWidth="1.9" d="M8.5 12.1v3.3l2.5 1.5" />
  </>,
  "memory-difference": <>
    <path fill={soft} d="M3 4.9q0-2 2-2h14q2 0 2 2v14.2q0 2-2 2H5q-2 0-2-2Z" />
    <path d="M3 12h18M6.6 7.5h3.3m3.1 0h4.4" />
    <path stroke={accent} strokeWidth="1.95" d="M6.5 16.5H10m-1.75-1.8v3.6m4.8-1.8h4.55" />
  </>,
  "memory-related": <>
    <path fill={soft} d="M2.5 5h8.2q1.9 0 1.9 1.9v10.2q0 1.9-1.9 1.9H2.5Z" />
    <path d="M5.6 9.9h3.9m-3.9 3.8h2.3m4.8-1.7 5.1-5m-5.1 5 5.1 5" />
    <circle fill={accent} stroke="none" cx="19.1" cy="5.8" r="3.1" />
    <circle fill={accent} stroke="none" cx="19.1" cy="18.2" r="3.1" />
  </>,
  "memory-classification": <>
    <path d="M5.7 5.3 15 2.9q1.8-.45 2.3 1.3l.6 1.9" />
    <path fill={soft} d="M2.9 12.3 7.8 7.8H20q2 0 2 2v8.4q0 2-2 2H7.8l-4.9-4.5q-1.8-1.7 0-3.4Z" />
    <circle cx="7.8" cy="14" r="1.45" />
    <path stroke={accent} strokeWidth="1.9" d="M12.1 12.3h6m-6 3.4h4" />
  </>,
  "memory-pinned": <>
    <path fill={soft} d="M10 9H4.3q-2 0-2 2v8q0 2 2 2h12q2 0 2-2v-3.1" />
    <path d="M5.6 17h6.3m-2-3.5 4.3-4.3" />
    <g transform="translate(-.6 .9) rotate(40 16 8)">
      <path fill={accent} stroke="none" d="M11.7 2.2h8.6q1 0 .6 1L19.3 5v3.1q2.4 1.5 2.4 3.5H10.3q0-2 2.4-3.5V5l-1.6-1.8q-.4-1 .6-1Z" />
    </g>
  </>,
  "memory-saved-search": <>
    <path fill={soft} d="M4.7 21.6V4.7q0-2 2-2h10.6q2 0 2 2v16.9L12 17Z" />
    <path stroke={accent} strokeWidth="2.1" d="M14 9.9a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0Zm-.9 2.4 3 3" />
  </>,
  "memory-avatar-document": <>
    {tile}
    <path strokeWidth="1.4" d="M7.8 6H16q2 0 2 2v2h-3.4m0-2q0-1.2 1.4-2M6.1 18V7.7Q6.1 6 8 6m6.6 2v8.2q0 1.8-1.8 1.8H6.1" />
    <path stroke={accent} strokeWidth="1.65" d="M8.6 10h3.5m-3.5 3.5h2.6" />
  </>,
  "memory-avatar-prompt": <>
    {tile}
    <path strokeWidth="1.4" d="M18.6 12.3v3.1q0 1.9-1.9 1.9H7.3q-1.9 0-1.9-1.9V8.8q0-1.9 1.9-1.9h4.5" />
    <path strokeWidth="1.55" d="m8.4 10 2.1 2.1-2.1 2.1m4.4 0h2.5" />
    <path fill={accent} stroke="none" d="M16.1 4.8q.55 3.15 3.55 3.8-3 .65-3.55 3.8-.55-3.15-3.55-3.8 3-.65 3.55-3.8Z" />
  </>,
  "memory-avatar-folder": <>
    {tile}
    <path strokeWidth="1.4" d="M5.7 16V8q0-1.6 1.6-1.6h3.1l1.9 1.9H17q1.3 0 1.3 1.4" />
    <path fill={accent} stroke="none" d="M5.4 17.5 7.3 12q.35-1.1 1.6-1.1h9.5q1.1 0 .8 1.1l-1.4 4.3q-.35 1.2-1.6 1.2Z" />
  </>,

  // Life · independent spaces, shared tools and the owner
  "life-site-directory": <>
    <rect fill={soft} x="2.7" y="2.7" width="7.7" height="7.7" rx="2.3" />
    <rect fill={soft} x="2.7" y="13.6" width="7.7" height="7.7" rx="2.3" />
    <rect fill={soft} x="13.6" y="13.6" width="7.7" height="7.7" rx="2.3" />
    <path fill={accent} stroke="none" d="M17.4 1.45q.9 4.25 5.15 5.1-4.25.85-5.15 5.1-.9-4.25-5.15-5.1 4.25-.85 5.15-5.1Z" />
  </>,
  "life-family-link": <>
    <g transform="rotate(-43 12 12)">
      <path fill={soft} stroke="none" d="M2 7.2h20v9.6H2Z" />
      <path strokeWidth="1.8" d="M9.6 7.2H5.8a4.8 4.8 0 0 0 0 9.6h3.8" />
      <path strokeWidth="1.8" d="M8.3 12h7.4" />
      <path stroke={accent} strokeWidth="2.6" d="M14.4 7.2h3.8a4.8 4.8 0 0 1 0 9.6h-3.8" />
    </g>
  </>,
  "life-support-ticket": <>
    <path fill={soft} d="M2 7q0-2 2-2h16q2 0 2 2v2.2a2.8 2.8 0 0 0 0 5.6V17q0 2-2 2H4q-2 0-2-2v-2.2a2.8 2.8 0 0 0 0-5.6Z" />
    <path d="M16.3 5.4v2.1m0 3.4v2.2m0 3.4v2.1" />
    <path stroke={accent} strokeWidth="1.8" d="M8.2 10a2.25 1.85 0 1 1 3.4 1.7q-1.1.65-1.1 1.5" />
    <circle fill={accent} stroke="none" cx="10.5" cy="16" r="1" />
  </>,
  "life-feedback-note": <>
    <path fill={soft} d="M5 3.4h14q2.7 0 2.7 2.7v8.5q0 2.7-2.7 2.7h-6.5l-5.4 4.1v-4.1H5q-2.7 0-2.7-2.7V6.1Q2.3 3.4 5 3.4Z" />
    <path d="M6 8.6h4m-4 3.7h2.5" />
    <path fill={accent} stroke="none" d="M14.95 14.55c-1.3-1.1-3.9-2.9-3.9-4.7 0-2.35 2.7-2.8 3.9-1 1.2-1.8 3.9-1.35 3.9 1 0 1.8-2.6 3.6-3.9 4.7Z" />
  </>,
  "life-design-guide": <>
    <g transform="rotate(-38 12 17.8)">
      <rect fill={soft} x="8.8" y="4.9" width="6.4" height="16.1" rx="1.8" />
      <path d="M8.8 9.8h6.4" />
    </g>
    <g transform="rotate(38 12 17.8)">
      <rect fill={soft} x="8.8" y="4.9" width="6.4" height="16.1" rx="1.8" />
      <path d="M8.8 9.8h6.4" />
    </g>
    <path fill={accent} stroke="none" fillRule="evenodd" d="M8.7 3.7q0-1.6 1.6-1.6h3.4q1.6 0 1.6 1.6v14.2a3.3 3.3 0 0 1-6.6 0Zm4.6 14.1a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 1 1 2.6 0Z" />
  </>,
  "life-shared-kit": <>
    <rect fill={soft} x="2.3" y="6.7" width="19.4" height="14" rx="2.3" />
    <path d="M8 6.5V4.6q0-1.6 1.6-1.6h4.8Q16 3 16 4.6v1.9M2.5 12.2h4m11 0h4" />
    <path stroke={accent} strokeWidth="1.95" d="m10.4 10.7-2.6 2.6 2.6 2.6m3.2-5.2 2.6 2.6-2.6 2.6" />
  </>,
  "life-avatar-space": <>
    {tile}
    <circle strokeWidth="1.35" cx="12" cy="12" r="6.9" />
    <path fill={ink} stroke="none" d="M8 16l1.9-4.7 2.8 2.8Z" />
    <path fill={accent} stroke="none" d="M16 8l-1.9 4.7-2.8-2.8Z" />
  </>,
  "life-avatar-owner": <>
    {tile}
    <path strokeWidth="1.4" d="M6.2 17.8a4.5 3.8 0 0 1 9 0Z" />
    <circle strokeWidth="1.4" cx="10.2" cy="9.1" r="2.95" />
    <path fill={accent} stroke="none" fillRule="evenodd" d="M19.65 7.45a2.7 2.7 0 0 1-1.7 2.5v1.5h1.35v1.75h-1.35v1.4h-2V9.95a2.7 2.7 0 1 1 3.7-2.5Zm-1.65 0a1.05 1.05 0 1 1-2.1 0 1.05 1.05 0 1 1 2.1 0Z" />
  </>,
} satisfies Record<string, ReactNode>;

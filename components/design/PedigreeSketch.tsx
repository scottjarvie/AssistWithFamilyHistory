/**
 * A three-generation pedigree folio: one known person and the places their
 * parents and grandparents will take as evidence arrives. Decorative only.
 */
export function PedigreeSketch({ className = "" }: { className?: string }) {
  const parents = [44, 140];
  const grandparents = [24, 72, 120, 168];
  return <svg viewBox="0 0 320 208" fill="none" aria-hidden="true" focusable="false" className={className}>
    <g stroke="var(--border)" strokeWidth="1.5" strokeLinecap="round">
      <path d="M100 108h20M120 60v96M120 60h12M120 156h12" />
      <path d="M220 60h14M234 36v48M234 36h10M234 84h10M220 156h14M234 132v48M234 132h10M234 180h10" />
    </g>
    <rect x="8" y="88" width="92" height="40" rx="6" fill="var(--card)" stroke="var(--primary)" strokeWidth="1.5" />
    <text x="20" y="106" fill="var(--foreground)" fontSize="13" fontWeight="600" fontFamily="var(--font-instrument-sans), sans-serif">You</text>
    <text x="20" y="120" fill="var(--muted-foreground)" fontSize="11" fontFamily="var(--font-ibm-plex-mono), monospace">known</text>
    {parents.map(y => <g key={y}>
      <rect x="132" y={y} width="88" height="32" rx="6" fill="var(--card)" stroke="var(--muted-foreground)" strokeOpacity=".55" strokeWidth="1.25" strokeDasharray="4 3" />
      <text x="144" y={y + 20} fill="var(--muted-foreground)" fontSize="11" fontFamily="var(--font-ibm-plex-mono), monospace">parent</text>
    </g>)}
    {grandparents.map(y => <rect key={y} x="244" y={y} width="68" height="24" rx="5" fill="var(--card)" stroke="var(--muted-foreground)" strokeOpacity=".4" strokeWidth="1.25" strokeDasharray="3 3" />)}
    <g fill="var(--evidence)">
      <circle cx="94" cy="96" r="3" />
    </g>
  </svg>;
}

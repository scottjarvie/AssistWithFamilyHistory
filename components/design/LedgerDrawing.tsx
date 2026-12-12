/** A gilt family register, with a pressed sprig tucked into the binding. */
export function LedgerDrawing({ className = "w-24 shrink-0" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 156 116"
      fill="none"
      stroke="var(--primary)"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 105h132m-116 5h68" stroke="var(--accent-gold-ink)" opacity=".6" />
      <g transform="rotate(-9 71 60)">
        <path d="M33 9h64v87H33q-8 0-8-7V17q0-8 8-8Z" fill="var(--primary)" />
        <path d="M96 85H33c-9 0-9 11 0 11h63Z" fill="var(--card)" />
        <path d="M33 89h59m-57 3h55" stroke="var(--accent-gold-ink)" strokeWidth=".8" />
        <path
          d="M38 10v73m5-68h48v64H43zM25 21h12m-12 4h12m-12 44h12m-12 4h12"
          stroke="var(--primary-foreground)"
          strokeWidth="1"
        />
        <g stroke="var(--primary-foreground)">
          <path d="M66 57V33m0 13 11-10m-11 14L55 39m11 14 13-8M56 59q10-6 20 0M52 67h28m-23 4h18" />
          <circle cx="66" cy="30" r="3" />
          <circle cx="79" cy="34" r="3" />
          <circle cx="53" cy="37" r="3" />
          <circle cx="81" cy="43" r="2" />
        </g>
        <path d="M98 47H87l-4 5 4 5h11Z" fill="var(--accent-gold)" stroke="var(--accent-gold-ink)" />
        <circle cx="89" cy="52" r="1.5" fill="var(--primary-foreground)" />
        <path d="M47 91v13l5-4 5 4V91" fill="var(--accent-gold)" stroke="var(--accent-gold-ink)" />
      </g>
      <path d="M102 103q20-25 24-66m-7 39 17-13m-13-7-10-16m-2 50-5-18" />
      <g fill="var(--evidence-surface)">
        <path d="M126 39q-3-15 11-25 1 16-11 25ZM116 47q-14-3-13-21 12 6 13 21ZM130 68q6-16 21-15-6 14-21 15ZM108 79q-12-9-8-21 10 8 8 21ZM111 91q10-13 26-9-11 12-26 9Z" />
      </g>
      <g stroke="var(--accent-gold-ink)" fill="var(--accent-gold)">
        <circle cx="131" cy="45" r="3" />
        <circle cx="138" cy="41" r="2" />
        <circle cx="114" cy="61" r="2" />
      </g>
    </svg>
  );
}

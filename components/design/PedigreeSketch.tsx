import { cn } from "@/lib/utils";

export type PedigreeSketchProps = {
  /** Set when the sketch carries meaning on its own; otherwise it is decorative. */
  title?: string;
  className?: string;
};

type Card = { x: number; y: number; w: number; root?: boolean; sourced?: boolean };

const W = 320;
const H = 200;
const CARD_H = 34;
// Generation 1 (the focal person), 2 (parents) and 3 (grandparents).
const ROOT: Card = { x: 12, y: (H - CARD_H) / 2, w: 88, root: true, sourced: true };
const PARENTS: Card[] = [
  { x: 120, y: 38, w: 84, sourced: true },
  { x: 120, y: H - 38 - CARD_H, w: 84 },
];
const GRANDPARENTS: Card[] = [
  { x: 224, y: 8, w: 84, sourced: true },
  { x: 224, y: 56, w: 84 },
  { x: 224, y: H - 56 - CARD_H, w: 84, sourced: true },
  { x: 224, y: H - 8 - CARD_H, w: 84 },
];

const mid = (card: Card) => card.y + CARD_H / 2;

function elbow(from: Card, to: Card) {
  const startX = from.x + from.w;
  const bendX = (startX + to.x) / 2;
  return `M${startX} ${mid(from)}H${bendX}V${mid(to)}H${to.x}`;
}

function CardShape({ card }: { card: Card }) {
  return (
    <g>
      <rect x={card.x} y={card.y} width={card.w} height={CARD_H} rx="4" className={cn("fill-card", card.root ? "stroke-primary" : "stroke-border")} strokeWidth={card.root ? 1.5 : 1} />
      <rect x={card.x + 9} y={card.y + 10} width={card.w * 0.58} height="4" rx="2" className="fill-foreground" opacity=".75" />
      <rect x={card.x + 9} y={card.y + 20} width={card.w * 0.36} height="3" rx="1.5" className="fill-muted-foreground" opacity=".6" />
      {card.sourced ? <circle cx={card.x + card.w - 9} cy={card.y + 12} r="2.5" className="fill-evidence" /> : <path d={`M${card.x + card.w - 13} ${card.y + 12}h8`} className="stroke-muted-foreground" strokeDasharray="2 1.5" strokeLinecap="round" />}
    </g>
  );
}

/** Clean three-generation archival pedigree line drawing, coloured only by theme tokens. */
export function PedigreeSketch({ title, className }: PedigreeSketchProps) {
  const links = [
    ...PARENTS.map(parent => elbow(ROOT, parent)),
    elbow(PARENTS[0], GRANDPARENTS[0]),
    elbow(PARENTS[0], GRANDPARENTS[1]),
    elbow(PARENTS[1], GRANDPARENTS[2]),
    elbow(PARENTS[1], GRANDPARENTS[3]),
  ];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      fill="none"
      className={cn("h-auto w-full", className)}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
    >
      <path d={links.join(" ")} className="stroke-muted-foreground" strokeWidth="1" strokeLinejoin="round" />
      {[ROOT, ...PARENTS, ...GRANDPARENTS].map(card => <CardShape key={`${card.x}-${card.y}`} card={card} />)}
    </svg>
  );
}

/**
 * Theme-aware swatches for Atlas lenses. Fills resolve through the Family
 * Folio semantic variables, so light and dark mode share one meaning. Colour
 * is never the only signal: every swatch ships with a text label.
 */
import type { AtlasProofState } from "@/lib/atlas/types";

export type Swatch = { fill: string; opacity: number; dashed?: boolean };

const CATEGORICAL = [
  "var(--primary)",
  "var(--accent)",
  "var(--evidence)",
  "var(--annotation)",
  "#6b5b95",
  "#3f8b9c",
  "#8a6d2f",
  "#8a4f7d",
  "#4a6fa5",
  "#5f7a3a",
];

export function categoricalSwatch(index: number): Swatch {
  return { fill: CATEGORICAL[index % CATEGORICAL.length], opacity: 0.42 };
}

const FIXED = new Map<string, Swatch>([
  ["empty", { fill: "transparent", opacity: 1, dashed: true }],
  ["proof-proof_ready", { fill: "var(--evidence)", opacity: 0.62 }],
  ["proof-accepted", { fill: "var(--evidence)", opacity: 0.42 }],
  ["proof-audited", { fill: "var(--primary)", opacity: 0.42 }],
  ["proof-harvested", { fill: "var(--accent)", opacity: 0.36 }],
  ["proof-conflicted", { fill: "var(--destructive)", opacity: 0.48 }],
  ["proof-unsourced", { fill: "var(--muted-foreground)", opacity: 0.16 }],
  ["sources-0", { fill: "var(--destructive)", opacity: 0.38 }],
  ["sources-1", { fill: "var(--accent)", opacity: 0.38 }],
  ["sources-2", { fill: "var(--primary)", opacity: 0.34 }],
  ["sources-4", { fill: "var(--evidence)", opacity: 0.55 }],
  ["gaps-0", { fill: "var(--evidence)", opacity: 0.45 }],
  ["gaps-1", { fill: "var(--accent)", opacity: 0.3 }],
  ["gaps-2", { fill: "var(--annotation)", opacity: 0.42 }],
  ["gaps-3", { fill: "var(--destructive)", opacity: 0.52 }],
  ["region-unknown", { fill: "var(--muted-foreground)", opacity: 0.14 }],
]);

/** Swatch for a lens key; regions take categorical colours by legend order. */
export function lensSwatch(key: string, legendIndex: number): Swatch {
  const fixed = FIXED.get(key);
  if (fixed) return fixed;
  if (key.startsWith("gen-")) {
    const generation = Number(key.slice(4)) || 0;
    return { fill: "var(--primary)", opacity: Math.max(0.12, 0.6 - generation * 0.09) };
  }
  return categoricalSwatch(legendIndex);
}

export const PROOF_TONE: Record<AtlasProofState, string> = {
  proof_ready: "border-evidence/50 bg-evidence-surface text-evidence",
  accepted: "border-evidence/40 bg-evidence-surface text-evidence",
  audited: "border-primary/40 bg-primary/10 text-primary",
  harvested: "border-accent/50 bg-annotation-surface text-annotation",
  conflicted: "border-destructive/50 bg-destructive/10 text-destructive",
  unsourced: "border-border bg-muted text-muted-foreground",
};

/** A stable colour per person for multi-person map arcs. */
export function personColor(index: number): string {
  return CATEGORICAL[index % CATEGORICAL.length];
}

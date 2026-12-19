/**
 * Theme-aware swatches for Atlas lenses. Fills resolve through the Family
 * Folio semantic variables, so light and dark mode share one meaning. Colour
 * is never the only signal: every swatch ships with a text label.
 */
import type { AtlasPerson, AtlasProofState } from "@/lib/atlas/types";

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

/* ------------------------------------------------------------------------ */
/* Lineage hues: the four grandparental lines.                               */
/* ------------------------------------------------------------------------ */

export type LineageBranch = "pat-pat" | "pat-mat" | "mat-pat" | "mat-mat";

export type LineageInfo = {
  key: LineageBranch;
  /** Plain-words label; colour never stands alone. */
  label: string;
  /** Short label for compact legends. */
  short: string;
  /** Theme-aware fill (resolves in light and dark mode). */
  cssVar: string;
  /** Light-mode archival hex, for print and SVG export where CSS variables cannot resolve. */
  hex: string;
};

/** Ahnentafel 4–7 (the grandparents) head the four lineage branches, in this order. */
export const LINEAGE_BRANCHES: readonly LineageInfo[] = [
  { key: "pat-pat", label: "Father's father's line", short: "Paternal grandfather", cssVar: "var(--line-pat-pat)", hex: "#2f6b4f" },
  { key: "pat-mat", label: "Father's mother's line", short: "Paternal grandmother", cssVar: "var(--line-pat-mat)", hex: "#7c5210" },
  { key: "mat-pat", label: "Mother's father's line", short: "Maternal grandfather", cssVar: "var(--line-mat-pat)", hex: "#3d5f88" },
  { key: "mat-mat", label: "Mother's mother's line", short: "Maternal grandmother", cssVar: "var(--line-mat-mat)", hex: "#963c38" },
];

/**
 * Which grandparental line an Ahnentafel number belongs to, or null for the
 * focus person (1) and parents (2, 3), who sit above the split.
 */
export function lineageOf(ahnentafel: number): LineageInfo | null {
  if (!Number.isInteger(ahnentafel) || ahnentafel < 4) return null;
  let n = ahnentafel;
  while (n > 7) n = Math.floor(n / 2);
  return LINEAGE_BRANCHES[n - 4] ?? null;
}

/**
 * Generation-lens swatch that tints each wedge by its grandparental line and
 * fades it outward by generation. Falls back to `lensSwatch` above the split.
 * Pass `forExport` to get a concrete hex for print/SVG output.
 */
export function lineageSwatch(ahnentafel: number, generation: number, options: { forExport?: boolean } = {}): Swatch | null {
  const line = lineageOf(ahnentafel);
  if (!line) return null;
  return {
    fill: options.forExport ? line.hex : line.cssVar,
    opacity: Math.max(0.16, 0.5 - Math.max(0, generation - 2) * 0.08),
  };
}

/* ------------------------------------------------------------------------ */
/* Ink & Pencil: how trust is drawn on tree nodes and connectors.            */
/* ------------------------------------------------------------------------ */

export type TreeTrust = "ink" | "pencil";

export type TrustStroke = { kind: TreeTrust; stroke: string; strokeWidth: number; dasharray?: string };

type TrustPerson = Pick<AtlasPerson, "sourceCount" | "proofState">;

const INKED_PROOF: ReadonlySet<AtlasProofState> = new Set(["proof_ready", "accepted", "audited"]);

/**
 * Sourced or accepted people (and established links) are drawn in ink;
 * unsourced people and proposed links are pencilled in.
 */
export function treeTrust(person: TrustPerson | null | undefined, edgeProposed = false): TreeTrust {
  if (!person || edgeProposed) return "pencil";
  return person.sourceCount > 0 || INKED_PROOF.has(person.proofState) ? "ink" : "pencil";
}

/** People whose sources disagree get the red-pencil ≠. */
export function hasConflict(person: Pick<AtlasPerson, "conflictCount" | "proofState"> | null | undefined): boolean {
  return Boolean(person && (person.conflictCount > 0 || person.proofState === "conflicted"));
}

/** Stroke for a node outline or connector under the Ink & Pencil grammar. */
export function trustStroke(kind: TreeTrust, options: { forExport?: boolean } = {}): TrustStroke {
  if (kind === "ink") return { kind, stroke: options.forExport ? "#1c2633" : "var(--ink)", strokeWidth: 1.25 };
  return { kind, stroke: options.forExport ? "#74766f" : "var(--pencil-stroke)", strokeWidth: 1, dasharray: "4 3" };
}

/**
 * A proposed (pending-review) link: rust annotation, long dashes. Kept distinct from
 * the grey dashed pencil of an unsourced person, so the two states never read alike.
 */
export function proposedStroke(options: { forExport?: boolean } = {}): TrustStroke {
  return { kind: "pencil", stroke: options.forExport ? "#91502e" : "var(--annotation)", strokeWidth: 1.5, dasharray: "8 3" };
}

/** Outline for a tree node or connector: proposed links win over the person's own trust. */
export function treeStroke(person: TrustPerson | null | undefined, edgeProposed = false, options: { forExport?: boolean } = {}): TrustStroke {
  return edgeProposed && person ? proposedStroke(options) : trustStroke(treeTrust(person, edgeProposed), options);
}

/** Red-pencil colour for the conflict mark. */
export const RED_PENCIL = { cssVar: "var(--red-pencil)", hex: "#a8322a" } as const;

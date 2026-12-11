/**
 * Pure, deterministic SVG export builders for Pedigree and Fan Chart views.
 * Resolves Family Folio theme tokens to concrete archival light-mode hex values
 * so downloaded .svg files render identically in browsers, Preview, Illustrator,
 * and printouts. Respects living-person privacy redaction by default.
 */
import type { FanArc, FanChart, FanLens, PedigreeLayoutNode, PedigreeTree } from "./family";
import { sectorLabel, sectorPath } from "./geometry";
import { lifespanLabel, personName } from "./graph";
import type { AtlasPerson } from "./types";

export type ChartExportSwatch = { fill: string; opacity: number; dashed?: boolean };

const EXPORT_PALETTE = {
  background: "#fdf9f0",
  paper: "#ffffff",
  foreground: "#1d212a",
  muted: "#f1ecdf",
  mutedForeground: "#5f665f",
  primary: "#234d5e",
  secondary: "#e7ddc7",
  accent: "#c57d39",
  annotation: "#91502e",
  evidence: "#355d4c",
  destructive: "#be4a2f",
  border: "#d7cfbf",
} as const;

const CSS_VAR_MAP: Record<string, string> = {
  "var(--background)": "#f7f3e8",
  "var(--card)": EXPORT_PALETTE.background,
  "var(--foreground)": EXPORT_PALETTE.foreground,
  "var(--muted)": EXPORT_PALETTE.muted,
  "var(--muted-foreground)": EXPORT_PALETTE.mutedForeground,
  "var(--primary)": EXPORT_PALETTE.primary,
  "var(--secondary)": EXPORT_PALETTE.secondary,
  "var(--accent)": EXPORT_PALETTE.accent,
  "var(--annotation)": EXPORT_PALETTE.annotation,
  "var(--evidence)": EXPORT_PALETTE.evidence,
  "var(--destructive)": EXPORT_PALETTE.destructive,
  "var(--border)": EXPORT_PALETTE.border,
};

export function resolveExportColor(color: string): string {
  return CSS_VAR_MAP[color] ?? color;
}

/** Strip all XML 1.0-forbidden characters (control chars, U+FFFE/U+FFFF, and lone UTF-16 surrogates). */
function stripInvalidXmlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i] + value[i + 1];
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      continue;
    }
    out += value[i];
  }
  return out;
}

export function escapeXml(value: string): string {
  return stripInvalidXmlChars(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Per privacy rules, living and living-status-unknown (or missing living boolean) people are fail-closed privacy-gated. */
export function isPrivacyGatedPerson(person: AtlasPerson | null | undefined): boolean {
  return Boolean(person && (person.living !== false || person.livingStatusUnknown));
}

export function countLivingInPeople(people: readonly (AtlasPerson | null | undefined)[]): number {
  const seen = new Set<string>();
  let count = 0;
  for (const person of people) {
    if (!person || seen.has(person.id)) continue;
    seen.add(person.id);
    if (isPrivacyGatedPerson(person)) count += 1;
  }
  return count;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function chartExportFilename(
  kind: "pedigree" | "fan",
  focusPerson: AtlasPerson | null | undefined,
  redactLiving: boolean,
): string {
  const suffix = kind === "pedigree" ? "pedigree.svg" : "fan-chart.svg";
  if (!focusPerson || (redactLiving && isPrivacyGatedPerson(focusPerson))) {
    return `ancestor-${suffix}`;
  }
  const slug = personName(focusPerson)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug ? `${slug}-${suffix}` : `ancestor-${suffix}`;
}

export function buildPedigreeExportSvg(
  tree: PedigreeTree,
  layout: {
    nodes: PedigreeLayoutNode[];
    width: number;
    height: number;
    links: { from: PedigreeLayoutNode; to: PedigreeLayoutNode }[];
  },
  options: {
    redactLiving: boolean;
    includeProposed?: boolean;
    nodeWidth?: number;
    nodeHeight?: number;
  },
): string {
  const nodeWidth = options.nodeWidth ?? 200;
  const nodeHeight = options.nodeHeight ?? 60;
  const pad = 28;
  const headerHeight = 58;
  const width = Math.ceil(layout.width + pad * 2);
  const height = Math.ceil(layout.height + pad * 2 + headerHeight);
  const focusNode = tree.nodes.find((node) => node.ahnentafel === 1);
  const focusPerson = focusNode?.person ?? null;
  const focusRedacted = options.redactLiving && isPrivacyGatedPerson(focusPerson);
  const livingCount = countLivingInPeople(layout.nodes.map((node) => node.person));
  const titleText = focusPerson && !focusRedacted ? `Pedigree of ${personName(focusPerson)}` : "Ancestor Pedigree";
  const subtitleParts = [
    `${tree.generations} generations`,
    options.includeProposed ? "includes proposed links" : null,
    options.redactLiving && livingCount > 0 ? "living people redacted" : null,
  ].filter(Boolean);

  const linkElements = layout.links
    .map(({ from, to }) => {
      const x1 = from.x + nodeWidth;
      const y1 = from.y + nodeHeight / 2;
      const x2 = to.x;
      const y2 = to.y + nodeHeight / 2;
      const mid = (x1 + x2) / 2;
      const stroke = to.edgeProposed ? EXPORT_PALETTE.annotation : EXPORT_PALETTE.border;
      const strokeWidth = to.edgeProposed ? 1.75 : 1.5;
      const dash = !to.person || to.edgeProposed ? ' stroke-dasharray="4 4"' : "";
      return `<path d="M${x1} ${y1}H${mid}V${y2}H${x2}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${dash} />`;
    })
    .join("\n    ");

  const nodeElements = layout.nodes
    .map((node) => {
      const person = node.person;
      const isFocus = node.ahnentafel === 1;
      if (!person) {
        const missingLabel = node.ahnentafel % 2 === 0 ? "Father not recorded" : "Mother not recorded";
        return `<g transform="translate(${node.x} ${node.y})">
      <rect width="${nodeWidth}" height="${nodeHeight}" rx="8" fill="none" stroke="${EXPORT_PALETTE.mutedForeground}" stroke-opacity="0.38" stroke-dasharray="5 4" />
      <text x="14" y="${nodeHeight / 2 + 4}" font-size="12" fill="${EXPORT_PALETTE.mutedForeground}" font-family="system-ui, -apple-system, sans-serif">${escapeXml(missingLabel)}</text>
    </g>`;
      }
      const redacted = options.redactLiving && isPrivacyGatedPerson(person);
      const fill = isFocus ? EXPORT_PALETTE.secondary : EXPORT_PALETTE.background;
      const stroke = node.edgeProposed
        ? EXPORT_PALETTE.annotation
        : isFocus
          ? EXPORT_PALETTE.accent
          : EXPORT_PALETTE.border;
      const dash = node.edgeProposed ? ' stroke-dasharray="5 3"' : "";
      const barFill = redacted
        ? EXPORT_PALETTE.mutedForeground
        : person.sex === "male"
          ? EXPORT_PALETTE.primary
          : person.sex === "female"
            ? EXPORT_PALETTE.annotation
            : EXPORT_PALETTE.mutedForeground;
      const displayName = redacted ? "Living" : clip(personName(person), 22);
      const subline = redacted
        ? `Private${node.edgeProposed ? " · proposed" : ""}`
        : `${lifespanLabel(person)}${person.sourceCount ? ` · ${person.sourceCount} src` : " · no sources"}${node.edgeProposed ? " · proposed" : ""}${node.repeated ? " · repeat" : ""}`;
      const conflictDot =
        !redacted && person.conflictCount > 0
          ? `\n      <circle cx="${nodeWidth - 14}" cy="14" r="5" fill="${EXPORT_PALETTE.destructive}" />`
          : "";
      return `<g transform="translate(${node.x} ${node.y})">
      <rect width="${nodeWidth}" height="${nodeHeight}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.25"${dash} />
      <rect width="4" height="${nodeHeight - 16}" x="8" y="8" rx="2" fill="${barFill}" opacity="0.78" />
      <text x="20" y="25" font-size="14" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">${escapeXml(displayName)}</text>
      <text x="20" y="44" font-size="11" fill="${EXPORT_PALETTE.mutedForeground}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(subline)}</text>${conflictDot}
    </g>`;
    })
    .join("\n    ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <title>${escapeXml(titleText)}</title>
  <rect width="${width}" height="${height}" fill="${EXPORT_PALETTE.paper}" />
  <g transform="translate(${pad} 30)">
    <text x="0" y="0" font-size="22" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="Georgia, 'Times New Roman', serif">${escapeXml(titleText)}</text>
    <text x="0" y="18" font-size="11" fill="${EXPORT_PALETTE.mutedForeground}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(subtitleParts.join(" · "))}</text>
  </g>
  <g transform="translate(${pad} ${headerHeight + pad / 2})">
    ${linkElements}
    ${nodeElements}
  </g>
</svg>`;
}

function fanArcLabel(arc: FanArc, redacted: boolean): string {
  if (!arc.person) return "";
  if (redacted) return "Living";
  if (arc.generation <= 1) return clip(personName(arc.person), 18);
  if (arc.generation <= 3) return clip(`${arc.person.given.charAt(0)}. ${arc.person.surname}`.trim(), 12);
  return clip(arc.person.surname || arc.person.given, 9);
}

export type FanExportLegendEntry = {
  key: string;
  label: string;
  count: number;
  swatch: ChartExportSwatch;
};

export const LIVING_REDACTED_SWATCH: ChartExportSwatch = {
  fill: EXPORT_PALETTE.muted,
  opacity: 0.9,
  dashed: true,
};

/** True when a Fan Chart lens encodes personal or evidence data that must be withheld for redacted living people. */
export function isEvidenceSensitiveFanLens(lens: FanLens): boolean {
  return lens !== "generation";
}

/** Computes the Fan Chart legend for export/print, withholding living-person evidence & birth regions when redacted. */
export function buildFanExportLegend(
  fan: FanChart,
  options: {
    redactLiving: boolean;
    lens: FanLens;
    lensSwatch: (key: string, legendIndex: number) => ChartExportSwatch;
  },
): FanExportLegendEntry[] {
  const livingCount = countLivingInPeople(fan.arcs.map((arc) => arc.person));
  const exportLegend: FanExportLegendEntry[] = [];
  if (options.redactLiving && isEvidenceSensitiveFanLens(options.lens) && livingCount > 0) {
    const counts = new Map<string, { label: string; order: number; count: number }>();
    let redactedSlots = 0;
    for (const arc of fan.arcs) {
      if (arc.person && isPrivacyGatedPerson(arc.person)) {
        redactedSlots += 1;
        continue;
      }
      const existing = counts.get(arc.lens.key);
      if (existing) existing.count += 1;
      else counts.set(arc.lens.key, { label: arc.lens.label, order: arc.lens.order, count: 1 });
    }
    const sorted = [...counts.entries()].sort(
      (a, b) => a[1].order - b[1].order || b[1].count - a[1].count || a[1].label.localeCompare(b[1].label),
    );
    sorted.forEach(([key, entry], idx) => {
      exportLegend.push({ key, label: entry.label, count: entry.count, swatch: options.lensSwatch(key, idx) });
    });
    if (redactedSlots > 0) {
      exportLegend.push({
        key: "living-private",
        label: "Living (private)",
        count: redactedSlots,
        swatch: LIVING_REDACTED_SWATCH,
      });
    }
    return exportLegend;
  }
  fan.legend.forEach((entry, idx) => {
    exportLegend.push({
      key: entry.key,
      label: entry.label,
      count: entry.count,
      swatch: options.lensSwatch(entry.key, idx),
    });
  });
  return exportLegend;
}

export function buildFanChartExportSvg(
  fan: FanChart,
  options: {
    redactLiving: boolean;
    lens: FanLens;
    lensLabel: string;
    includeProposed?: boolean;
    legendIndex: Map<string, number>;
    lensSwatch: (key: string, legendIndex: number) => ChartExportSwatch;
  },
): string {
  const radius = fan.radius;
  const margin = 20;
  const headerHeight = 58;
  const chartWidth = radius * 2 + margin * 2;
  const chartHeight = fan.span === 180 ? radius + margin * 2 + 8 : chartWidth;
  const cx = radius + margin;
  const cy = headerHeight + radius + margin;

  const focusArc = fan.arcs.find((arc) => arc.ahnentafel === 1);
  const focusPerson = focusArc?.person ?? null;
  const focusRedacted = options.redactLiving && isPrivacyGatedPerson(focusPerson);
  const livingCount = countLivingInPeople(fan.arcs.map((arc) => arc.person));
  const titleText = focusPerson && !focusRedacted ? `Fan Chart of ${personName(focusPerson)}` : "Ancestor Fan Chart";
  const subtitleParts = [
    `${fan.generations} generations`,
    `Lens: ${options.lensLabel}`,
    options.includeProposed ? "includes proposed links" : null,
    options.redactLiving && livingCount > 0 ? "living people redacted" : null,
  ].filter(Boolean);

  const exportLegend = buildFanExportLegend(fan, {
    redactLiving: options.redactLiving,
    lens: options.lens,
    lensSwatch: options.lensSwatch,
  });
  const exportLegendIndex = new Map(exportLegend.map((entry, idx) => [entry.key, idx]));

  const legendCols = Math.max(2, Math.min(4, Math.floor((chartWidth - margin * 2) / 180)));
  const legendRows = Math.ceil(exportLegend.length / legendCols);
  const legendTop = headerHeight + chartHeight + 12;
  const legendHeight = legendRows > 0 ? 22 + legendRows * 22 + 12 : 12;
  const width = Math.ceil(chartWidth);
  const height = Math.ceil(legendTop + legendHeight);

  const arcElements = fan.arcs
    .map((arc) => {
      const redacted = options.redactLiving && isPrivacyGatedPerson(arc.person);
      const swatch =
        redacted && isEvidenceSensitiveFanLens(options.lens)
          ? LIVING_REDACTED_SWATCH
          : options.lensSwatch(arc.lens.key, exportLegendIndex.get(arc.lens.key) ?? options.legendIndex.get(arc.lens.key) ?? 0);
      const fill = resolveExportColor(swatch.fill);
      const path = sectorPath(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
      const labelPos = sectorLabel(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
      const fontSize = arc.generation <= 1 ? 13 : arc.generation <= 3 ? 10.5 : 8.5;
      const showLabel = Boolean(arc.person && (arc.generation <= 1 || labelPos.arcLength > fontSize * 1.3));
      const text = fanArcLabel(arc, redacted);
      const stroke = arc.edgeProposed ? EXPORT_PALETTE.annotation : EXPORT_PALETTE.border;
      const strokeWidth = arc.edgeProposed ? 1.5 : 1;
      const dash = swatch.dashed || arc.edgeProposed ? ' stroke-dasharray="3 3"' : "";

      let textEl = "";
      if (showLabel && arc.person) {
        if (arc.generation === 0) {
          const baseY = fan.span === 180 ? cy - 40 : cy - 12;
          if (redacted) {
            textEl = `\n      <text x="${cx}" y="${baseY + 12}" text-anchor="middle" font-size="13" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">Living</text>`;
          } else {
            textEl = `\n      <text x="${cx}" y="${baseY}" text-anchor="middle" font-size="13" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">
        <tspan x="${cx}">${escapeXml(clip(arc.person.given || "Unnamed", 14))}</tspan>
        <tspan x="${cx}" dy="16">${escapeXml(clip(arc.person.surname, 14))}</tspan>
        <tspan x="${cx}" dy="15" font-size="10" fill="${EXPORT_PALETTE.mutedForeground}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(lifespanLabel(arc.person))}</tspan>
      </text>`;
          }
        } else if (arc.generation === 1) {
          if (redacted) {
            textEl = `\n      <text x="${labelPos.x}" y="${labelPos.y + 4}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">Living</text>`;
          } else {
            textEl = `\n      <text x="${labelPos.x}" y="${labelPos.y}" text-anchor="middle" font-size="${fontSize}" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">
        <tspan x="${labelPos.x}">${escapeXml(text)}</tspan>
        <tspan x="${labelPos.x}" dy="14" font-size="10" fill="${EXPORT_PALETTE.mutedForeground}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(lifespanLabel(arc.person))}</tspan>
      </text>`;
          }
        } else {
          textEl = `\n      <text transform="translate(${labelPos.x} ${labelPos.y}) rotate(${labelPos.rotation})" text-anchor="middle" dominant-baseline="central" font-size="${fontSize}" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">${escapeXml(text)}</text>`;
        }
      }

      return `<g>
      <path d="${path}" fill="${EXPORT_PALETTE.background}" stroke="none" />
      <path d="${path}" fill="${fill}" fill-opacity="${swatch.opacity}" stroke="${stroke}" stroke-width="${strokeWidth}"${dash} />${textEl}
    </g>`;
    })
    .join("\n    ");

  const colWidth = (chartWidth - margin * 2) / legendCols;
  const legendItems = exportLegend
    .map((entry, idx) => {
      const col = idx % legendCols;
      const row = Math.floor(idx / legendCols);
      const x = margin + col * colWidth;
      const y = legendTop + 20 + row * 22;
      const fill = resolveExportColor(entry.swatch.fill);
      const dash = entry.swatch.dashed ? ' stroke-dasharray="3 2"' : "";
      return `<g transform="translate(${x} ${y})">
      <rect x="0.5" y="0.5" width="16" height="12" rx="2.5" fill="${EXPORT_PALETTE.background}" stroke="${EXPORT_PALETTE.border}" />
      <rect x="0.5" y="0.5" width="16" height="12" rx="2.5" fill="${fill}" fill-opacity="${entry.swatch.opacity}" stroke="${EXPORT_PALETTE.border}"${dash} />
      <text x="24" y="10.5" font-size="11" fill="${EXPORT_PALETTE.foreground}" font-family="system-ui, -apple-system, sans-serif">${escapeXml(clip(entry.label, 22))} (${entry.count})</text>
    </g>`;
    })
    .join("\n    ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <title>${escapeXml(titleText)}</title>
  <rect width="${width}" height="${height}" fill="${EXPORT_PALETTE.paper}" />
  <g transform="translate(${margin} 30)">
    <text x="0" y="0" font-size="22" font-weight="600" fill="${EXPORT_PALETTE.foreground}" font-family="Georgia, 'Times New Roman', serif">${escapeXml(titleText)}</text>
    <text x="0" y="18" font-size="11" fill="${EXPORT_PALETTE.mutedForeground}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(subtitleParts.join(" · "))}</text>
  </g>
  <g>
    ${arcElements}
  </g>
  ${
    exportLegend.length > 0
      ? `<g>
    <text x="${margin}" y="${legendTop + 10}" font-size="10.5" fill="${EXPORT_PALETTE.mutedForeground}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">Legend · ${escapeXml(options.lensLabel)}</text>
    ${legendItems}
  </g>`
      : ""
  }
</svg>`;
}

export function downloadSvgFile(svgMarkup: string, filename: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Prints standalone SVG markup from a privacy-safe `about:blank` iframe so
 * browser print headers/footers never disclose the parent Atlas URL (which can
 * carry a living person's FamilySearch ID in `?person=`).
 * When `redactLiving` is true, fails closed instead of falling back to
 * `window.print()` on the parent URL.
 */
export function printSvgMarkup(
  svgMarkup: string,
  documentTitle: string,
  options: { redactLiving?: boolean } = {},
): boolean {
  const failClosed = options.redactLiving !== false;
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);

  const cleanup = () => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };

  try {
    const frameDoc = iframe.contentDocument;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin) {
      cleanup();
      if (!failClosed) window.print();
      return false;
    }

    frameDoc.title = stripInvalidXmlChars(documentTitle);
    const style = frameDoc.createElement("style");
    style.textContent =
      "@page { margin: 12mm; } html, body { margin: 0; padding: 0; background: #fff; color: #1d212a; } svg { display: block; width: 100%; height: auto; max-height: 95vh; }";
    frameDoc.head.appendChild(style);

    const parsed = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
    const svgRoot = parsed.documentElement;
    if (!svgRoot || svgRoot.tagName.toLowerCase() !== "svg" || parsed.querySelector("parsererror")) {
      cleanup();
      if (!failClosed) window.print();
      return false;
    }
    frameDoc.body.appendChild(frameDoc.importNode(svgRoot, true));

    frameWin.addEventListener("afterprint", cleanup, { once: true });
    frameWin.focus();
    frameWin.print();
    setTimeout(cleanup, 60_000);
    return true;
  } catch {
    cleanup();
    if (!failClosed) window.print();
    return false;
  }
}

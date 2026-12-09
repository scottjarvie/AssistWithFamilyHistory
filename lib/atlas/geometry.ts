/** SVG geometry helpers shared by the radial Atlas views. Angles: degrees, 0 at twelve o'clock, clockwise. */

const round = (value: number) => Math.round(value * 100) / 100;

export function polar(cx: number, cy: number, radius: number, angle: number): { x: number; y: number } {
  const radians = ((angle - 90) * Math.PI) / 180;
  return { x: round(cx + radius * Math.cos(radians)), y: round(cy + radius * Math.sin(radians)) };
}

/** An annular sector (or a pie slice when the inner radius is 0). Full circles are split in two. */
export function sectorPath(cx: number, cy: number, inner: number, outer: number, start: number, end: number): string {
  if (end - start >= 359.99) {
    return sectorPath(cx, cy, inner, outer, start, start + 180) + sectorPath(cx, cy, inner, outer, start + 180, end);
  }
  const large = end - start > 180 ? 1 : 0;
  const o1 = polar(cx, cy, outer, start);
  const o2 = polar(cx, cy, outer, end);
  if (inner <= 0) {
    return `M${round(cx)} ${round(cy)}L${o1.x} ${o1.y}A${outer} ${outer} 0 ${large} 1 ${o2.x} ${o2.y}Z`;
  }
  const i2 = polar(cx, cy, inner, end);
  const i1 = polar(cx, cy, inner, start);
  return `M${o1.x} ${o1.y}A${outer} ${outer} 0 ${large} 1 ${o2.x} ${o2.y}L${i2.x} ${i2.y}A${inner} ${inner} 0 ${large} 0 ${i1.x} ${i1.y}Z`;
}

/** Where to place a label inside a sector, and whether it reads radially. */
export function sectorLabel(cx: number, cy: number, inner: number, outer: number, start: number, end: number) {
  const mid = (start + end) / 2;
  const point = polar(cx, cy, (inner + outer) / 2, mid);
  // Radial text in narrow outer arcs; flip on the left half so it never reads upside down.
  let rotation = mid - 90;
  if (mid < 0 || mid > 180) rotation += 180;
  return { ...point, rotation: round(rotation), arcLength: ((end - start) * Math.PI * ((inner + outer) / 2)) / 180 };
}

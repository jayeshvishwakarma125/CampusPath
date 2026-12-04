// Zoom bands, label priority and deterministic greedy collision avoidance. Pure (node-testable).

export type ZoomBand = "A" | "B" | "C" | "D";

export function zoomBand(scale: number): ZoomBand {
  if (scale < 0.35) return "A";
  if (scale < 0.9) return "B";
  if (scale <= 2.5) return "C";
  return "D";
}

export const BAND: Record<ZoomBand, { maxLabels: number; sep: number; font: number; marker: number }> = {
  A: { maxLabels: 12, sep: 28, font: 13, marker: 0 },
  B: { maxLabels: 40, sep: 6, font: 13, marker: 14 },
  C: { maxLabels: 120, sep: 4, font: 14, marker: 16 },
  D: { maxLabels: 120, sep: 4, font: 14, marker: 16 },
};

/** Category weight for label priority (landmark-ness), combined with footprint area. */
export const CATEGORY_WEIGHT: Record<string, number> = {
  academic: 3, civic: 2.6, health: 2.6, sports: 2.2, worship: 2.2, hostel: 1.6, food: 1.2, shop: 1.1, uncategorised: 0.8,
};

export function labelPriority(category: string | null, areaM2: number): number {
  const w = category ? CATEGORY_WEIGHT[category] ?? 0.8 : 0.7;
  return w * (1 + Math.log1p(Math.max(0, areaM2) / 50));
}

export interface LabelCandidate {
  id: string;
  /** Screen box of the label text. */
  x0: number; y0: number; x1: number; y1: number;
  priority: number;
  /** Always placed (selected place, route ends); still blocks others. */
  force?: boolean;
}

/**
 * Greedy placement: forced labels first, then by priority (desc) with id as a stable tie-break. A label is kept if
 * its box, padded by `sep / 2` on every side, overlaps no kept box and lies inside the viewport. Deterministic.
 */
export function placeLabels(cands: LabelCandidate[], opts: { max: number; sep: number; width: number; height: number; blocked?: { x0: number; y0: number; x1: number; y1: number }[] }): LabelCandidate[] {
  const order = [...cands].sort((a, b) => Number(!!b.force) - Number(!!a.force) || b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const kept: LabelCandidate[] = [];
  const h = opts.sep / 2;
  const boxes = [...(opts.blocked ?? [])];
  for (const c of order) {
    if (kept.length >= opts.max && !c.force) break;
    if (!c.force && (c.x0 < 0 || c.y0 < 0 || c.x1 > opts.width || c.y1 > opts.height)) continue;
    const b = { x0: c.x0 - h, y0: c.y0 - h, x1: c.x1 + h, y1: c.y1 + h };
    if (!c.force && boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)) continue;
    boxes.push(b);
    kept.push(c);
  }
  return kept;
}

/** Counts per category; their sum must equal the number of locations. */
export function categoryCounts(locations: { category: string }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of locations) m.set(l.category, (m.get(l.category) ?? 0) + 1);
  return m;
}

/**
 * Scale-bar length drawn between 80 and 140 px. The brief's 50/100/200/500 m leave gaps (e.g. 0.7–0.8 px/m:
 * 100 m = 75 px, 200 m = 150 px), so 15/30/75/150/300/700 m fill them and 10/20/1000 m cover the zoom extremes (every scale 0.08–12 px/m fits).
 */
export const SCALE_BAR_LENGTHS = [10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 500, 700, 1000];
export function scaleBarLength(scale: number): { m: number; px: number } | null {
  const opts = SCALE_BAR_LENGTHS;
  for (const m of opts) {
    const px = m * scale;
    if (px >= 80 && px <= 140) return { m, px };
  }
  // fall back to the option closest to the band
  let best = opts[0], bd = Infinity;
  for (const m of opts) {
    const px = m * scale, d = px < 80 ? 80 - px : px > 140 ? px - 140 : 0;
    if (d < bd) { bd = d; best = m; }
  }
  return { m: best, px: best * scale };
}

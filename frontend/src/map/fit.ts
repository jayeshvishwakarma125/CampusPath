// fitBounds: frame world bounds in the part of the viewport not covered by UI. Pure (node-testable).
// Occluders are DOM rectangles in viewport coordinates. Each one that overlaps the free area is cut away from one
// side (left / right / top / bottom); every combination is tried and the one that allows the largest scale wins
// (ties: larger free area, then the earlier combination). With ≤ 7 occluders this is ≤ 4^7 cheap evaluations.

export interface Rect { x0: number; y0: number; x1: number; y1: number }
export interface FitCamera { cx: number; cz: number; scale: number }
export interface FitResult { camera: FitCamera; free: Rect; fill: number }

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

export function freeRect(viewport: { width: number; height: number }, occluders: Rect[], bw: number, bh: number, pad = 24): Rect {
  const occ = occluders.filter((o) => o.x1 > o.x0 && o.y1 > o.y0);
  let best: { r: Rect; s: number; area: number } | null = null;
  const n = occ.length;
  const total = Math.pow(4, Math.min(n, 7));
  for (let code = 0; code < total; code++) {
    let r: Rect = { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height };
    let c = code;
    for (let i = 0; i < n; i++) {
      const o = occ[i];
      const side = i < 7 ? c % 4 : bestSide(r, o);
      if (i < 7) c = Math.floor(c / 4);
      if (!overlaps(r, o)) continue;
      if (side === 0) r = { ...r, x0: Math.max(r.x0, o.x1) };
      else if (side === 1) r = { ...r, x1: Math.min(r.x1, o.x0) };
      else if (side === 2) r = { ...r, y0: Math.max(r.y0, o.y1) };
      else r = { ...r, y1: Math.min(r.y1, o.y0) };
    }
    const w = r.x1 - r.x0 - 2 * pad, h = r.y1 - r.y0 - 2 * pad;
    if (w < 40 || h < 40) continue;
    const s = Math.min(w / Math.max(bw, 1e-6), h / Math.max(bh, 1e-6));
    const area = w * h;
    if (!best || s > best.s + 1e-9 || (Math.abs(s - best.s) <= 1e-9 && area > best.area)) best = { r, s, area };
  }
  return best?.r ?? { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height };
}

function bestSide(r: Rect, o: Rect): number {
  const cuts = [o.x1 - r.x0, r.x1 - o.x0, o.y1 - r.y0, r.y1 - o.y0];
  return cuts.indexOf(Math.min(...cuts));
}

/**
 * Camera that fits `bounds` [x0, z0, x1, z1] (world metres) inside the free rectangle with `pad` px padding.
 * `minScale`/`maxScale` clamp the result. `fill` = fraction of the free rectangle (limiting axis) the bounds span.
 */
export function fitBounds(
  bounds: [number, number, number, number],
  viewport: { width: number; height: number },
  occluders: Rect[] = [],
  opts: { pad?: number; minScale?: number; maxScale?: number } = {},
): FitResult {
  const pad = opts.pad ?? 24;
  const bw = Math.max(bounds[2] - bounds[0], 1), bh = Math.max(bounds[3] - bounds[1], 1);
  const free = freeRect(viewport, occluders, bw, bh, pad);
  const w = free.x1 - free.x0 - 2 * pad, h = free.y1 - free.y0 - 2 * pad;
  let scale = Math.min(w / bw, h / bh);
  scale = Math.max(opts.minScale ?? 0, Math.min(opts.maxScale ?? Infinity, scale));
  // camera centre is the world point at the viewport centre; place the bounds centre at the free-rect centre
  const fx = (free.x0 + free.x1) / 2, fz = (free.y0 + free.y1) / 2;
  const cx = (bounds[0] + bounds[2]) / 2 - (fx - viewport.width / 2) / scale;
  const cz = (bounds[1] + bounds[3]) / 2 - (fz - viewport.height / 2) / scale;
  const fill = Math.max((bw * scale) / (free.x1 - free.x0), (bh * scale) / (free.y1 - free.y0));
  return { camera: { cx, cz, scale }, free, fill };
}

// Cubic-bezier evaluator with the same curves as the CSS tokens. Pure (node-testable).

export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x, d = dx(t);
      if (Math.abs(e) < 1e-7 || Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    // bisection fallback keeps it monotonic if Newton overshoots
    if (Math.abs(sx(t) - x) > 1e-5) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 40; i++) {
        t = (lo + hi) / 2;
        if (sx(t) < x) lo = t;
        else hi = t;
      }
    }
    return sy(Math.max(0, Math.min(1, t)));
  };
}

export const easeSettle = bezier(0.2, 0.8, 0.2, 1);
export const easeTravel = bezier(0.7, 0, 0.2, 1);

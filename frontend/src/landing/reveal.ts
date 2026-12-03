// Opening reveal timing. This is a GEOMETRIC reveal, not an algorithm run: each road vertex and
// building starts at a time proportional to its straight-line distance from the origin (the PK Kelkar
// Library anchor). The engine cannot trace Dijkstra/A* without a destination (see docs/ui_redesign_notes.md, S1).

export const REVEAL_SECONDS = 3.5;
export const RISE_SECONDS = 0.7;
export const CTA_LIVE_SECONDS = 0.6;

/** Start time (s) for each point given as flat [x0, z0, x1, z1, ...], linear in distance from `origin`. */
export function revealTimes(flat: ArrayLike<number>, origin: [number, number], maxDistance: number, seconds = REVEAL_SECONDS): Float32Array {
  const n = Math.floor(flat.length / 2);
  const out = new Float32Array(n);
  const md = Math.max(maxDistance, 1e-6);
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(flat[2 * i] - origin[0], flat[2 * i + 1] - origin[1]);
    out[i] = Math.min(1, d / md) * seconds;
  }
  return out;
}

/** Largest distance from origin to any corner of the bounds (so the wave reaches every corner at `seconds`). */
export function maxCornerDistance(bounds: [number, number, number, number], origin: [number, number]): number {
  const [x0, z0, x1, z1] = bounds;
  return Math.max(
    Math.hypot(x0 - origin[0], z0 - origin[1]), Math.hypot(x1 - origin[0], z0 - origin[1]),
    Math.hypot(x0 - origin[0], z1 - origin[1]), Math.hypot(x1 - origin[0], z1 - origin[1]),
  );
}

/** Rise fraction (0..1, ease-out cubic) of a building that starts at `start` seconds. */
export function riseAt(now: number, start: number, rise = RISE_SECONDS): number {
  const t = Math.max(0, Math.min(1, (now - start) / rise));
  return 1 - Math.pow(1 - t, 3);
}

/** Total length of the reveal, including the last building's rise. */
export const REVEAL_TOTAL = REVEAL_SECONDS + RISE_SECONDS;

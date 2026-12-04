// Road hierarchy from real `road_type` values (R0 inventory) and real `road_name` lengths. Pure (node-testable).
//
// The data names no trunk/secondary/tertiary edge, so "named major vehicular roads" is derived as:
//   tier 1 = the major vehicular types, plus every vehicular edge that belongs to a connected run of same-named
//            vehicular edges (sharing end points in /api/map) at least NAMED_MAJOR_MIN_M long. In this data that
//            adds 6th Avenue (3.0 km), IIT Kanpur Main Road (1.75 km) and 4th Avenue (1.6 km), each one connected run.
//   (R2 audit: R1 summed lengths per name; the connected-run rule gives the identical 389 tier-1 edges here, but it
//   cannot promote a name whose pieces are scattered short roads.)
//   tier 2 = all other vehicular types; tier 3 = footway, cycleway, path; steps and corridor keep their own styles.

export type RoadTier = 1 | 2 | 3 | "steps" | "corridor";

export const MAJOR_TYPES = new Set(["trunk", "trunk_link", "secondary", "tertiary"]);
export const VEHICULAR_TYPES = new Set(["residential", "unclassified", "service", "living_street", "track"]);
export const PATH_TYPES = new Set(["footway", "cycleway", "path"]);
export const NAMED_MAJOR_MIN_M = 1000;

/** `connectedNamedM`: length of the connected same-name vehicular run this edge belongs to (0 when unnamed). */
export function roadTier(type: string, name: string | null, connectedNamedM: number): RoadTier {
  if (type === "steps") return "steps";
  if (type === "corridor") return "corridor";
  if (MAJOR_TYPES.has(type)) return 1;
  if (PATH_TYPES.has(type)) return 3;
  if (name && connectedNamedM >= NAMED_MAJOR_MIN_M) return 1;
  return 2; // vehicular (and any unforeseen type) → tier 2, never promoted without data
}

/** Widths in map metres → screen px, clamped (R1 table). */
export const ROAD_WIDTH: Record<1 | 2 | 3, { m: number; min: number; max: number }> = {
  1: { m: 7, min: 2.5, max: 12 },
  2: { m: 4.5, min: 1.6, max: 8 },
  3: { m: 2, min: 1, max: 3.5 },
};

export function roadWidthPx(tier: 1 | 2 | 3, scale: number): number {
  const w = ROAD_WIDTH[tier];
  return Math.max(w.min, Math.min(w.max, w.m * scale));
}

/** Casing width: tier 1/2 fill + 2 px, tier 3 fill + 1 px. */
export const casingPx = (tier: 1 | 2 | 3, scale: number) => roadWidthPx(tier, scale) + (tier === 3 ? 1 : 2);

/** Sum of edge lengths per road name (metres); kept for the audit test (not used for tiers). */
export function namedLengths(edges: { name: string | null; length: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of edges) if (e.name) m.set(e.name, (m.get(e.name) ?? 0) + e.length);
  return m;
}

export interface TierEdge { x1: number; z1: number; x2: number; z2: number; type: string; name: string | null }

/**
 * Per edge: total length of the connected run of vehicular edges with the same name that contains it (union–find
 * over shared end points, rounded to 0.1 m as in the data). Footways/cycleways/paths, steps and corridors are not
 * vehicular and get 0, as do unnamed edges. Deterministic: depends only on the edge list.
 */
export function connectedNamedLengths(edges: TierEdge[]): Float64Array {
  const out = new Float64Array(edges.length);
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let x = a;
    while (x !== r) { const n = parent.get(x)!; parent.set(x, r); x = n; }
    return r;
  };
  const key = (name: string, x: number, z: number) => `${name}|${Math.round(x * 10)}|${Math.round(z * 10)}`;
  const veh = (e: TierEdge) => !!e.name && !PATH_TYPES.has(e.type) && e.type !== "steps" && e.type !== "corridor";
  for (const e of edges) {
    if (!veh(e)) continue;
    const a = key(e.name!, e.x1, e.z1), b = key(e.name!, e.x2, e.z2);
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const total = new Map<string, number>();
  edges.forEach((e) => {
    if (!veh(e)) return;
    const r = find(key(e.name!, e.x1, e.z1));
    total.set(r, (total.get(r) ?? 0) + Math.hypot(e.x2 - e.x1, e.z2 - e.z1));
  });
  edges.forEach((e, i) => { if (veh(e)) out[i] = total.get(find(key(e.name!, e.x1, e.z1)))!; });
  return out;
}

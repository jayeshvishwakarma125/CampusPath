// Road hierarchy from real `road_type` values (R0 inventory) and real `road_name` lengths. Pure (node-testable).
//
// The data names no trunk/secondary/tertiary edge, so "named major vehicular roads" is derived as:
//   tier 1 = the major vehicular types, plus every vehicular edge of a named road whose total named length
//            (sum of its edges in /api/map) is at least NAMED_MAJOR_MIN_M. In this data that adds
//            6th Avenue (3.0 km), IIT Kanpur Main Road (1.75 km) and 4th Avenue (1.6 km).
//   tier 2 = all other vehicular types; tier 3 = footway, cycleway, path; steps and corridor keep their own styles.

export type RoadTier = 1 | 2 | 3 | "steps" | "corridor";

export const MAJOR_TYPES = new Set(["trunk", "trunk_link", "secondary", "tertiary"]);
export const VEHICULAR_TYPES = new Set(["residential", "unclassified", "service", "living_street", "track"]);
export const PATH_TYPES = new Set(["footway", "cycleway", "path"]);
export const NAMED_MAJOR_MIN_M = 1000;

export function roadTier(type: string, name: string | null, namedLengthM: (name: string) => number): RoadTier {
  if (type === "steps") return "steps";
  if (type === "corridor") return "corridor";
  if (MAJOR_TYPES.has(type)) return 1;
  if (PATH_TYPES.has(type)) return 3;
  if (name && namedLengthM(name) >= NAMED_MAJOR_MIN_M) return 1;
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

/** Sum of edge lengths per road name (metres). */
export function namedLengths(edges: { name: string | null; length: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of edges) if (e.name) m.set(e.name, (m.get(e.name) ?? 0) + e.length);
  return m;
}

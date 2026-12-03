// landing_scene.json model and helpers. Pure (node-testable).
// Heights: only buildings with a floor count recorded in campus.json (S2) are floors-based; every other
// building is a neutral block of one fixed, explicitly approximate height. The vertical scale is stylised.

export interface SceneBuilding {
  i: number;
  origin: "campus_json" | "runtime_added";
  name: string | null;
  loc: string | null;
  floors: number | null;
  heightKnown: boolean;
  rings: number[][];
}

export interface SceneFile {
  version: number;
  bounds: [number, number, number, number];
  stats: { buildings: number; height_known: number; height_unknown: number; ring_mismatch: number; not_from_campus_json: number };
  buildings: SceneBuilding[];
}

/** Stylised storey height in scene metres (≈3.5 m per floor, exaggerated ×1.6 for legibility from above). */
export const STOREY_M = 3.5 * 1.6;
/** Neutral approximate height for buildings without a recorded floor count. */
export const UNKNOWN_HEIGHT_M = 4.5;

export function heightOf(b: Pick<SceneBuilding, "floors" | "heightKnown">): number {
  return b.heightKnown && b.floors ? b.floors * STOREY_M : UNKNOWN_HEIGHT_M;
}

export function heightSplit(buildings: Pick<SceneBuilding, "heightKnown">[]) {
  let known = 0, unknown = 0;
  for (const b of buildings) b.heightKnown ? known++ : unknown++;
  return { known, unknown };
}

export const CATEGORY_ORDER = ["academic", "hostel", "food", "shop", "sports", "civic", "worship", "health"] as const;

/** Category index per building via building.loc → location.category; -1 when the building has no location. */
export function buildingCategories(buildings: Pick<SceneBuilding, "loc">[], locations: { id: string; category: string }[]): Int8Array {
  const cat = new Map(locations.map((l) => [l.id, l.category]));
  const out = new Int8Array(buildings.length).fill(-1);
  buildings.forEach((b, k) => {
    const c = b.loc ? cat.get(b.loc) : undefined;
    const idx = c ? (CATEGORY_ORDER as readonly string[]).indexOf(c) : -1;
    out[k] = idx;
  });
  return out;
}

/** Vertex-average centroid of the outer ring. */
export function centroid(b: Pick<SceneBuilding, "rings">): [number, number] {
  const r = b.rings[0] ?? [];
  let x = 0, z = 0;
  const n = Math.max(1, r.length / 2);
  for (let i = 0; i < r.length; i += 2) {
    x += r[i];
    z += r[i + 1];
  }
  return [x / n, z / n];
}

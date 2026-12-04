// Indexes the /api/map payload for drawing and hit-testing. No routing or graph logic lives here:
// it only stores geometry the server sent and answers "what is under the cursor".
import type { EdgeId, LocationSummary, MapGeometry, NodeId, Point } from "../api";
import { connectedNamedLengths, roadTier } from "./roads.ts";

export type RoadClass = "major" | "minor" | "foot";

const MAJOR = new Set(["trunk", "trunk_link", "secondary", "tertiary"]);
const FOOT = new Set(["footway", "path", "cycleway", "steps", "corridor"]);
export const roadClass = (t: string): RoadClass => (MAJOR.has(t) ? "major" : FOOT.has(t) ? "foot" : "minor");

export const GREEN = (t: string) => t === "park" || t === "wood" || t.startsWith("pitch") || t === "sports" || t === "track";

/** Uniform grid over world coordinates holding integer ids. */
class Grid {
  cells = new Map<number, number[]>();
  readonly cell: number;
  constructor(cell: number) {
    this.cell = cell;
  }
  private key(ix: number, iz: number) {
    return (ix + 4096) * 8192 + (iz + 4096);
  }
  insertBox(id: number, x0: number, z0: number, x1: number, z1: number) {
    const c = this.cell;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++)
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = this.key(ix, iz);
        const arr = this.cells.get(k);
        if (arr) arr.push(id);
        else this.cells.set(k, [id]);
      }
  }
  query(x0: number, z0: number, x1: number, z1: number, out: Set<number>) {
    const c = this.cell;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++)
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const arr = this.cells.get(this.key(ix, iz));
        if (arr) for (const id of arr) out.add(id);
      }
    return out;
  }
}

function ringPath(p: Path2D, ring: number[]) {
  if (ring.length < 6) return;
  p.moveTo(ring[0], ring[1]);
  for (let i = 2; i < ring.length; i += 2) p.lineTo(ring[i], ring[i + 1]);
  p.closePath();
}

function pointInRing(x: number, z: number, ring: number[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], zi = ring[i + 1], xj = ring[j], zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment(px: number, pz: number, x1: number, z1: number, x2: number, z2: number) {
  const dx = x2 - x1, dz = z2 - z1;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((px - x1) * dx + (pz - z1) * dz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = x1 + t * dx - px, qz = z1 + t * dz - pz;
  return Math.sqrt(qx * qx + qz * qz);
}

/** Node ids are n_<round(x*10)>_<round(z*10)> (contract), so the id itself carries the position to 0.05 m. */
export function nodePosition(id: NodeId): Point | null {
  const m = /^n_(-?\d+)_(-?\d+)$/.exec(id);
  return m ? [Number(m[1]) / 10, Number(m[2]) / 10] : null;
}

export interface BuildingInfo {
  name: string | null;
  locationId: string | null;
  path: Path2D;
  rings: number[][];
  bbox: [number, number, number, number];
  centroid: Point;
  area: number;
}

export class World {
  readonly bounds: [number, number, number, number];
  readonly edgeIds: EdgeId[];
  readonly edgeIndex = new Map<EdgeId, number>();
  /** x1,z1,x2,z2 per edge (x1,z1 is the edge's stored "from" end). */
  readonly edgeXY: Float64Array;
  readonly edgeType: string[];
  readonly edgeName: (string | null)[];
  readonly edgeDefaultBlocked: Uint8Array;
  readonly edgePathway: Int32Array;
  readonly pathways: MapGeometry["pathways"];
  readonly pathwayIndex = new Map<string, number>();
  readonly roadLayers: Record<RoadClass, Path2D>;
  readonly closedLayer: Path2D;
  readonly stepsLayer: Path2D;
  readonly greenLayer = new Path2D();
  readonly waterLayer = new Path2D();
  readonly otherAreaLayer = new Path2D();
  readonly buildingLayer = new Path2D();
  /** R1 road hierarchy (default-blocked edges excluded; they live in closedLayer). */
  readonly tierLayers = { t1: new Path2D(), t2: new Path2D(), t3: new Path2D(), steps: new Path2D(), corridor: new Path2D() };
  readonly edgeTier: (1 | 2 | 3 | "steps" | "corridor")[] = [];
  /** Tier-1 named roads: name → chord [x1, z1, x2, z2] of its longest straight pathway (along-road labels). */
  readonly tier1Names = new Map<string, [number, number, number, number]>();
  /** Bounds of building rings and location anchors (no roads, no outskirts); anchors added by includeAnchors(). */
  coreBounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  readonly buildings: BuildingInfo[] = [];
  readonly buildingByLocation = new Map<string, number>();
  private edgeGrid = new Grid(40);
  private buildingGrid = new Grid(60);

  readonly geo: MapGeometry;
  constructor(geo: MapGeometry) {
    this.geo = geo;
    this.bounds = geo.bounds;
    const n = geo.edges.length;
    this.edgeIds = new Array(n);
    this.edgeXY = new Float64Array(n * 4);
    this.edgeType = new Array(n);
    this.edgeName = new Array(n);
    this.edgeDefaultBlocked = new Uint8Array(n);
    this.edgePathway = new Int32Array(n).fill(-1);
    this.roadLayers = { major: new Path2D(), minor: new Path2D(), foot: new Path2D() };
    this.closedLayer = new Path2D();
    this.stepsLayer = new Path2D();
    geo.edges.forEach((e, i) => {
      const [id, x1, z1, x2, z2, type, name, blocked] = e;
      this.edgeIds[i] = id;
      this.edgeIndex.set(id, i);
      this.edgeXY.set([x1, z1, x2, z2], i * 4);
      this.edgeType[i] = type;
      this.edgeName[i] = name;
      this.edgeDefaultBlocked[i] = blocked ? 1 : 0;
      const layer = blocked ? this.closedLayer : this.roadLayers[roadClass(type)];
      layer.moveTo(x1, z1);
      layer.lineTo(x2, z2);
      if (type === "steps" && !blocked) {
        this.stepsLayer.moveTo(x1, z1);
        this.stepsLayer.lineTo(x2, z2);
      }
      this.edgeGrid.insertBox(i, Math.min(x1, x2), Math.min(z1, z2), Math.max(x1, x2), Math.max(z1, z2));
    });
    // road hierarchy from real road_type values + connected named runs (see roads.ts); the Lab uses the same edgeTier
    const runs = connectedNamedLengths(geo.edges.map((e) => ({ x1: e[1], z1: e[2], x2: e[3], z2: e[4], type: e[5], name: e[6] })));
    const longest = new Map<string, number>();
    geo.edges.forEach((e, i) => {
      const tier = roadTier(e[5], e[6], runs[i]);
      this.edgeTier[i] = tier;
      if (e[7]) return;
      const layer = tier === 1 ? this.tierLayers.t1 : tier === 2 ? this.tierLayers.t2 : tier === 3 ? this.tierLayers.t3 : tier === "steps" ? this.tierLayers.steps : this.tierLayers.corridor;
      layer.moveTo(e[1], e[2]);
      layer.lineTo(e[3], e[4]);
      if (tier === 1 && e[6]) longest.set(e[6], -1);
    });
    // longest straight run of each tier-1 name: pathways (edge chains between junctions) whose chord ≥ 95% of length
    const byId = new Map(geo.edges.map((e) => [e[0], e]));
    const bestLen = new Map<string, number>();
    for (const pw of geo.pathways) {
      if (!pw.name || !longest.has(pw.name) || !pw.edge_ids.length) continue;
      const first = byId.get(pw.edge_ids[0]), last = byId.get(pw.edge_ids[pw.edge_ids.length - 1]);
      if (!first || !last) continue;
      // orient: the chain may start at either end of its first edge
      const ends: [number, number, number, number][] = [
        [first[1], first[2], last[3], last[4]], [first[3], first[4], last[1], last[2]], [first[1], first[2], last[1], last[2]], [first[3], first[4], last[3], last[4]],
      ];
      const chord = ends.reduce((a, c) => (Math.hypot(c[2] - c[0], c[3] - c[1]) > Math.hypot(a[2] - a[0], a[3] - a[1]) ? c : a));
      const cl = Math.hypot(chord[2] - chord[0], chord[3] - chord[1]);
      if (cl < 0.95 * pw.length_m) continue;
      if (cl > (bestLen.get(pw.name) ?? 0)) { bestLen.set(pw.name, cl); this.tier1Names.set(pw.name, chord); }
    }
    this.pathways = geo.pathways;
    geo.pathways.forEach((p, pi) => {
      this.pathwayIndex.set(p.id, pi);
      for (const eid of p.edge_ids) {
        const ei = this.edgeIndex.get(eid);
        if (ei !== undefined) this.edgePathway[ei] = pi;
      }
    });
    for (const a of geo.areas) {
      const layer = a.type === "water" ? this.waterLayer : GREEN(a.type) ? this.greenLayer : this.otherAreaLayer;
      for (const r of a.rings) ringPath(layer, r);
    }
    geo.buildings.forEach((b) => {
      const path = new Path2D();
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const r of b.rings) {
        ringPath(path, r);
        ringPath(this.buildingLayer, r);
        for (let i = 0; i < r.length; i += 2) {
          x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]);
          z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
        }
      }
      if (!isFinite(x0)) return;
      const cb = this.coreBounds;
      this.coreBounds = [Math.min(cb[0], x0), Math.min(cb[1], z0), Math.max(cb[2], x1), Math.max(cb[3], z1)];
      const outer = b.rings[0] ?? [];
      let cx = 0, cz = 0, area = 0;
      for (let i = 0; i < outer.length; i += 2) {
        cx += outer[i];
        cz += outer[i + 1];
        const j = (i + 2) % outer.length;
        area += outer[i] * outer[j + 1] - outer[j] * outer[i + 1];
      }
      const cnt = Math.max(1, outer.length / 2);
      const idx = this.buildings.length;
      this.buildings.push({
        name: b.name, locationId: b.location_id, path, rings: b.rings,
        bbox: [x0, z0, x1, z1], centroid: [cx / cnt, cz / cnt], area: Math.abs(area) / 2,
      });
      if (b.location_id) this.buildingByLocation.set(b.location_id, idx);
      this.buildingGrid.insertBox(idx, x0, z0, x1, z1);
    });
  }

  /** Extend the core bounds with location anchors (called once locations are known). */
  includeAnchors(anchors: Point[]) {
    let [x0, z0, x1, z1] = this.coreBounds;
    for (const [x, z] of anchors) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    this.coreBounds = [x0, z0, x1, z1];
  }

  edgeCoords(id: EdgeId): [number, number, number, number] | null {
    const i = this.edgeIndex.get(id);
    if (i === undefined) return null;
    const o = i * 4;
    return [this.edgeXY[o], this.edgeXY[o + 1], this.edgeXY[o + 2], this.edgeXY[o + 3]];
  }

  /** Point at parameter t (0 = stored from-end) on an edge, for drawing partial segments. */
  pointOnEdge(id: EdgeId, t: number): Point | null {
    const c = this.edgeCoords(id);
    if (!c) return null;
    return [c[0] + (c[2] - c[0]) * t, c[1] + (c[3] - c[1]) * t];
  }

  buildingAt(x: number, z: number): number {
    const cand = this.buildingGrid.query(x, z, x, z, new Set());
    let best = -1, bestArea = Infinity;
    for (const i of cand) {
      const b = this.buildings[i];
      if (x < b.bbox[0] || x > b.bbox[2] || z < b.bbox[1] || z > b.bbox[3]) continue;
      if (!pointInRing(x, z, b.rings[0])) continue;
      let inHole = false;
      for (let r = 1; r < b.rings.length; r++) if (pointInRing(x, z, b.rings[r])) inHole = true;
      if (!inHole && b.area < bestArea) { best = i; bestArea = b.area; }
    }
    return best;
  }

  /** Nearest edge within `radius` metres, optionally skipping default-blocked ones. */
  nearestEdge(x: number, z: number, radius: number, skipBlocked: boolean): number {
    const cand = this.edgeGrid.query(x - radius, z - radius, x + radius, z + radius, new Set());
    let best = -1, bestD = radius;
    for (const i of cand) {
      if (skipBlocked && this.edgeDefaultBlocked[i]) continue;
      const o = i * 4;
      const d = distToSegment(x, z, this.edgeXY[o], this.edgeXY[o + 1], this.edgeXY[o + 2], this.edgeXY[o + 3]);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  pathwayPath(pi: number): Path2D {
    const p = new Path2D();
    for (const eid of this.pathways[pi].edge_ids) {
      const c = this.edgeCoords(eid);
      if (!c) continue;
      p.moveTo(c[0], c[1]);
      p.lineTo(c[2], c[3]);
    }
    return p;
  }
}

/** Straight-line (as-the-crow-flies) distance between two anchors; used only for "nearby" lists. */
export const straightLine = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const CATEGORY_COLORS: Record<string, string> = {
  academic: "#5B72F2",
  hostel: "#E59A5B",
  food: "#E5C14C",
  shop: "#D46FB0",
  sports: "#4FC2A8",
  worship: "#B48CF2",
  health: "#EF6461",
  civic: "#8FA3B8",
  uncategorised: "#9AA0AE",
};

export const CATEGORY_LABELS: Record<string, string> = {
  academic: "Academic",
  hostel: "Hostels",
  food: "Food",
  shop: "Shops",
  sports: "Sports",
  worship: "Worship",
  health: "Health",
  civic: "Civic",
  uncategorised: "Other",
};

export function locationLabel(l: LocationSummary) {
  return l.name;
}

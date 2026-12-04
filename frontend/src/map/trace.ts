// Turns the engine's event list into typed-array timelines so any playback position can be drawn
// without replaying. Nothing here is computed beyond what the events state: it only records *when*
// (at which event index) each node/edge changed state.
import type { NodeId, Point, TraceAlgorithm, TraceResponse } from "../api";
import { nodePosition } from "./world.ts";

/** The only part of World the decoder needs (edge id → index), so tests can pass a plain map. */
export interface EdgeIndexSource { edgeIndex: Map<string, number> }

const NEVER = 0x7fffffff;

export class TraceModel {
  readonly algorithm: TraceAlgorithm;
  readonly length: number;
  readonly nodeCount: number;
  readonly nodeX: Float32Array;
  readonly nodeZ: Float32Array;
  /** First event index at which the node entered the frontier (push). */
  readonly pushAt: Int32Array;
  /** Event index at which the node was finalised (settle / BFS-DFS pop / comp label). */
  readonly doneAt: Int32Array;
  /** Colour key: BFS hop depth, DFS discovery index, component ordinal. -1 when none. */
  readonly colorKey: Int32Array;
  /** Per examined edge event: world edge index and event index. */
  readonly examEdge: Int32Array;
  readonly examAt: Int32Array;
  /** Node index made current by event k (pop/settle/comp), or -1. */
  readonly currentAt: Int32Array;
  /** BFS level reached at event k. */
  readonly levelAt: Int32Array;
  readonly pathAt: number;
  readonly pathPoints: Point[];
  readonly componentIds: string[] = [];
  readonly maxColorKey: number;
  readonly unknownEdges: number;
  readonly response: TraceResponse;
  // ---- visual states (derived from the same events; Lab rendering only) ----
  /** Rank of each node in finalisation order (0 = first), -1 if never finalised. */
  readonly settleRank: Int32Array;
  readonly doneCount: number;
  /** DFS: the node whose examine discovered this node before it was settled (-1 for the start). */
  readonly dfsParent: Int32Array;
  /** DFS backtrack marks: node the traversal returned to, and the event index of the settle that shows it. */
  readonly backtrackNode: Int32Array;
  readonly backtrackAt: Int32Array;
  /** Components: node count per component id (from the comp events). */
  readonly componentCounts = new Map<string, number>();
  /** Node id → node index. */
  readonly nodeIndex: Map<NodeId, number>;
  /** Per examine event: index of its "from" node (colour key of the examined edge). */
  readonly examFrom: Int32Array;
  /**
   * Per node: world edge index of the edge that finalised it (-1 when none): Dijkstra / A* the last relaxing edge
   * before its settle, BFS the examined edge before its first enqueue, DFS the examined edge before the push that
   * was settled. These are real graph edges named by the events themselves.
   */
  readonly treeEdge: Int32Array;
  /** Node indices of finalised nodes in order of their finalising event. */
  readonly doneOrder: Int32Array;
  /** Component with the most nodes (the "main" one). */
  mainComponent: string | null = null;

  constructor(response: TraceResponse, world: EdgeIndexSource) {
    this.response = response;
    const ev = response.events;
    this.algorithm = response.algorithm;
    this.length = ev.length;
    const index = new Map<NodeId, number>();
    this.nodeIndex = index;
    const xs: number[] = [], zs: number[] = [];
    const nodeIdx = (id: NodeId) => {
      let i = index.get(id);
      if (i === undefined) {
        const p = nodePosition(id) ?? [NaN, NaN];
        i = xs.length;
        index.set(id, i);
        xs.push(p[0]);
        zs.push(p[1]);
      }
      return i;
    };
    // first pass: register nodes
    for (const e of ev) {
      switch (e[0]) {
        case "push": case "pop": case "settle": case "reach": nodeIdx(e[1]); break;
        case "examine": nodeIdx(e[2]); nodeIdx(e[3]); break;
        case "relax": nodeIdx(e[2]); break;
        case "comp": nodeIdx(e[2]); break;
        case "path": e[1].forEach(nodeIdx); break;
      }
    }
    const n = xs.length;
    this.nodeCount = n;
    this.nodeX = Float32Array.from(xs);
    this.nodeZ = Float32Array.from(zs);
    this.pushAt = new Int32Array(n).fill(NEVER);
    this.doneAt = new Int32Array(n).fill(NEVER);
    this.colorKey = new Int32Array(n).fill(-1);
    this.currentAt = new Int32Array(ev.length).fill(-1);
    this.levelAt = new Int32Array(ev.length);
    const exE: number[] = [], exT: number[] = [], exF: number[] = [];
    const treeEdge = new Int32Array(n).fill(-1), lastRelax = new Int32Array(n).fill(-1), pushEdge = new Int32Array(n).fill(-1);
    let lastExEdge = -1;
    const dfsParent = new Int32Array(n).fill(-1), pushParent = new Int32Array(n).fill(-1);
    const btN: number[] = [], btK: number[] = [];
    let lastExFrom = -1, prevSettled = -1;
    const compOrd = new Map<string, number>();
    let level = 0, pathAt = NEVER, unknown = 0, maxKey = 0;
    let pathPoints: Point[] = [];
    const alg = this.algorithm;
    const finalOnPop = alg === "bfs";
    ev.forEach((e, k) => {
      switch (e[0]) {
        case "push": {
          const i = index.get(e[1])!;
          if (this.pushAt[i] === NEVER) this.pushAt[i] = k;
          pushParent[i] = lastExFrom;
          if (alg === "bfs" && this.pushAt[i] === k && treeEdge[i] < 0) treeEdge[i] = lastExEdge;
          pushEdge[i] = lastExEdge;
          if (alg === "bfs" || alg === "dfs") {
            if (this.colorKey[i] < 0) this.colorKey[i] = Math.round(e[2]);
          }
          break;
        }
        case "pop": {
          const i = index.get(e[1])!;
          this.currentAt[k] = i;
          if (finalOnPop && this.doneAt[i] === NEVER) this.doneAt[i] = k;
          break;
        }
        case "settle": {
          const i = index.get(e[1])!;
          this.currentAt[k] = i;
          if (this.doneAt[i] === NEVER) {
            this.doneAt[i] = k;
            if (alg === "dijkstra" || alg === "astar") treeEdge[i] = lastRelax[i];
            else if (alg === "dfs") treeEdge[i] = pushEdge[i];
            if (alg === "dfs") {
              const parent = pushParent[i];
              dfsParent[i] = parent;
              // the traversal resumed from an earlier node: a backtrack to `parent`
              if (prevSettled >= 0 && parent >= 0 && parent !== prevSettled) { btN.push(parent); btK.push(k); }
              prevSettled = i;
            }
          }
          if (alg === "dfs") this.colorKey[i] = Math.round(e[2]);
          break;
        }
        case "examine": {
          lastExFrom = index.get(e[2]) ?? -1;
          const ei = world.edgeIndex.get(e[1]);
          lastExEdge = ei ?? -1;
          if (ei === undefined) unknown++;
          else { exE.push(ei); exT.push(k); exF.push(lastExFrom); }
          break;
        }
        case "relax": {
          const ei = world.edgeIndex.get(e[1]);
          const i = index.get(e[2]);
          if (ei !== undefined && i !== undefined) lastRelax[i] = ei;
          break;
        }
        case "level": level = e[1]; break;
        case "comp": {
          const i = index.get(e[2])!;
          let c = compOrd.get(e[1]);
          if (c === undefined) {
            c = compOrd.size;
            compOrd.set(e[1], c);
            this.componentIds.push(e[1]);
          }
          this.colorKey[i] = c;
          this.componentCounts.set(e[1], (this.componentCounts.get(e[1]) ?? 0) + 1);
          this.doneAt[i] = k;
          this.pushAt[i] = k;
          this.currentAt[k] = i;
          break;
        }
        case "path":
          if (pathAt === NEVER) {
            pathAt = k;
            pathPoints = e[1].map((id) => [xs[index.get(id)!], zs[index.get(id)!]] as Point);
          }
          break;
      }
      this.levelAt[k] = level;
    });
    for (let i = 0; i < n; i++) if (this.colorKey[i] > maxKey) maxKey = this.colorKey[i];
    this.maxColorKey = maxKey;
    this.examEdge = Int32Array.from(exE);
    this.examAt = Int32Array.from(exT);
    this.examFrom = Int32Array.from(exF);
    this.treeEdge = treeEdge;
    this.pathAt = pathAt;
    this.pathPoints = pathPoints;
    this.unknownEdges = unknown;
    this.dfsParent = dfsParent;
    this.backtrackNode = Int32Array.from(btN);
    this.backtrackAt = Int32Array.from(btK);
    const order: number[] = [];
    for (let i = 0; i < n; i++) if (this.doneAt[i] !== NEVER) order.push(i);
    order.sort((a, b) => this.doneAt[a] - this.doneAt[b]);
    this.settleRank = new Int32Array(n).fill(-1);
    order.forEach((i, r) => (this.settleRank[i] = r));
    this.doneCount = order.length;
    this.doneOrder = Int32Array.from(order);
    let best = -1;
    for (const [id, c] of this.componentCounts) if (c > best) { best = c; this.mainComponent = id; }
  }

  /** Index of the event that made the current node current (≤ pos − 1), or -1. */
  currentEvent(pos: number): number {
    for (let k = Math.min(pos, this.length) - 1; k >= 0 && k > pos - 5000; k--) if (this.currentAt[k] >= 0) return k;
    return -1;
  }

  /** Most recent current node at or before position `pos` (pos = events applied). */
  currentNode(pos: number): number {
    for (let k = Math.min(pos, this.length) - 1; k >= 0 && k > pos - 5000; k--) {
      if (this.currentAt[k] >= 0) return this.currentAt[k];
    }
    return -1;
  }

  /** Counts at a playback position, derived from the event timeline only. */
  countsAt(pos: number) {
    let done = 0, frontier = 0, examined = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      if (this.doneAt[i] < pos) done++;
      else if (this.pushAt[i] < pos) frontier++;
    }
    // examAt is sorted ascending
    let lo = 0, hi = this.examAt.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.examAt[mid] < pos) lo = mid + 1;
      else hi = mid;
    }
    examined = lo;
    return { done, frontier, examined, level: pos > 0 ? this.levelAt[Math.min(pos, this.length) - 1] : 0 };
  }

  describeEvent(k: number): string {
    const e = this.response.events[k];
    if (!e) return "";
    switch (e[0]) {
      case "push": return `push ${e[1]} (${e[2]})`;
      case "pop": return `pop ${e[1]} (${e[2]})`;
      case "settle": return `settle ${e[1]} (${e[2]})`;
      case "examine": return `examine ${e[1]}`;
      case "relax": return `relax ${e[1]} → ${e[2]} (${e[3]})`;
      case "reach": return `reach ${e[1]}`;
      case "path": return `path (${e[1].length} nodes)`;
      case "level": return `level ${e[1]}`;
      case "comp": return `${e[1]} ← ${e[2]}`;
      case "bridge": return `bridge ${e[1]}`;
    }
  }
}

export { NEVER };

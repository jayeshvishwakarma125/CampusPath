// Pure Algorithm Lab logic (node-testable). Captions, density bins and the compare verdict are generated
// only from real engine events and responses.
import type { AlgorithmEvent, TraceAlgorithm } from "../api/types.ts";

export const DENSITY_TYPES = ["push", "pop", "examine", "relax", "settle"] as const;
export type DensityType = (typeof DENSITY_TYPES)[number];

/** Unit of the number carried by push/pop/settle events for each algorithm (contract: costs in the request cost model). */
export function costUnit(alg: TraceAlgorithm): { label: string; fmt: (v: number) => string } {
  switch (alg) {
    case "bfs": return { label: "hops", fmt: (v) => `${Math.round(v)} hop${Math.round(v) === 1 ? "" : "s"}` };
    case "dfs": return { label: "discovery #", fmt: (v) => `#${Math.round(v)}` };
    default: return { label: "seconds", fmt: (v) => `${v.toFixed(1)} s` };
  }
}

/** One-line caption for an event, built only from the event's type and real values. */
export function caption(e: AlgorithmEvent | undefined, alg: TraceAlgorithm): string {
  if (!e) return "Ready. Press play or step to replay the engine's events.";
  const u = costUnit(alg).fmt;
  switch (e[0]) {
    case "push":
      return alg === "dfs" ? `Push ${e[1]} onto the stack (${u(e[2])}).` : alg === "bfs" ? `Enqueue ${e[1]} at ${u(e[2])}.` : `Push ${e[1]} into the frontier with cost ${u(e[2])}.`;
    case "pop":
      return alg === "bfs" ? `Dequeue ${e[1]} (${u(e[2])}) and visit it.` : alg === "dfs" ? `Pop ${e[1]} from the stack (${u(e[2])}).` : `Pop ${e[1]} from the heap (cost ${u(e[2])}).`;
    case "settle":
      return alg === "dfs" ? `Visit ${e[1]}: discovery ${u(e[2])}.` : `Settle ${e[1]}: its best cost ${u(e[2])} is final.`;
    case "examine":
      return `Examine edge ${e[1]} from ${e[2]} to ${e[3]}.`;
    case "relax":
      return `Relax ${e[1]}: ${e[2]} improves to ${u(e[3])} via ${e[4]}.`;
    case "reach":
      return `Reached the destination node ${e[1]}.`;
    case "path":
      return `Final path: ${e[1].length} node${e[1].length === 1 ? "" : "s"}.`;
    case "level":
      return `BFS level ${e[1]} begins.`;
    case "comp":
      return `Label ${e[2]} as component ${e[1]}.`;
    case "bridge":
      return `Bridge edge ${e[1]}.`;
    default:
      return "";
  }
}

/** Event-type density per bin for the scrubber strip. Component labels ("comp") count as settle. */
export function densityBins(events: AlgorithmEvent[], bins: number): Record<DensityType, Uint32Array> & { max: number } {
  const n = Math.max(1, Math.floor(bins));
  const out = Object.fromEntries(DENSITY_TYPES.map((t) => [t, new Uint32Array(n)])) as Record<DensityType, Uint32Array>;
  const len = events.length;
  let max = 0;
  for (let k = 0; k < len; k++) {
    const t = events[k][0] === "comp" ? "settle" : events[k][0];
    const arr = (out as Record<string, Uint32Array>)[t];
    if (!arr) continue;
    const b = Math.min(n - 1, Math.floor((k * n) / len));
    arr[b]++;
  }
  for (let b = 0; b < n; b++) {
    let s = 0;
    for (const t of DENSITY_TYPES) s += out[t][b];
    if (s > max) max = s;
  }
  return Object.assign(out, { max });
}

export type CompareMode = "step" | "finish";

/** Total steps of a comparison: the longer log in both modes. */
export const compareTotal = (la: number, lb: number) => Math.max(la, lb);

/**
 * Positions of two traces at shared step k. "step": both apply the same number of events (the shorter one stops
 * at its end). "finish": each advances proportionally so both reach their own end at the last step.
 */
export function compareSync(mode: CompareMode, k: number, la: number, lb: number): [number, number] {
  const K = compareTotal(la, lb);
  const kk = Math.max(0, Math.min(K, Math.round(k)));
  if (mode === "step") return [Math.min(kk, la), Math.min(kk, lb)];
  if (K === 0) return [0, 0];
  return [Math.round((kk * la) / K), Math.round((kk * lb) / K)];
}

export interface CompareStats {
  nodes_expanded: number;
  edges_examined: number;
  cost: number | null;
}

/** Verdict line built only from the two responses (no speed-up claims beyond the counts). */
export function compareVerdict(d: CompareStats, a: CompareStats): string {
  const f = (n: number) => n.toLocaleString("en-IN");
  const pct = d.nodes_expanded > 0 ? Math.round((a.nodes_expanded / d.nodes_expanded) * 100) : null;
  const nodes = `A* expanded ${f(a.nodes_expanded)} nodes, Dijkstra ${f(d.nodes_expanded)}${pct !== null ? ` (${pct}%)` : ""}`;
  const edges = `edges examined ${f(a.edges_examined)} vs ${f(d.edges_examined)}`;
  let cost = "";
  if (d.cost !== null && a.cost !== null) cost = Math.abs(d.cost - a.cost) < 1e-6 ? `; equal cost (${d.cost.toFixed(1)} s)` : `; costs differ (${d.cost.toFixed(3)} vs ${a.cost.toFixed(3)} s)`;
  return `${nodes}; ${edges}${cost}.`;
}

// ---- colour ramps (sequential for order/levels; Okabe–Ito categorical for components) ----
const RAMP: [number, number, number][] = [[44, 58, 122], [143, 162, 255], [243, 240, 232]];

/** Sequential ramp: deep blue → academic blue → paper, f in 0..1. */
export function rampColor(f: number): string {
  const x = Math.max(0, Math.min(1, f)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const t = x - i;
  const c = RAMP[i].map((v, j) => Math.round(v + (RAMP[i + 1][j] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Okabe & Ito (2008) colour-blind-safe palette. */
export const OKABE_ITO = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#999999"];
export const componentColor = (ordinal: number, id: string) => (id === "rc0" ? "rgba(243,240,232,0.38)" : OKABE_ITO[ordinal % OKABE_ITO.length]);

export const SPEEDS = [0, 30, 120, 500, 2000, 8000];
export const speedLabel = (s: number) => (s === 0 ? "Step only" : `${s.toLocaleString("en-IN")} ev/s`);

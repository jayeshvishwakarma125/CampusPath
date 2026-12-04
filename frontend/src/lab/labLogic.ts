// Pure Algorithm Lab logic (node-testable). Captions, density, verdicts and difference classes are generated
// only from real engine events and responses; colours are computed (OKLCH), never guessed.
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

/** Optional resolvers that add real road / place names to captions (node id → name, edge id → road name). */
export interface CaptionNames { node?(id: string): string | null; edge?(id: string): string | null }

/** One-line caption for an event, built only from the event's type, its real values and real names. */
export function caption(e: AlgorithmEvent | undefined, alg: TraceAlgorithm, names: CaptionNames = {}): string {
  if (!e) return "Ready. Press play or step to replay the engine's events.";
  const u = costUnit(alg).fmt;
  const n = (id: string) => { const nm = names.node?.(id); return nm ? `${id} (${nm})` : id; };
  const ed = (id: string) => { const nm = names.edge?.(id); return nm ? `${id} (${nm})` : id; };
  switch (e[0]) {
    case "push":
      return alg === "dfs" ? `Push ${n(e[1])} onto the stack (${u(e[2])}).` : alg === "bfs" ? `Enqueue ${n(e[1])} at ${u(e[2])}.` : `Push ${n(e[1])} into the frontier with cost ${u(e[2])}.`;
    case "pop":
      return alg === "bfs" ? `Dequeue ${n(e[1])} (${u(e[2])}) and visit it.` : alg === "dfs" ? `Pop ${n(e[1])} from the stack (${u(e[2])}).` : `Pop ${n(e[1])} from the heap (cost ${u(e[2])}).`;
    case "settle":
      return alg === "dfs" ? `Visit ${n(e[1])}: discovery ${u(e[2])}.` : `Settle ${n(e[1])}: its best cost ${u(e[2])} is final.`;
    case "examine":
      return `Examine edge ${ed(e[1])} from ${e[2]} to ${e[3]}.`;
    case "relax":
      return `Relax ${ed(e[1])}: ${e[2]} improves to ${u(e[3])} via ${e[4]}.`;
    case "reach":
      return `Reached the destination node ${n(e[1])}.`;
    case "path":
      return `Final path: ${e[1].length} node${e[1].length === 1 ? "" : "s"}.`;
    case "level":
      return `BFS level ${e[1]} begins.`;
    case "comp":
      return `Label ${n(e[2])} as component ${e[1]}.`;
    case "bridge":
      return `Bridge edge ${ed(e[1])}.`;
    default:
      return "";
  }
}

/** Event-type counts per bin (all types). Component labels ("comp") count as settle. */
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

export const MAX_DENSITY_BINS = 200;

/**
 * Density strip signal: how many *progress* events fall in each slice of the timeline. Every slice holds the same
 * number of events (the axis is the event index), so plain event counts would draw a solid block; instead each
 * algorithm counts the events that finalise something: Dijkstra / A* / DFS settles, BFS visits (pops) and, for
 * components, labels outside the largest component. At most 200 bins.
 */
export function densitySignal(events: AlgorithmEvent[], alg: TraceAlgorithm, bins: number): { bins: Uint32Array; max: number; label: string } {
  const len = events.length;
  const n = Math.max(1, Math.min(MAX_DENSITY_BINS, Math.floor(bins), len || 1));
  const out = new Uint32Array(n);
  let main: string | null = null;
  if (alg === "components") {
    const c = new Map<string, number>();
    for (const e of events) if (e[0] === "comp") c.set(e[1], (c.get(e[1]) ?? 0) + 1);
    let best = -1;
    for (const [id, v] of c) if (v > best || (v === best && main !== null && id < main)) { best = v; main = id; }
  }
  const counts = (e: AlgorithmEvent) =>
    alg === "bfs" ? e[0] === "pop" : alg === "components" ? e[0] === "comp" && e[1] !== main : e[0] === "settle";
  for (let k = 0; k < len; k++) if (counts(events[k])) out[Math.min(n - 1, Math.floor((k * n) / len))]++;
  let max = 0;
  for (let b = 0; b < n; b++) if (out[b] > max) max = out[b];
  const label = alg === "bfs" ? "nodes visited per slice" : alg === "components" ? "labels outside the main component per slice" : "nodes settled per slice";
  return { bins: out, max, label };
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

// ---- difference view: which edges each algorithm has examined at its current position ----
export const DIFF_D_ONLY = 1, DIFF_A_ONLY = 2, DIFF_SHARED = 3;
/**
 * Per world edge: 1 = examined only by Dijkstra, 2 = only by A*, 3 = by both, 0 = neither, using the first
 * `posD` / `posA` events of each log (examEdge/examAt are the decoded examine events, sorted by event index).
 */
export function diffEdges(edgeCount: number, d: { examEdge: Int32Array; examAt: Int32Array }, posD: number, a: { examEdge: Int32Array; examAt: Int32Array }, posA: number): Uint8Array {
  const out = new Uint8Array(edgeCount);
  for (let i = 0; i < d.examAt.length && d.examAt[i] < posD; i++) out[d.examEdge[i]] |= DIFF_D_ONLY;
  for (let i = 0; i < a.examAt.length && a.examAt[i] < posA; i++) out[a.examEdge[i]] |= DIFF_A_ONLY;
  return out;
}
export function diffCounts(flags: Uint8Array) {
  let dOnly = 0, aOnly = 0, shared = 0;
  for (const f of flags) if (f === 1) dOnly++; else if (f === 2) aOnly++; else if (f === 3) shared++;
  return { dOnly, aOnly, shared };
}

// ---- endpoints: the Lab uses the workspace's own From/To ----
/**
 * Lab endpoints = the workspace's current From/To when both are set; otherwise the last pair that produced a valid
 * workspace route (so Dijkstra / A* still have both ends); otherwise whatever the workspace has. The objects are
 * passed through unchanged, so the Lab's requests carry exactly the workspace's location ids / map points.
 */
export function labEndpoints<E>(ws: { from: E | null; to: E | null }, lastValid: { from: E; to: E } | null): { from: E | null; to: E | null; source: "workspace" | "last-route" } {
  if (ws.from && ws.to) return { from: ws.from, to: ws.to, source: "workspace" };
  if (lastValid) return { from: lastValid.from, to: lastValid.to, source: "last-route" };
  return { from: ws.from, to: ws.to, source: "workspace" };
}

// ---- colour: OKLCH → sRGB ----
const lin2srgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const srgb2lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** OKLCH → linear sRGB (may be out of gamut). */
function oklchLinear(L: number, C: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH → #RRGGBB, reducing chroma (never hue or lightness) until the colour fits sRGB. Returns the chroma used. */
export function oklchHex(L: number, C: number, h: number): { hex: string; chroma: number } {
  let c = C;
  let rgb = oklchLinear(L, c, h);
  while (c > 0 && rgb.some((v) => v < -1e-4 || v > 1 + 1e-4)) {
    c = Math.max(0, c - 0.002);
    rgb = oklchLinear(L, c, h);
  }
  const hex = "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(1, lin2srgb(v))) * 255).toString(16).padStart(2, "0")).join("");
  return { hex, chroma: c };
}

export function hexToRgb(h: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
export function relLuminance(h: string) {
  const [r, g, b] = hexToRgb(h).map(srgb2lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const x = relLuminance(a), y = relLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** CIE L* (D65) of a hex colour. */
export function cieL(h: string) {
  const Y = relLuminance(h);
  return Y > 216 / 24389 ? 116 * Math.cbrt(Y) - 16 : (24389 / 27) * Y;
}
/** OKLab coordinates of a hex colour (for ΔE between ramp stops). */
export function oklab(h: string): [number, number, number] {
  const [r, g, b] = hexToRgb(h).map(srgb2lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Six hues: blue → violet → magenta → red → red-orange → amber. */
export const RAMP_HUES = [262, 300, 335, 15, 40, 75];
export const RAMP_CHROMA = 0.16;
/** Brief: dark L 0.55 → 0.85, light L 0.75 → 0.45. The light start is lowered to the highest L that keeps every
 *  stop ≥ 3:1 on the light map ground (0.75 would be ≈ 1.9:1); see TRACE_RAMP_NOTE. */
export const RAMP_L = { dark: [0.55, 0.85] as [number, number], light: [0.75, 0.45] as [number, number] };

export interface TraceRamp { stops: string[]; L: number[]; chroma: number[] }

/** Builds the six-stop ramp for a theme against its map ground (each stop ≥ 3:1). */
export function buildTraceRamp(theme: "dark" | "light", ground: string): TraceRamp {
  let [l0, l1] = RAMP_L[theme];
  for (let tries = 0; tries < 60; tries++) {
    const L = RAMP_HUES.map((_, i) => l0 + ((l1 - l0) * i) / (RAMP_HUES.length - 1));
    const st = L.map((l, i) => oklchHex(l, RAMP_CHROMA, RAMP_HUES[i]));
    if (st.every((s) => contrast(s.hex, ground) >= 3)) return { stops: st.map((s) => s.hex), L, chroma: st.map((s) => s.chroma) };
    // move the failing end towards more contrast (dark: lighter start; light: darker start), keep the other end
    l0 += theme === "dark" ? 0.01 : -0.01;
  }
  throw new Error("no ramp meets 3:1");
}

/** Interpolated ramp colour (OKLab between stops) at f ∈ [0, 1]. */
export function rampAt(ramp: TraceRamp, f: number): string {
  const x = Math.max(0, Math.min(1, f)) * (ramp.stops.length - 1);
  const i = Math.min(ramp.stops.length - 2, Math.floor(x)), t = x - i;
  const a = oklab(ramp.stops[i]), b = oklab(ramp.stops[i + 1]);
  const [L, A, B] = a.map((v, k) => v + (b[k] - v) * t);
  const C = Math.hypot(A, B), h = (Math.atan2(B, A) * 180) / Math.PI;
  return oklchHex(L, C, (h + 360) % 360).hex;
}

/** Difference view colours (OKLCH, C 0.16): Dijkstra-only amber, shared violet, A*-only blue. */
export function diffColors(theme: "dark" | "light") {
  const L = theme === "dark" ? 0.74 : 0.52;
  return { dOnly: oklchHex(L, 0.16, 75).hex, shared: oklchHex(L, 0.16, 300).hex, aOnly: oklchHex(L, 0.16, 262).hex };
}

/** Okabe & Ito (2008) colour-blind-safe palette (no lime). */
export const OKABE_ITO = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#999999"];
/** Non-main components cycle through Okabe–Ito by their order of appearance; the main component is neutral. */
export const componentColor = (ordinal: number, id: string, mainId = "rc0") => (id === mainId ? "rgba(243,240,232,0.38)" : OKABE_ITO[ordinal % OKABE_ITO.length]);

// ---- playback speed: multiples of 60 events / s ----
export const BASE_RATE = 60;
export const SPEEDS = [1, 4, 16, 64, 256];
export const speedLabel = (m: number) => `${m}×`;
export const defaultSpeed = (reduced: boolean) => (reduced ? 1 : 16);
export const stepSpeed = (m: number, dir: 1 | -1) => SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(m) + dir))] ?? 1;

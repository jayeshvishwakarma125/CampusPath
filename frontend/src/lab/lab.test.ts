import { test } from "node:test";
import assert from "node:assert/strict";
import { TraceModel } from "../map/trace.ts";
import type { AlgorithmEvent, TraceResponse } from "../api/types.ts";
import {
  buildTraceRamp, caption, cieL, compareSync, compareTotal, compareVerdict, contrast, defaultSpeed, densityBins, densitySignal, diffColors,
  diffCounts, diffEdges, labEndpoints, MAX_DENSITY_BINS, OKABE_ITO, oklab, RAMP_HUES, rampAt, SPEEDS, stepSpeed,
} from "./labLogic.ts";
import { endpointLabel, endpointRequest, type Endpoint } from "../workspace/types.ts";
import { MAP_PALETTES } from "../design/mapPalette.ts";

const resp = (algorithm: TraceResponse["algorithm"], events: AlgorithmEvent[]): TraceResponse => ({
  algorithm, events, events_truncated: false,
  stats: { nodes_expanded: 0, edges_examined: 0, heap_pushes: 0, runtime_us: 0 }, result: {},
});
const edges = { edgeIndex: new Map([["e_1_0", 0], ["e_1_1", 1], ["e_2_0", 2]]) };

// A tiny Dijkstra log shaped like the engine's (handover §3): push/pop/settle/examine/relax/path.
const DIJ: AlgorithmEvent[] = [
  ["push", "n_0_0", 0], ["pop", "n_0_0", 0], ["settle", "n_0_0", 0],
  ["examine", "e_1_0", "n_0_0", "n_10_0"], ["relax", "e_1_0", "n_10_0", 0.8, "n_0_0"], ["push", "n_10_0", 0.8],
  ["examine", "e_2_0", "n_0_0", "n_0_10"], ["relax", "e_2_0", "n_0_10", 1.5, "n_0_0"], ["push", "n_0_10", 1.5],
  ["pop", "n_10_0", 0.8], ["settle", "n_10_0", 0.8],
  ["examine", "e_1_1", "n_10_0", "n_20_0"], ["relax", "e_1_1", "n_20_0", 1.6, "n_10_0"], ["push", "n_20_0", 1.6],
  ["pop", "n_0_10", 1.5], ["settle", "n_0_10", 1.5], ["pop", "n_20_0", 1.6], ["settle", "n_20_0", 1.6],
  ["reach", "n_20_0"], ["path", ["n_0_0", "n_10_0", "n_20_0"]],
];

test("event→state reducer: frontier and settled sets at every position", () => {
  const m = new TraceModel(resp("dijkstra", DIJ), edges);
  const idx = (id: string) => [...Array(m.nodeCount).keys()].find((i) => m.nodeX[i] === Number(id.split("_")[1]) / 10 && m.nodeZ[i] === Number(id.split("_")[2]) / 10)!;
  const state = (id: string, pos: number) => (m.doneAt[idx(id)] < pos ? "settled" : m.pushAt[idx(id)] < pos ? "frontier" : "none");
  assert.equal(state("n_0_0", 1), "frontier");
  assert.equal(state("n_0_0", 3), "settled");
  assert.equal(state("n_10_0", 6), "frontier");
  assert.equal(state("n_10_0", 11), "settled");
  assert.equal(state("n_20_0", 13), "none");
  assert.deepEqual(m.countsAt(9), { done: 1, frontier: 2, examined: 2, level: 0 });
  assert.deepEqual(m.countsAt(DIJ.length), { done: 4, frontier: 0, examined: 3, level: 0 });
  // settle order ranks and current node follow the events
  assert.deepEqual([idx("n_0_0"), idx("n_10_0"), idx("n_0_10"), idx("n_20_0")].map((i) => m.settleRank[i]), [0, 1, 2, 3]);
  assert.equal(m.currentNode(11), idx("n_10_0"));
  assert.equal(m.currentEvent(11), 10);
  assert.equal(m.pathAt, 19);
  assert.equal(m.pathPoints.length, 3);
});

test("DFS: parents come from the discovering examine; backtracks are marked at the resumed node", () => {
  const DFS: AlgorithmEvent[] = [
    ["push", "n_0_0", 0], ["pop", "n_0_0", 0], ["settle", "n_0_0", 0],
    ["examine", "e_1_0", "n_0_0", "n_10_0"], ["push", "n_10_0", 1], ["examine", "e_2_0", "n_0_0", "n_0_10"], ["push", "n_0_10", 1],
    ["pop", "n_0_10", 1], ["settle", "n_0_10", 1],
    ["pop", "n_10_0", 2], ["settle", "n_10_0", 2],
  ];
  const m = new TraceModel(resp("dfs", DFS), edges);
  const id = (s: string) => [...Array(m.nodeCount).keys()].find((i) => `n_${Math.round(m.nodeX[i] * 10)}_${Math.round(m.nodeZ[i] * 10)}` === s)!;
  assert.equal(m.dfsParent[id("n_0_10")], id("n_0_0"));
  assert.equal(m.dfsParent[id("n_10_0")], id("n_0_0"));
  // after visiting n_0_10 the traversal resumes from n_0_0 to reach n_10_0: one backtrack to n_0_0
  assert.deepEqual([...m.backtrackNode], [id("n_0_0")]);
  assert.deepEqual([...m.backtrackAt], [10]);
});

test("components: counts per component come from comp events", () => {
  const m = new TraceModel(resp("components", [["comp", "rc0", "n_0_0"], ["comp", "rc0", "n_10_0"], ["comp", "rc5", "n_0_10"]]), edges);
  assert.deepEqual([...m.componentCounts], [["rc0", 2], ["rc5", 1]]);
  assert.deepEqual(m.componentIds, ["rc0", "rc5"]);
});

test("captions use the event type and its real values", () => {
  assert.equal(caption(["push", "n_-3197_9166", 7.332], "astar"), "Push n_-3197_9166 into the frontier with cost 7.3 s.");
  assert.equal(caption(["relax", "e_552_7", "n_-3157_8961", 23.399, "n_-3197_9166"], "dijkstra"), "Relax e_552_7: n_-3157_8961 improves to 23.4 s via n_-3197_9166.");
  assert.equal(caption(["push", "n_1_1", 3], "bfs"), "Enqueue n_1_1 at 3 hops.");
  assert.equal(caption(["settle", "n_1_1", 12], "dfs"), "Visit n_1_1: discovery #12.");
  assert.equal(caption(["examine", "e_1_0", "n_0_0", "n_10_0"], "bfs"), "Examine edge e_1_0 from n_0_0 to n_10_0.");
  assert.equal(caption(["level", 4], "bfs"), "BFS level 4 begins.");
  assert.equal(caption(["comp", "rc5", "n_2_2"], "components"), "Label n_2_2 as component rc5.");
  assert.equal(caption(["path", ["a", "b"]], "dijkstra"), "Final path: 2 nodes.");
  assert.match(caption(undefined, "dijkstra"), /Ready/);
});

test("density strip binning conserves every counted event", () => {
  const d = densityBins(DIJ, 4);
  const total = (t: keyof typeof d) => [...(d[t] as Uint32Array)].reduce((a, b) => a + b, 0);
  assert.equal(total("push"), 4);
  assert.equal(total("pop"), 4);
  assert.equal(total("settle"), 4);
  assert.equal(total("examine"), 3);
  assert.equal(total("relax"), 3);
  assert.equal(d.push[0], 1); // events 0..4 fall in bin 0 (one push, at index 0)
  assert.ok(d.max >= 1);
  const c = densityBins([["comp", "rc0", "n_0_0"], ["comp", "rc1", "n_1_1"]], 10);
  assert.equal([...c.settle].reduce((a, b) => a + b, 0), 2);
  assert.equal(densityBins([], 8).max, 0);
});

test("compare sync: by step count, or each to its own finish", () => {
  assert.equal(compareTotal(2676, 1064), 2676);
  assert.deepEqual(compareSync("step", 500, 2676, 1064), [500, 500]);
  assert.deepEqual(compareSync("step", 2000, 2676, 1064), [2000, 1064]);
  assert.deepEqual(compareSync("step", 99999, 2676, 1064), [2676, 1064]);
  assert.deepEqual(compareSync("finish", 2676, 2676, 1064), [2676, 1064]);
  assert.deepEqual(compareSync("finish", 1338, 2676, 1064), [1338, 532]);
  assert.deepEqual(compareSync("finish", 0, 10, 4), [0, 0]);
  assert.deepEqual(compareSync("finish", 5, 0, 0), [0, 0]);
});

test("compare verdict only restates the two responses", () => {
  const v = compareVerdict({ nodes_expanded: 1341, edges_examined: 3054, cost: 1024.25 }, { nodes_expanded: 552, edges_examined: 1288, cost: 1024.25 });
  assert.equal(v, "A* expanded 552 nodes, Dijkstra 1,341 (41%); edges examined 1,288 vs 3,054; equal cost (1024.3 s).");
  assert.match(compareVerdict({ nodes_expanded: 10, edges_examined: 20, cost: 1 }, { nodes_expanded: 5, edges_examined: 9, cost: 2 }), /costs differ/);
  assert.doesNotMatch(v, /faster|speed/i);
});

// ---------------- R2 ----------------

test("A1 endpoint consistency: Lab endpoints === workspace endpoints (location ids and map points)", () => {
  const aab: Endpoint = { kind: "location", id: "loc_building_52", name: "Academic Affairs Building (JEE/GATE)" };
  const pt: Endpoint = { kind: "point", point: [-825, -91] };
  const hall: Endpoint = { kind: "location", id: "loc_hall_5", name: "Hall 5" };
  for (const [from, to] of [[aab, hall], [pt, hall], [aab, pt]] as [Endpoint, Endpoint][]) {
    const lab = labEndpoints({ from, to }, null);
    // same objects, so the Lab's trace request carries exactly the workspace's route request endpoints
    assert.equal(lab.from, from);
    assert.equal(lab.to, to);
    assert.deepEqual(endpointRequest(lab.from!), endpointRequest(from));
    assert.deepEqual(endpointRequest(lab.to!), endpointRequest(to));
    assert.equal(endpointLabel(lab.from), endpointLabel(from));
    assert.equal(lab.source, "workspace");
  }
  assert.deepEqual(endpointRequest(pt), { point: [-825, -91] });
  assert.deepEqual(endpointRequest(aab), { location_id: "loc_building_52" });
  // a map point is never shown under a place name (the mismatch: field "Academic Affairs Building", Lab "(-825, -91)")
  assert.equal(endpointLabel(pt), "Map point (-825, -91)");
  // incomplete ticket → the last pair that produced a valid route; nothing → whatever is set
  assert.deepEqual(labEndpoints({ from: aab, to: null }, { from: pt, to: hall }), { from: pt, to: hall, source: "last-route" });
  assert.deepEqual(labEndpoints({ from: aab, to: null }, null), { from: aab, to: null, source: "workspace" });
});

test("trace reducer: tree edges, examine sources and finalisation order come from the events", () => {
  const m = new TraceModel(resp("dijkstra", DIJ), edges);
  const id = (s: string) => m.nodeIndex.get(s)!;
  // tree edge = the last relaxing edge before the settle (e_1_0 → 0, e_1_1 → 1, e_2_0 → 2); the start has none
  assert.equal(m.treeEdge[id("n_0_0")], -1);
  assert.equal(m.treeEdge[id("n_10_0")], 0);
  assert.equal(m.treeEdge[id("n_0_10")], 2);
  assert.equal(m.treeEdge[id("n_20_0")], 1);
  assert.deepEqual([...m.examFrom], [id("n_0_0"), id("n_0_0"), id("n_10_0")]);
  assert.deepEqual([...m.doneOrder], [id("n_0_0"), id("n_10_0"), id("n_0_10"), id("n_20_0")]);
  for (let j = 1; j < m.doneOrder.length; j++) assert.ok(m.doneAt[m.doneOrder[j]] > m.doneAt[m.doneOrder[j - 1]]);
  // BFS: tree edge = the examined edge before the first enqueue
  const b = new TraceModel(resp("bfs", [["push", "n_0_0", 0], ["pop", "n_0_0", 0], ["examine", "e_1_0", "n_0_0", "n_10_0"], ["push", "n_10_0", 1], ["pop", "n_10_0", 1]]), edges);
  assert.equal(b.treeEdge[b.nodeIndex.get("n_10_0")!], 0);
  // components: the largest component is "main"
  const c = new TraceModel(resp("components", [["comp", "rc7", "n_0_0"], ["comp", "rc0", "n_10_0"], ["comp", "rc0", "n_0_10"]]), edges);
  assert.equal(c.mainComponent, "rc0");
});

test("event captions add real road / place names to the engine's own ids and values", () => {
  const names = { node: (id: string) => (id === "n_10_0" ? "6th Avenue" : null), edge: (id: string) => (id === "e_1_0" ? "6th Avenue" : null) };
  assert.equal(caption(["settle", "n_10_0", 0.8], "dijkstra", names), "Settle n_10_0 (6th Avenue): its best cost 0.8 s is final.");
  assert.equal(caption(["examine", "e_1_0", "n_0_0", "n_10_0"], "astar", names), "Examine edge e_1_0 (6th Avenue) from n_0_0 to n_10_0.");
  assert.equal(caption(["pop", "n_0_0", 0], "dijkstra", names), "Pop n_0_0 from the heap (cost 0.0 s).");
  assert.equal(caption(["comp", "rc3", "n_10_0"], "components", names), "Label n_10_0 (6th Avenue) as component rc3.");
});

test("density strip: ≤ 200 bins, counts only progress events, and is not a solid block", () => {
  // a long synthetic Dijkstra-shaped log: settles cluster early, examines dominate later
  const ev: AlgorithmEvent[] = [];
  for (let i = 0; i < 6000; i++) ev.push(i < 1500 && i % 3 === 0 ? ["settle", `n_${i}_0`, i] : ["examine", "e_1_0", "n_0_0", "n_10_0"]);
  const d = densitySignal(ev, "dijkstra", 1000);
  assert.ok(d.bins.length <= MAX_DENSITY_BINS);
  assert.equal(d.bins.length, 200);
  assert.equal([...d.bins].reduce((a, b) => a + b, 0), 500);
  const filled = [...d.bins].filter((v) => v === d.max).length;
  assert.ok(filled < d.bins.length * 0.9, "would draw a solid block");
  // components: labels outside the largest component only (the main component would be uniform)
  const comp: AlgorithmEvent[] = [];
  for (let i = 0; i < 400; i++) comp.push(["comp", i >= 380 ? "rc9" : "rc0", `n_${i}_1`]);
  const c = densitySignal(comp, "components", 100);
  assert.equal([...c.bins].reduce((a, b) => a + b, 0), 20);
  assert.equal(c.bins.slice(0, 90).reduce((a, b) => a + b, 0), 0);
  assert.equal(densitySignal([], "bfs", 300).max, 0);
  assert.equal(densitySignal(ev.slice(0, 50), "dijkstra", 300).bins.length, 50);
});

test("compare: synchronisation by finish reaches both ends together; verdict never claims speed", () => {
  for (const k of [0, 100, 1000, 2676]) {
    const [a, b] = compareSync("finish", k, 2676, 1064);
    assert.ok(a <= 2676 && b <= 1064);
  }
  assert.deepEqual(compareSync("finish", 2676, 2676, 1064), [2676, 1064]);
  const v = compareVerdict({ nodes_expanded: 718, edges_examined: 1652, cost: 614.4 }, { nodes_expanded: 67, edges_examined: 158, cost: 614.4 });
  assert.equal(v, "A* expanded 67 nodes, Dijkstra 718 (9%); edges examined 158 vs 1,652; equal cost (614.4 s).");
  assert.doesNotMatch(v, /faster|slower|speed|quick|better/i);
  // a missing route is not reported as a cost
  assert.doesNotMatch(compareVerdict({ nodes_expanded: 5, edges_examined: 6, cost: null }, { nodes_expanded: 5, edges_examined: 6, cost: 1 }), /cost/);
});

test("difference view: Dijkstra-only / shared / A*-only from each log's examined edges at its position", () => {
  const d = { examEdge: Int32Array.from([0, 1, 2, 3]), examAt: Int32Array.from([1, 3, 5, 7]) };
  const a = { examEdge: Int32Array.from([1, 4, 3]), examAt: Int32Array.from([2, 4, 9]) };
  const f = diffEdges(6, d, 8, a, 5);
  assert.deepEqual([...f], [1, 3, 1, 1, 2, 0]);
  assert.deepEqual(diffCounts(f), { dOnly: 3, aOnly: 1, shared: 1 });
  // positions matter: before A* examines edge 3, edge 3 is Dijkstra-only; after, shared
  assert.equal(diffEdges(6, d, 8, a, 10)[3], 3);
  const col = diffColors("dark");
  assert.ok(new Set([col.dOnly, col.shared, col.aOnly]).size === 3);
  for (const t of ["dark", "light"] as const) for (const c of Object.values(diffColors(t))) assert.ok(contrast(c, MAP_PALETTES[t].ground) >= 3, `${t} ${c}`);
});

test("colour ramp: six OKLCH stops blue → magenta → red-orange → amber, monotonic L*, ≥ 3:1, distinguishable, not lime", () => {
  assert.deepEqual(RAMP_HUES, [262, 300, 335, 15, 40, 75]);
  for (const t of ["dark", "light"] as const) {
    const g = MAP_PALETTES[t].ground;
    const r = buildTraceRamp(t, g);
    assert.equal(r.stops.length, 6);
    const L = r.stops.map(cieL);
    for (let i = 1; i < 6; i++) assert.ok(t === "dark" ? L[i] > L[i - 1] : L[i] < L[i - 1], `${t} L* not monotonic: ${L.map((x) => x.toFixed(1))}`);
    for (const s of r.stops) assert.ok(contrast(s, g) >= 3, `${t} ${s} ${contrast(s, g).toFixed(2)}`);
    for (let i = 1; i < 6; i++) {
      const a = oklab(r.stops[i - 1]), b = oklab(r.stops[i]);
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= 0.06, `${t} stops ${i - 1}/${i} too close`);
    }
    // chroma ≈ 0.16 (reduced only where sRGB cannot reach it at the stop's lightness)
    assert.ok(r.chroma.slice(0, 4).every((c) => Math.abs(c - 0.16) < 1e-9));
    assert.ok(r.chroma.every((c) => c >= 0.09));
    // brief lightness range: dark 0.55 → 0.85; light ends at 0.45 and starts at the highest L that keeps 3:1
    if (t === "dark") assert.deepEqual([r.L[0], r.L[5]].map((x) => +x.toFixed(2)), [0.55, 0.85]);
    else { assert.equal(+r.L[5].toFixed(2), 0.45); assert.ok(r.L[0] <= 0.75 && r.L[0] >= 0.6); }
    // interpolation stays on the ramp and never produces the lime route colour
    assert.equal(rampAt(r, 0), r.stops[0]);
    assert.equal(rampAt(r, 1), r.stops[5]);
    for (let f = 0; f <= 1; f += 0.05) assert.notEqual(rampAt(r, f).toUpperCase(), "#C5F36B");
  }
  assert.ok(!OKABE_ITO.map((c) => c.toUpperCase()).includes("#C5F36B"));
});

test("playback speeds: 1× under reduced motion, [ ] step through the list", () => {
  assert.equal(defaultSpeed(true), 1);
  assert.equal(defaultSpeed(false), 16);
  assert.equal(stepSpeed(16, 1), 64);
  assert.equal(stepSpeed(1, -1), 1);
  assert.equal(stepSpeed(SPEEDS[SPEEDS.length - 1], 1), SPEEDS[SPEEDS.length - 1]);
});

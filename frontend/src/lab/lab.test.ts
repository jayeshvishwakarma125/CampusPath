import { test } from "node:test";
import assert from "node:assert/strict";
import { TraceModel } from "../map/trace.ts";
import type { AlgorithmEvent, TraceResponse } from "../api/types.ts";
import { caption, compareSync, compareTotal, compareVerdict, densityBins, rampColor } from "./labLogic.ts";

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

test("sequential ramp endpoints", () => {
  assert.equal(rampColor(0), "rgb(44,58,122)");
  assert.equal(rampColor(1), "rgb(243,240,232)");
});

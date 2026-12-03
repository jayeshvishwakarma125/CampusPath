import { test } from "node:test";
import assert from "node:assert/strict";
import { describeDiff, endpointNote, fmtSignedDistance, fmtSignedMinutes, groupSteps, placeNotes, routeDiff, walkerDuration } from "./logic.ts";

const seg = (edge_id: string, length_m: number, walk_time_s: number) => ({ edge_id, t_start: 0, t_end: 1, length_m, walk_time_s });

test("groupSteps merges consecutive segments with the same road name and sums response values", () => {
  const names: Record<string, string | null> = { a: "Main Road", b: "Main Road", c: null, d: null, e: "Main Road" };
  const g = groupSteps([seg("a", 10, 8), seg("b", 5.5, 4), seg("c", 2, 1), seg("d", 3, 2), seg("e", 1, 1)], (id) => names[id]);
  assert.deepEqual(g.map((x) => [x.name, x.segments.length, x.length_m, x.time_s]), [
    ["Main Road", 2, 15.5, 12], [null, 2, 5, 3], ["Main Road", 1, 1, 1],
  ]);
  assert.deepEqual(groupSteps([], () => null), []);
  // unknown edge ids are unnamed, never invented
  assert.equal(groupSteps([seg("zz", 1, 1)], () => undefined)[0].name, null);
});

test("routeDiff compares the two responses' own totals and identities", () => {
  const prev = { edge_ids: ["e1", "e2"], from: { edge_id: "e0" }, to: { edge_id: "e3" }, total_distance_m: 862.4, total_time_s: 660 };
  const same = { ...prev };
  const longer = { ...prev, edge_ids: ["e1", "e9", "e2"], total_distance_m: 966.1, total_time_s: 745 };
  const resnap = { ...prev, from: { edge_id: "e7" } };
  assert.deepEqual(routeDiff(prev, same), { changed: false, distance_m: 0, time_s: 0 });
  const d = routeDiff(prev, longer);
  assert.equal(d.changed, true);
  assert.ok(Math.abs(d.distance_m - 103.7) < 1e-9 && d.time_s === 85);
  assert.equal(routeDiff(prev, resnap).changed, true);
  assert.equal(describeDiff(routeDiff(prev, same)), "The route is unchanged.");
  assert.equal(describeDiff(d), "The route changed: +104 m, +1 min.");
});

test("signed formatting", () => {
  assert.equal(fmtSignedDistance(0.2), "±0 m");
  assert.equal(fmtSignedDistance(-1520), "−1.52 km");
  assert.equal(fmtSignedMinutes(-30), "−< 1 min");
  assert.equal(fmtSignedMinutes(0), "±0 min");
  assert.equal(fmtSignedMinutes(185), "+3 min");
});

test("snap-warning message selection", () => {
  const ok = { status: "snapped", warnings: [], routable_component_id: "rc0", distance_m: 12 };
  assert.deepEqual(placeNotes(ok), []);
  const far = { ...ok, warnings: ["far_from_network"], distance_m: 91.12 };
  assert.match(placeNotes(far)[0].text, /nearest walkable path is 91 m away/);
  const iso = { ...ok, status: "non_main_routable_component", routable_component_id: "rc5" };
  const n = placeNotes(iso);
  assert.equal(n[0].tone, "warn");
  assert.match(n[0].text, /\(rc5\)/);
  assert.match(placeNotes({ ...ok, status: "no_eligible_edge" })[0].text, /cannot be routed/);
  assert.equal(endpointNote("start", 91.1, { kind: "location", name: "Hall 2 Block A", snap: far }),
    "The nearest walkable path is 91 m away from Hall 2 Block A; the start of the route is approximate.");
  assert.equal(endpointNote("end", 0.4, { kind: "point" }), null);
  assert.match(endpointNote("end", 40, { kind: "point" }) ?? "", /picked end point is 40 m/);
  assert.equal(endpointNote("start", 30, { kind: "location", name: "X", snap: ok }), null);
});

test("walker duration is derived from total_time_s and clamped", () => {
  assert.equal(walkerDuration(660), 6600);
  assert.equal(walkerDuration(10), 2500);
  assert.equal(walkerDuration(100000), 16000);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { casingPx, connectedNamedLengths, namedLengths, NAMED_MAJOR_MIN_M, roadTier, roadWidthPx } from "./roads.ts";
import { categoryCounts, labelPriority, placeLabels, scaleBarLength, zoomBand } from "./labels.ts";
import { fitBounds, type Rect } from "./fit.ts";
import { MAP_PALETTES } from "../design/mapPalette.ts";

const root = new URL("../../../", import.meta.url);
const geo = JSON.parse(readFileSync(new URL("data/processed/map_geometry.json", root), "utf8"));
const locs = JSON.parse(readFileSync(new URL("data/processed/locations.json", root), "utf8")).locations;
const lens = namedLengths(geo.edges.map((e: unknown[]) => ({ name: e[6] as string | null, length: Math.hypot((e[3] as number) - (e[1] as number), (e[4] as number) - (e[2] as number)) })));
const tierEdges = geo.edges.map((e: unknown[]) => ({ x1: e[1] as number, z1: e[2] as number, x2: e[3] as number, z2: e[4] as number, type: e[5] as string, name: e[6] as string | null }));
const runs = connectedNamedLengths(tierEdges);
const tierAt = geo.edges.map((e: unknown[], i: number) => roadTier(e[5] as string, e[6] as string | null, runs[i]));
const tierOf = (e: unknown[]) => tierAt[geo.edges.indexOf(e)];

test("road tier mapping uses only real road types and named lengths", () => {
  const counts = new Map<string, number>();
  for (const e of geo.edges) counts.set(String(tierOf(e)), (counts.get(String(tierOf(e))) ?? 0) + 1);
  assert.equal(counts.get("steps"), 35);
  assert.equal(counts.get("corridor"), 52);
  // tier 3 = footway + cycleway + path
  assert.equal(counts.get("3"), 605 + 230 + 15);
  // tier 1 = 269 major-type edges + the edges of named vehicular roads ≥ 1 km
  const promoted = [...lens].filter(([, m]) => m >= NAMED_MAJOR_MIN_M).map(([n]) => n).sort();
  assert.deepEqual(promoted, ["4th Avenue", "6th Avenue", "IIT Kanpur Main Road", "IITK Academic Area Corridors"]);
  const promotedVehicular = geo.edges.filter((e: unknown[]) => promoted.includes(e[6] as string) && !["footway", "cycleway", "path"].includes(e[5] as string)).length;
  assert.equal(counts.get("1"), 269 + promotedVehicular);
  assert.equal(counts.get("2"), geo.edges.length - counts.get("1")! - counts.get("3")! - 35 - 52);
  // a footway never becomes tier 1, even when its name is long (IITK Academic Area Corridors is a footway)
  assert.equal(roadTier("footway", "IITK Academic Area Corridors", 5000), 3);
  assert.equal(roadTier("residential", "Lane 12", 282), 2);
  assert.equal(roadTier("trunk", null, 0), 1);
});

test("R2 tier audit: connected named runs reproduce the R1 name-sum tiers exactly, and are consistent along each run", () => {
  // R1 rule (sum per name) vs connected-geometry rule: identical classification for every edge
  const r1 = geo.edges.map((e: unknown[]) => roadTier(e[5] as string, e[6] as string | null, e[6] ? lens.get(e[6] as string) ?? 0 : 0));
  const differing = tierAt.filter((t: unknown, i: number) => t !== r1[i]).length;
  assert.equal(differing, 0);
  assert.equal(tierAt.filter((t: unknown) => t === 1).length, 389);
  // each promoted name is a single connected run of the full named vehicular length
  for (const n of ["6th Avenue", "IIT Kanpur Main Road", "4th Avenue"]) {
    const idx = tierEdges.map((e: { name: string | null }, i: number) => (e.name === n ? i : -1)).filter((i: number) => i >= 0);
    const vals = new Set(idx.map((i: number) => Math.round(runs[i])));
    assert.equal(vals.size, 1, n);
    assert.ok([...vals][0] >= NAMED_MAJOR_MIN_M, n);
  }
  // deterministic: shuffled input order gives the same per-edge result
  const order = tierEdges.map((_: unknown, i: number) => i).reverse();
  const shuffled = connectedNamedLengths(order.map((i: number) => tierEdges[i]));
  order.forEach((i: number, k: number) => assert.ok(Math.abs(shuffled[k] - runs[i]) < 1e-6));
  // a name split into short disconnected pieces is not promoted, even if its pieces sum past 1 km
  const pieces = Array.from({ length: 6 }, (_, k) => ({ x1: k * 1000, z1: 0, x2: k * 1000 + 300, z2: 0, type: "residential", name: "Scattered Lane" }));
  const pr = connectedNamedLengths(pieces);
  assert.ok(pr.every((v) => Math.abs(v - 300) < 1e-6));
  assert.equal(roadTier("residential", "Scattered Lane", pr[0]), 2);
  // same-name vehicular neighbours never differ in tier (consistency across connected segments)
  const at = new Map<string, number[]>();
  tierEdges.forEach((e: { x1: number; z1: number; x2: number; z2: number }, i: number) => {
    for (const k of [`${Math.round(e.x1 * 10)}|${Math.round(e.z1 * 10)}`, `${Math.round(e.x2 * 10)}|${Math.round(e.z2 * 10)}`]) at.set(k, [...(at.get(k) ?? []), i]);
  });
  const veh = (i: number) => tierEdges[i].name && !["footway", "cycleway", "path", "steps", "corridor"].includes(tierEdges[i].type);
  for (const ids of at.values()) for (const a of ids) for (const b of ids)
    if (a < b && veh(a) && veh(b) && tierEdges[a].name === tierEdges[b].name) assert.equal(tierAt[a], tierAt[b], tierEdges[a].name);
});

test("road widths are metres → px, clamped; casings are wider", () => {
  assert.equal(roadWidthPx(1, 0.1), 2.5);
  assert.equal(roadWidthPx(1, 10), 12);
  assert.equal(roadWidthPx(2, 1), 4.5);
  assert.equal(roadWidthPx(3, 0.2), 1);
  assert.equal(casingPx(1, 1), 9);
  assert.equal(casingPx(3, 1), 3);
});

test("zoom bands and scale bar", () => {
  assert.equal(zoomBand(0.2), "A");
  assert.equal(zoomBand(0.5), "B");
  assert.equal(zoomBand(1.5), "C");
  assert.equal(zoomBand(4), "D");
  // every scale from 0.08 to 12 px/m gets a bar between 80 and 140 px
  for (let s = 0.08; s <= 12; s *= 1.03) {
    const b = scaleBarLength(s)!;
    assert.ok(b.px >= 80 && b.px <= 140, `scale ${s.toFixed(3)} → ${b.m} m = ${b.px.toFixed(1)} px`);
  }
  assert.deepEqual(scaleBarLength(1), { m: 100, px: 100 });
});

test("label collision avoidance is greedy, deterministic and respects separation", () => {
  const box = (id: string, x: number, y: number, p: number, force = false) => ({ id, x0: x, y0: y, x1: x + 60, y1: y + 14, priority: p, force });
  const cands = [box("low", 10, 10, 1), box("high", 30, 12, 5), box("far", 300, 300, 2), box("sel", 32, 14, 0, true), box("edge", 990, 10, 9)];
  const kept = placeLabels(cands, { max: 10, sep: 4, width: 1000, height: 800 });
  assert.deepEqual(kept.map((k) => k.id), ["sel", "far"]);
  // same input in another order → same output
  assert.deepEqual(placeLabels([...cands].reverse(), { max: 10, sep: 4, width: 1000, height: 800 }).map((k) => k.id), ["sel", "far"]);
  // separation: two labels 20 px apart pass with sep 4 but not with sep 28
  const two = [box("a", 0, 0, 2), box("b", 0, 34, 1)];
  assert.equal(placeLabels(two, { max: 10, sep: 4, width: 500, height: 500 }).length, 2);
  assert.equal(placeLabels(two, { max: 10, sep: 28, width: 500, height: 500 }).length, 1);
  // max is honoured
  const many = Array.from({ length: 50 }, (_, i) => box("m" + i, (i % 10) * 80, Math.floor(i / 10) * 30, i));
  assert.equal(placeLabels(many, { max: 12, sep: 4, width: 2000, height: 2000 }).length, 12);
  assert.ok(labelPriority("academic", 4000) > labelPriority("shop", 4000));
  assert.ok(labelPriority("hostel", 8000) > labelPriority("hostel", 100));
});

test("category counts sum to locations.length (real data)", () => {
  const c = categoryCounts(locs);
  assert.equal([...c.values()].reduce((a, b) => a + b, 0), locs.length);
  assert.equal(c.get("academic"), 126);
});

test("fitBounds: frames building+anchor bounds in the free area around occluders, ≥ 85% fill", () => {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const b of geo.buildings) for (const r of b.rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
  for (const l of locs) { x0 = Math.min(x0, l.anchor[0]); x1 = Math.max(x1, l.anchor[0]); z0 = Math.min(z0, l.anchor[1]); z1 = Math.max(z1, l.anchor[1]); }
  const bounds: [number, number, number, number] = [x0, z0, x1, z1];
  for (const vp of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
    const occ: Rect[] = vp.width > 800
      ? [{ x0: 440, y0: 16, x1: 1000, y1: 112 }, { x0: vp.width - 60, y0: 200, x1: vp.width - 16, y1: 700 }, { x0: 16, y0: 16, x1: 160, y1: 64 }]
      : [{ x0: 8, y0: 8, x1: 382, y1: 100 }, { x0: 0, y0: 422, x1: 390, y1: 844 }];
    const f = fitBounds(bounds, vp, occ);
    assert.ok(f.fill >= 0.85, `fill ${f.fill} at ${vp.width}`);
    // projected bounds lie inside the free rectangle (± padding) and clear of every occluder they could hit
    const sx = (x: number) => (x - f.camera.cx) * f.camera.scale + vp.width / 2;
    const sy = (z: number) => (z - f.camera.cz) * f.camera.scale + vp.height / 2;
    const r = { x0: sx(x0), y0: sy(z0), x1: sx(x1), y1: sy(z1) };
    assert.ok(r.x0 >= f.free.x0 + 23.9 && r.x1 <= f.free.x1 - 23.9 && r.y0 >= f.free.y0 + 23.9 && r.y1 <= f.free.y1 - 23.9, JSON.stringify({ r, free: f.free }));
    for (const o of occ) assert.ok(!(r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0), "bounds hidden behind an occluder");
  }
  // no occluders: the bounds centre lands on the viewport centre
  const g = fitBounds([0, 0, 100, 50], { width: 400, height: 300 });
  assert.equal(g.camera.cx, 50);
  assert.equal(g.camera.cz, 25);
  // clamps
  assert.equal(fitBounds([0, 0, 1, 1], { width: 400, height: 300 }, [], { maxScale: 12 }).camera.scale, 12);
});

test("contrast integration: palette values meet the R0 thresholds used by the map", () => {
  const L = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const R = (a: string, b: string) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  for (const t of ["dark", "light"] as const) {
    const m = MAP_PALETTES[t];
    assert.ok(R(m.buildingFill, m.ground) >= 1.4, `${t} building fill`);
    assert.ok(R(m.buildingEdge, m.ground) >= 3, `${t} building edge`);
    assert.ok(Math.max(R(m.roadTier1, m.ground), R(m.roadCasing, m.ground)) >= 2, `${t} tier 1`);
    assert.ok(R(m.label, m.labelHalo) >= 4.5, `${t} label`);
    for (const c of Object.values(m.categories)) assert.ok(R(c, m.ground) >= 3, `${t} category ${c}`);
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chapterViews } from "../landing/views.ts";
import { alignmentError, chooseHandoff, HANDOFF_MAX_ERROR_PX, mapCameraFor, threeCameraFor } from "./handoff.ts";

// Real reference points (read-only): every building centroid from map_geometry and every location anchor.
const root = new URL("../../../", import.meta.url);
const geo = JSON.parse(readFileSync(new URL("data/processed/map_geometry.json", root), "utf8"));
const locs = JSON.parse(readFileSync(new URL("data/processed/locations.json", root), "utf8")).locations;
const centroids: [number, number][] = geo.buildings.map((b: { rings: number[][] }) => {
  const r = b.rings[0];
  let x = 0, z = 0;
  for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; }
  return [x / (r.length / 2), z / (r.length / 2)] as [number, number];
});
const anchors: [number, number][] = locs.map((l: { anchor: [number, number] }) => l.anchor);
const POINTS = [...centroids, ...anchors];

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];

test("reference set has ≥200 building centroids and all location anchors", () => {
  assert.ok(centroids.length >= 200, `${centroids.length}`);
  assert.equal(anchors.length, locs.length);
});

test("measured 3D→2D alignment at the final top-down landing view, per viewport", () => {
  const results: Record<string, unknown> = {};
  for (const vp of VIEWPORTS) {
    const views = chapterViews({ bounds: geo.bounds, origin: [0, 0], aspect: vp.width / vp.height });
    const finalView = views[views.length - 1];
    assert.equal(finalView.elevation, 90);
    const cam = threeCameraFor(finalView, vp);
    const map = mapCameraFor(finalView, vp);
    const a = alignmentError(POINTS, cam, map, vp);
    results[`${vp.width}x${vp.height}`] = { max_px: +a.max.toExponential(2), mean_px: +a.mean.toExponential(2), points: a.count };
    assert.ok(a.count >= 200, `${a.count} points on screen`);
    assert.ok(a.max <= HANDOFF_MAX_ERROR_PX, `max error ${a.max} px`);
  }
  console.log("HANDOFF " + JSON.stringify(results));
});

test("an oblique view is NOT accepted by the same transform (the check can fail)", () => {
  const vp = VIEWPORTS[0];
  const v = { ...chapterViews({ bounds: geo.bounds, origin: [0, 0], aspect: vp.width / vp.height })[5], elevation: 70 };
  const a = alignmentError(POINTS, threeCameraFor(v, vp), mapCameraFor(v, vp), vp);
  assert.ok(a.max > HANDOFF_MAX_ERROR_PX, `oblique error ${a.max}`);
});

test("mode choice follows the measurement and WebGL availability", () => {
  assert.equal(chooseHandoff(true, { max: 0.001, mean: 0, count: 500 }, false), "geometric");
  assert.equal(chooseHandoff(true, { max: 3.2, mean: 1, count: 500 }, false), "crossfade");
  assert.equal(chooseHandoff(false, { max: 0, mean: 0, count: 500 }, false), "crossfade");
  assert.equal(chooseHandoff(true, { max: 0, mean: 0, count: 500 }, true), "crossfade");
  assert.equal(chooseHandoff(true, null, false), "crossfade");
});

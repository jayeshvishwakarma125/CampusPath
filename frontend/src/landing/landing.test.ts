import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PerspectiveCamera, Vector3 } from "three";
import { cameraPose, chapterViews, lerpAngle, mixView, sampleViews, type View } from "./views.ts";
import { maxCornerDistance, revealTimes, riseAt } from "./reveal.ts";
import { buildingCategories, heightOf, heightSplit, UNKNOWN_HEIGHT_M, type SceneFile } from "./sceneData.ts";

const scene = JSON.parse(readFileSync(new URL("../../public/landing_scene.json", import.meta.url), "utf8")) as SceneFile;

const A: View = { elevation: 78, azimuth: -8, span: 2000, target: [0, 0], at: 0 };
const B: View = { elevation: 42, azimuth: 350, span: 500, target: [100, -200], at: 1 };

test("mixView returns the endpoints and interpolates span logarithmically", () => {
  const start = mixView(A, B, 0);
  assert.deepEqual({ ...start, span: 0 }, { ...A, span: 0 });
  assert.ok(Math.abs(start.span - A.span) < 1e-9);
  const end = mixView(A, B, 1);
  assert.equal(end.elevation, 42);
  assert.ok(Math.abs(((end.azimuth % 360) + 360) % 360 - 350) < 1e-9);
  assert.ok(Math.abs(mixView(A, B, 0.5).span - Math.sqrt(2000 * 500)) < 1e-6);
});

test("azimuth interpolation takes the short way round", () => {
  assert.ok(Math.abs(lerpAngle(-8, 350, 0.5) - -9) < 1e-9);
  assert.ok(Math.abs(lerpAngle(10, 350, 0.5) - 0) < 1e-9);
});

test("sampleViews is continuous at keyframes and clamps outside", () => {
  const vs = chapterViews({ bounds: scene.bounds, origin: [0, 0], aspect: 16 / 10 });
  assert.equal(vs.length, 6);
  for (let i = 1; i < vs.length; i++) assert.ok(vs[i].at > vs[i - 1].at);
  for (const v of vs) {
    const s = sampleViews(vs, v.at);
    assert.ok(Math.abs(s.elevation - v.elevation) < 1e-9 && Math.abs(s.span - v.span) < 1e-6);
  }
  assert.equal(sampleViews(vs, -1).elevation, 64);
  assert.equal(sampleViews(vs, 2).elevation, 90);
});

test("portrait viewports get a wider span than landscape", () => {
  const land = chapterViews({ bounds: scene.bounds, origin: [0, 0], aspect: 1.6 });
  const port = chapterViews({ bounds: scene.bounds, origin: [0, 0], aspect: 390 / 844 });
  assert.ok(port[0].span > land[0].span);
  assert.ok(port[5].span > land[5].span);
});

test("cameraPose matches three.js: top-down view looks at the target with north up", () => {
  const v: View = { elevation: 90, azimuth: 0, span: 1000, target: [120, -40], at: 1 };
  const p = cameraPose(v);
  const cam = new PerspectiveCamera(30, 1.5, 1, 100000);
  cam.position.set(...p.position);
  cam.rotation.set(p.pitch, p.yaw, 0, "YXZ");
  cam.updateMatrixWorld();
  const dir = new Vector3();
  cam.getWorldDirection(dir);
  assert.ok(dir.y < -0.9999);
  const north = new Vector3(120, 0, -140).project(cam);
  const centre = new Vector3(120, 0, -40).project(cam);
  assert.ok(Math.abs(centre.x) < 1e-9 && Math.abs(centre.y) < 1e-9);
  assert.ok(north.y > 0 && Math.abs(north.x) < 1e-9, "north is up on screen");
  // span: a point span/2 north of the target sits on the top edge of the frustum
  const top = new Vector3(120, 0, -40 - 500).project(cam);
  assert.ok(Math.abs(top.y - 1) < 1e-6);
});

test("oblique view: camera sits behind the target along the azimuth and looks at it", () => {
  const v: View = { elevation: 42, azimuth: -24, span: 800, target: [10, 20], at: 0 };
  const p = cameraPose(v);
  const cam = new PerspectiveCamera(30, 1, 1, 100000);
  cam.position.set(...p.position);
  cam.rotation.set(p.pitch, p.yaw, 0, "YXZ");
  cam.updateMatrixWorld();
  const c = new Vector3(10, 0, 20).project(cam);
  assert.ok(Math.abs(c.x) < 1e-9 && Math.abs(c.y) < 1e-9);
});

test("reveal ordering is monotonic in straight-line distance from the origin", () => {
  const pts: number[] = [];
  for (const b of scene.buildings) pts.push(b.rings[0][0], b.rings[0][1]);
  const origin: [number, number] = [-200, 300];
  const md = maxCornerDistance(scene.bounds, origin);
  const t = revealTimes(pts, origin, md);
  const order = [...t.keys()].sort((i, j) => t[i] - t[j]);
  let prev = -1;
  for (const i of order) {
    const d = Math.hypot(pts[2 * i] - origin[0], pts[2 * i + 1] - origin[1]);
    assert.ok(d >= prev - 1e-6);
    prev = d;
  }
  assert.ok(Math.max(...t) <= 3.5 + 1e-6 && Math.min(...t) >= 0);
  assert.equal(riseAt(0, 1), 0);
  assert.equal(riseAt(5, 1), 1);
});

test("height split matches the generated scene stats; unknown heights are one neutral value", () => {
  const s = heightSplit(scene.buildings);
  assert.equal(s.known, scene.stats.height_known);
  assert.equal(s.unknown, scene.stats.height_unknown);
  assert.equal(s.known + s.unknown, scene.buildings.length);
  const unknownHeights = new Set(scene.buildings.filter((b) => !b.heightKnown).map(heightOf));
  assert.deepEqual([...unknownHeights], [UNKNOWN_HEIGHT_M]);
  for (const b of scene.buildings) if (b.heightKnown) assert.ok(Number.isInteger(b.floors) && (b.floors as number) > 0);
});

test("building categories map through location ids only", () => {
  const cats = buildingCategories(
    [{ loc: "loc_a" }, { loc: null }, { loc: "loc_missing" }, { loc: "loc_b" }],
    [{ id: "loc_a", category: "academic" }, { id: "loc_b", category: "health" }],
  );
  assert.deepEqual([...cats], [0, -1, -1, 7]);
});

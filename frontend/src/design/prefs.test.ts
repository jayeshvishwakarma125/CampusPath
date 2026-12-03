import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseTier, parseMotion, resolveMotion } from "./motionPref.ts";
import { resolveTheme } from "./theme.ts";
import { MAP_PALETTES, UI_PALETTES } from "./mapPalette.ts";

test("chooseTier: full / calm / poster", () => {
  assert.equal(chooseTier({ webgl: true, reduced: false }), "full");
  assert.equal(chooseTier({ webgl: true, reduced: true }), "calm");
  assert.equal(chooseTier({ webgl: false, reduced: false }), "poster");
  assert.equal(chooseTier({ webgl: false, reduced: true }), "poster");
});

test("motion precedence: URL > stored > OS", () => {
  assert.deepEqual(resolveMotion({ url: "full", stored: "reduced", osReduced: true }), { reduced: false, source: "url" });
  assert.deepEqual(resolveMotion({ url: "reduced", stored: "full", osReduced: false }), { reduced: true, source: "url" });
  assert.deepEqual(resolveMotion({ url: null, stored: "reduced", osReduced: false }), { reduced: true, source: "stored" });
  assert.deepEqual(resolveMotion({ url: "bogus", stored: "full", osReduced: true }), { reduced: false, source: "stored" });
  assert.deepEqual(resolveMotion({ url: null, stored: null, osReduced: true }), { reduced: true, source: "os" });
  assert.deepEqual(resolveMotion({ url: null, stored: "junk", osReduced: false }), { reduced: false, source: "os" });
  assert.equal(parseMotion("FULL"), null);
});

test("theme precedence: stored > prefers-color-scheme > dark", () => {
  assert.equal(resolveTheme("light", false), "light");
  assert.equal(resolveTheme("dark", true), "dark");
  assert.equal(resolveTheme(null, true), "light");
  assert.equal(resolveTheme("x", false), "dark");
});

test("palettes keep the identity colours", () => {
  assert.equal(UI_PALETTES.dark.bg, "#171A24");
  assert.equal(UI_PALETTES.light.bg, "#F4F1EA");
  for (const t of ["dark", "light"] as const) {
    assert.equal(MAP_PALETTES[t].routeCore, "#C5F36B");
    assert.equal(Object.keys(MAP_PALETTES[t].categories).length, 8);
  }
});

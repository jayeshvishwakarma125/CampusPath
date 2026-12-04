import { test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_HEX, MIDNIGHT, contrast, paletteReport } from "./palette.ts";
import { easeSettle, easeTravel } from "./easing.ts";

test("every category colour has ≥ 4.5:1 contrast on Midnight (text-level)", () => {
  for (const [k, hex] of Object.entries(CATEGORY_HEX)) {
    if (k === "uncategorised") continue;
    assert.ok(contrast(hex, MIDNIGHT) >= 4.5, `${k} ${contrast(hex, MIDNIGHT).toFixed(2)}`);
  }
});

test("category shapes are all distinct (colour is never the only cue)", () => {
  assert.equal(paletteReport().shapesDistinct, true);
});

test("palette report is computed for normal vision and three CVD simulations", () => {
  const r = paletteReport();
  for (const v of ["normal", "protanopia", "deuteranopia", "tritanopia"] as const) {
    assert.ok(Number.isFinite(r.minDeltaE[v].d) && r.minDeltaE[v].d > 0, v);
  }
  // record in output for docs/ui_redesign_notes.md
  console.log(JSON.stringify({
    contrast: Object.fromEntries(r.contrasts.map((c) => [c.k, +c.ratio.toFixed(2)])),
    minDeltaE: Object.fromEntries(Object.entries(r.minDeltaE).map(([k, v]) => [k, `${v.a}/${v.b} ${v.d.toFixed(1)}`])),
  }));
});

test("easing curves are monotonic and hit 0 and 1", () => {
  for (const f of [easeSettle, easeTravel]) {
    assert.equal(f(0), 0);
    assert.equal(f(1), 1);
    let prev = 0;
    for (let i = 1; i <= 100; i++) {
      const v = f(i / 100);
      assert.ok(v >= prev - 1e-9, `non-monotonic at ${i}`);
      prev = v;
    }
  }
});

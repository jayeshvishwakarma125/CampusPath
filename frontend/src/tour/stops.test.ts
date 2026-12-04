import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveStops, samePreviewComponent, type StopLocation } from "./stops.ts";

const L = (id: string, name: string, status = "snapped", rc: string | null = "rc0"): StopLocation =>
  ({ id, name, category: "civic", anchor: [0, 0], snap: { status, routable_component_id: rc } });

test("stops resolve by exact unique name and are dropped otherwise", () => {
  const r = resolveStops(
    [L("a", "Mandir"), L("b", "Health Centre"), L("c", "Health Centre"), L("d", "Open Air Theatre", "non_main_routable_component", "rc5"), L("e", "Old Shopping Complex", "snapped", "rc3"), L("f", "mandir")],
    ["Mandir", "Health Centre", "Open Air Theatre", "Old Shopping Complex", "Missing"],
  );
  assert.deepEqual(r.accepted.map((l) => l.id), ["a"]);
  assert.deepEqual(r.dropped.map((d) => d.name), ["Health Centre", "Open Air Theatre", "Old Shopping Complex", "Missing"]);
});

test("route previews never cross routable components", () => {
  assert.equal(samePreviewComponent(L("a", "x"), L("b", "y")), true);
  assert.equal(samePreviewComponent(L("a", "x"), L("b", "y", "snapped", "rc2")), false);
  assert.equal(samePreviewComponent(L("a", "x"), L("a", "x")), false);
});

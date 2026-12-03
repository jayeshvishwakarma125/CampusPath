# UI redesign "The Line": notes

Branch `ui-redesign`. Baseline: `main` = `campuspath-v1-complete` = `483eb3a259a564ae77526ae95c8e43e5f99151f1`.
Scope: `frontend/`, `scripts/build_landing_scene.py`, this file. Engine, backend, contracts, data and the API are untouched
(`git diff --stat main..HEAD -- engine backend contracts data reference iitk-3d-map-main iitk-3d-map-main.zip docs/contracts.md` is empty).

## Baseline (Phase 0, before redesign)

| Check | Result |
|---|---|
| `npm run build` | clean; `index.js` 323.69 kB (104.51 kB gzip), `index.css` 13.22 kB (3.71 kB gzip) |
| `python -m unittest discover -s tests` | 89 run, OK |
| `node scripts/ui_smoke.mjs` | 50 passed, 0 failed |
| `node scripts/api_ui_calls.mjs` | 47 passed, 0 failed |

## Safeguards

**S1, opening reveal.** `engine/src/protocol.cpp` `op_trace`: `needs_to = algo == "dijkstra" || algo == "astar"`, then
`require(params, "to")`. Live call `POST /api/algorithm/trace {"algorithm":"dijkstra","from":{"location_id":"loc_building_2"}}`
→ `{"ok": false, "error": {"code": "INVALID_REQUEST", "message": "missing field 'to'"}}`. A full-campus Dijkstra is not
available, so the hero reveal is a **geometric reveal**: straight-line distance from the PK Kelkar Library anchor, computed
client-side and credited as "opening animation is a geometric reveal, not an algorithm run". BFS is not used for it.
Real Dijkstra/A* traces (with `to`) are used in Chapter 4 and in the Lab.

**S2, heights.** `python scripts/build_landing_scene.py` → `frontend/public/landing_scene.json` (120,487 bytes, 26.7 kB gzip;
two runs byte-identical, SHA-256 `18fa2f9b…455568`; `--check` verifies). 623 buildings: **170 height known**, **453 unknown**
(19 runtime-added + 434 campus.json buildings with no `l`); 0 ring mismatches. Floors histogram: 1:47, 2:42, 3:44, 4:19, 5:6,
6:4, 7:7, 8:1. Unknown buildings are neutral, dimmer, fixed-height blocks. The vertical scale is stylised.

**S4, tour stops** (live `/api/locations`, exact unique name, `snapped` + `rc0`): all six accepted:
PK Kelkar Library `loc_building_2` (academic), Institute Swimming Pool `loc_place_0` (sports), Open Air Theatre `loc_place_15`
(civic), Old Shopping Complex `loc_building_583` (shop), Mandir `loc_place_51` (worship), Health Centre `loc_place_5` (health).
Dropped: none. The resolution is repeated at runtime; a stop that fails is dropped silently from the tour.

## Palette check (computed by `src/design/palette.test.ts`)

WCAG contrast on Midnight `#171A24`: academic 7.26, hostel 8.51, food 8.58, shop 9.35, sports 9.01, civic 8.86, worship 13.86,
health 15.24 (all ≥ 4.5). Minimum pairwise CIE76 ΔE: normal academic/hostel 19.1; protanopia shop/civic 6.9;
deuteranopia sports/civic 5.1; tritanopia hostel/civic 9.9. Some pairs are close under colour-vision deficiency, so every
category also has its own glyph shape (square, hexagon, circle, diamond, triangle, ring, star, cross). Colour is never the
only cue.

## Decisions

* Fonts are self-hosted via @fontsource (Instrument Serif, Inter Tight Variable, JetBrains Mono Variable). Only the latin
  subsets are fetched (unicode-range).
* Node tests use `node --test "src/**/*.test.ts"` (Node 24 type stripping). Test files are excluded from `tsc`.
  Modules imported by tests are pure and use erasable syntax only.

## Parity checklist (must keep working)

search + keyboard · select place · info card + nearby · category filter · from/to via search and map pick · swap ·
Dijkstra/A* · route draw + summary numbers · step focus · block/unblock + auto recalculation + clear · closed-roads toggle ·
error states (same location, unreachable, no route after blocking, network/server) · far_from_network and non-main
messaging · About/credits · zoom/pan/fit · phone layout.

## Budgets

Landing chunk ≤ 250 kB gzip; the workspace chunk must not contain three.js (`WebGLRenderer` only in the landing chunk).

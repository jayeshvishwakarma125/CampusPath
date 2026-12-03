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

## Phase 1: landing

* Lazy `Landing` chunk 572.4 kB raw / **147.95 kB gzip** (budget 250 kB) + 6.1 kB CSS. Main chunk 322.4 kB / 104.4 kB gzip.
  `WebGLRenderer` appears only in the Landing chunk.
* Scene: one merged building geometry (unit-height walls, roofs and contact footprints; height, reveal time, category
  and building index as attributes), one `LineSegments` for all 5,604 edges, a lime ribbon for the chapter-3 route and
  `Points` for the chapter-4 traces. Picking unprojects the pointer to y = 0 and reuses `World.buildingAt`
  (grid + point-in-polygon).
* Reveal: geometric (S1). Roads and buildings start at straight-line distance from PK Kelkar Library / max corner
  distance × 3.5 s; buildings rise in 0.7 s; CTAs are live at 0.6 s; any click, scroll, wheel or key skips the reveal.
* Chapter 3 route: PK Kelkar Library → Institute Swimming Pool (first two accepted stops in the same component), from
  `/api/route`. Chapter 4: real Dijkstra and A* traces for the same pair (1,341 vs 552 nodes expanded at the time of writing,
  read live), played in sync by event count.
* Views (`src/landing/views.ts`): spans and targets are fractions of the data bounds, fitted to the viewport aspect
  (portrait widens the span). Keyframe positions follow the real section offsets.
* Browser checks (headless Chrome over CDP, software WebGL/SwiftShader): 3D mode, counts equal the API, route and trace
  numbers equal the API, credits, chapter index, hidden-tab pause (visibility simulated), 5× enter/leave → WebGL
  contexts 0 in the workspace every time, phone overflow, "Find a destination" focuses search, reduced motion → poster,
  no console errors. Frame rate under SwiftShader: 30–60 fps at 1440×900 (indicative only). On slower runs the
  performance guard (>24 ms average) switches picking off, as designed. Picking is then verified at 760×520.

## Phase 2: workspace

* The tabs are gone. Modes: browse → place → route (`data-mode` on `.ws`); the Lab is separate. Omnibox ("Where to?", `/`),
  category chips with real counts, place card (right), route ticket (bottom-left; on phones a three-snap sheet), and a
  control rail (zoom, fit, closed roads, block mode, Lab, About) with Home at top-left.
* Map: category glyph markers (shape per category), italic serif names for unlinked buildings at zoom, quieter
  buildings and roads. The route is a lime stroke with a paper casing, drawn linearly in 900 ms. Then a walker dot loops
  at a compressed pace from `total_time_s` (1 walking minute ≈ 0.6 s, clamped 2.5–16 s); reduced motion: no dot.
  Blocked pathways are hatched red. After a recalculation the old route stays as a 25% ghost.
* The recalculation banner shows the real difference between the two responses (`routeDiff`: distance and time
  deltas from their own totals; identity = edges + snapped end edges).
* Fits frame their target inside the area left free by the visible panels (measured insets).
* Parity checklist, all verified once in `scripts/ui_smoke.mjs` (headless Chrome): search + keyboard ✔, `/` shortcut ✔,
  select place (list, search, map click) ✔, info card + nearby ✔, category filter ✔, from/to via place card, search and
  map pick ✔, swap ✔, Dijkstra/A* ✔, route draw + summary numbers equal the API ✔, step focus + fit route ✔,
  block/unblock + auto recalculation + diff numbers + clear blocks ✔, closed-roads toggle ✔, errors: same location ✔,
  unreachable ✔, no route after blocking (API check) ✔, network error ✔ and server error ✔ (injected in the browser),
  far_from_network ✔ and non-main-component ✔ messaging, About/credits ✔, zoom/fit ✔ (pan via drag is exercised by the
  map-click tests), phone layout (390×844) ✔.

## Phase 3: Algorithm Lab

* Full-screen mode over the same map canvas (base network at 12%), a top bar, a right ledger and a bottom timeline dock.
  States are replayed only from engine events: frontier = lime ring; finalised = filled on a sequential ramp by
  finalisation order (BFS: by hop level); examined edges flash in paper for a short window, then stay faint; the current node
  is enlarged with its id and the value its event carries; the final path is lime. DFS draws its traversal tree
  (parent = the node whose `examine` discovered it before its last push) and marks backtracks. Components use the
  Okabe–Ito palette, with rc0 muted and non-main components emphasised; the legend lists real node counts.
* Dock: reset, step back/forward, play/pause, jump to end, speed (step-only, 30 … 8,000 ev/s), a scrubber over an
  event-type density strip (push/pop/examine/relax/settle; `comp` counted as settle), and per-event captions from the type
  and real values. Keyboard: Space, ←/→, [ ], Esc. Reduced motion: step-only speed, traces open at their final state,
  play disabled until a speed is chosen.
* Compare: two synchronised canvases (shared camera; "same step count" or "each to its finish"). The verdict line is
  built only from the two responses (nodes expanded with %, edges examined, equal-cost check); no speed claims.
* `world.ts` / `trace.ts` use erasable syntax and explicit `.ts` imports so node tests run the real decoder;
  decoding is unchanged. New visual fields: settle rank, DFS parent/backtracks, component counts, current event.
* Truncation: the "showing the first N events" note is wired, but no real trace reaches the 50,000-event cap from
  the UI (largest: DFS, 26,176 events), so it is covered by the API check (`max_events: 10`) only.

## Phase 4: tour, transitions, integration

**S3, handoff (measured, not assumed).** `src/transitions/handoff.ts`: `mapCameraFor(view, viewport)` gives the 2D camera
for the landing's final top-down view, and `alignmentError(points, camera, mapCam, viewport)` projects real points through
the three.js camera and the MapView transform. Reference set: 623 building centroids + 375 location anchors.
`handoff.test.ts` (node, three.js math only), max / mean error in CSS px over the on-screen points:

| Viewport | max | mean | points |
|---|---|---|---|
| 1440×900 | 4.69e-13 | 2.77e-13 | 822 |
| 1024×768 | 3.41e-13 | 2.14e-13 | 781 |
| 390×844 | 3.46e-13 | 2.56e-13 | 862 |
| 844×390 | 2.05e-13 | 1.17e-13 | 830 |

The same test confirms that an oblique (70°) view fails the 2 px budget, so the check can fail. At runtime the landing
measures again with the live scene camera at the end of the descent and records it in
`document.documentElement.dataset.handoff`. Observed in headless Chrome: `geometric (max 4.69e-13 px over 822 points at
1440x900)` and `geometric (max 3.46e-13 px over 862 points at 390x844)`. **Mode: geometric handoff.** Crossfade
(≈300 ms, matching background) is used when WebGL is unavailable, under reduced motion (200 ms fade), or if the runtime
measurement exceeds 2 px.

* Descent: the camera moves to the 90° view in 900 ms while extrusions flatten (700 ms, from 200 ms); overlays fade;
  then the workspace opens at the handed-off camera and its chrome staggers in (omnibox 50 ms, controls 100 ms,
  Home 150 ms). Home reverses: the landing starts top-down and flat, then rises to the opening view.
* Tour: the six S4 stops, resolved at runtime; 1.6 s camera flights (`easeTravel`); cards show only name, category, and
  hours/website when present, plus straight-line nearby places. A walk preview comes from `/api/route` only between stops
  in the same routable component (`samePreviewComponent`), with errors shown through the shared messages. Progress dots,
  Previous/Next, Skip tour, Exit (Esc), ←/→ keys; jump cuts over the poster under reduced motion. "Directions here" opens
  the workspace with the destination preset.
* Accessibility pass: omnibox is a combobox with active-descendant; ticket fields are labelled; tour is a labelled
  dialog with labelled dots and focus on Next or Directions; Lab transport buttons have aria-labels and keyboard shortcuts;
  focus rings use lime.

## Bundle sizes (baseline → final)

| Chunk | Baseline (Phase 0) | Final |
|---|---|---|
| main JS | 323.69 kB / 104.51 kB gzip | 343.93 kB / 111.81 kB gzip |
| Landing JS (lazy, three.js) | — | 575.69 kB / 148.87 kB gzip (budget 250 kB) |
| CSS | 13.22 kB / 3.71 kB gzip | 40.88 kB / 10.54 kB gzip + 8.67 kB / 2.31 kB (landing) |
| landing_scene.json | — | 120.5 kB / 26.7 kB gzip |

Fonts are separate woff2 files; only latin subsets are requested. `WebGLRenderer` appears only in the Landing chunk.

## Final checks (each run once)

`npm test` 32/32 · `npm run build` clean · `python -m unittest discover -s tests` 89 OK · `node scripts/ui_smoke.mjs`
108/108 (4 intentional API 4xx counted separately; landing 59 fps under SwiftShader) · `node scripts/api_ui_calls.mjs`
47/47 · `build_landing_scene.py --check` up to date · protected diff empty.

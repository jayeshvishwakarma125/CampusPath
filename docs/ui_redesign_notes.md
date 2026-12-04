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

# Refinement

Baseline for the refinement: branch `ui-redesign`, HEAD `bda24ec40051bf0f5730b21571179cc06acd900b`; `main` and
`campuspath-v1-complete` both `483eb3a259a564ae77526ae95c8e43e5f99151f1`; UI phase commits `3d81d4e`, `6960f66`, `6817842`,
`08384d5`, `bda24ec`.

## R0: diagnostics, motion modes, theme foundation, contrast

**Landing diagnostics.** The landing root carries `data-landing-mode="full|calm|poster"` and
`data-landing-reason="ok|reduced-motion|no-webgl|chunk-error|scene-error|override"`, and logs
`[landing] mode=… reason=…` (console.info). A failed landing chunk renders a static landing (`chunk-error`) that still
enters the workspace.

*Actual environment (this machine):* Windows "Animation effects" is **on** (`SPI_GETCLIENTAREAANIMATION = True`), so
Chrome reports `prefers-reduced-motion: no-preference`. Headless Chrome reports `reducedMotion: false`, `webgl2: true`,
and the landing selected the 3D scene (now `mode=full reason=ok`). Reduced motion was **not** the cause here. On this
machine the "static poster" impression comes from the 3D scene itself: the hero view is almost top-down, it barely moves
until the user scrolls, and its dark palette reads as a flat poster. That is R3 work. If another browser shows the real
2D poster, the new attributes name the reason (`no-webgl` for a blocked GPU/WebGL, `reduced-motion`, or an error).

**Motion.** `chooseTier({webgl, reduced})` → `full` (WebGL, full motion), `calm` (WebGL, reduced: 3D scene, no reveal,
the camera cuts to the chapter in view, no camera flights), or `poster` (no WebGL or scene error). Reduced resolves as:
`?motion=full|reduced` > stored `campuspath.motion` > OS. Controls: landing footer (chapter 5) and the About panel.
`<html data-motion>` drives CSS; framer-motion and canvas code read the same resolved value.

**Theme.** `src/design/theme.ts` (`getTheme`, `setTheme`, `onTheme`, `useTheme`): stored `campuspath.theme` >
`prefers-color-scheme` > dark. An inline script in `index.html` sets `<html data-theme>`, `color-scheme` and
`theme-color` before first paint. Semantic tokens (`--bg`, `--surface`, `--text`, `--text-2`, `--border`, `--on-lime`,
`--lime-text`, `--focus`, `--cat-*`) have dark defaults and light overrides in `tokens.css`. The v1 tokens keep their
values, and the landing pins the dark set, so it stays dark. Workspace, Lab and About use the semantic tokens. The toggle
(sun/moon) sits in the control rail; `T` toggles except while typing. Canvas maps switch palettes with a 240 ms
snapshot crossfade (`--ease-settle`; instant with reduced motion). The descent into the workspace fades the map in from
Midnight over 240 ms. A theme change does not touch the camera, selection, route, blocks or Lab state.

**Palettes.** `src/design/mapPalette.ts` holds the UI and map palettes from the brief, plus a route casing and Lab ramps
per theme. Category colours reach SVG glyphs through `--cat-*` and canvas markers through the palette. The light road
fills are white on a near-white ground, so roads now get a casing pass in both themes. Values changed from the brief to
meet thresholds (also in `ADJUSTED`):

| Theme | Key | Brief | Shipped | Failing check |
|---|---|---|---|---|
| light | buildingFill | #D8D2C3 | #C9C3B5 | fill / ground 1.21 < 1.4 → 1.41 |
| light | buildingEdge | #8F8977 | #898472 | edge / ground 2.80 < 3 → 3.00 |
| light | roadCasing | #BDB7A6 | #A8A394 | tier 1 fill 1.25 and casing 1.61 < 2 → casing 2.02 |
| light | food | #D9772B | #C56C27 | marker / ground 2.54 < 3 → 3.04 |
| light | shop | #1F9E92 | #1D9388 | 2.65 < 3 → 3.02 |
| light | worship | #B8932A | #A08025 | 2.32 < 3 → 3.00 |

Added (not in the brief): route casing dark `#F4F1EA` / light `#3F5A00` (light: lime core inside a dark olive casing,
6.4:1 on the ground); Lab ramps dark `#5B72F2 → #8FA2FF → #F3F0E8`, light `#4A5FD6 → #2C3A7A → #171A24`. The old ramp's
first stop `#2C3A7A` failed 3:1 on the dark ground.

**Contrast.** `node scripts/check_contrast.mjs`: 58/58 required checks pass in both themes, and tokens.css matches the
palette. Road tiers are judged by the stronger of fill/ground and casing/ground (light roads are delineated by their
casing). Translucent surfaces are composited over the map ground before measuring. "Route core / casing" is printed as
INFO only (not a brief threshold).

**Geographical inventory (real data).** `map_geometry.json`: 5,604 edges. `road_type` counts: residential 3,690 ·
footway 605 · service 512 · cycleway 230 · unclassified 150 · tertiary 109 · secondary 87 · trunk 72 · corridor 52 ·
steps 35 · track 25 · living_street 21 · path 15 · trunk_link 1. Edges with a `road_name`: 374 (50 distinct names).
Default-blocked edges: 34. Pathways: 2,539 (230 named). Buildings: 623 (604 campus_json + 19 runtime-added; 199 named;
185 linked to a location). Areas: 120, by type: park 27, resid 25, pitch:basketball 15, parking 9, pitch:volleyball 8,
pitch:tennis 7, wood 5, water 4, sports 4, retail 3, pitch:badminton 3, pitch:soccer 2, pitch 1, apron 1,
pitch:field_hockey 1, track 1, solar 1, pitch:roller_skating 1, bleachers 1, pitch:squash 1. `campus.json` also holds
rails 3, lamps 23, trees 20, dpts 267 (entrance points), dlines 54, lanes 58, util 64 and links 51. It has no labels,
points or walks, and runway/taxiway roads are excluded from the graph. These extra layers are not in `/api/map`.
Tier mapping from real `road_type` values only: **tier 1** trunk, trunk_link, secondary, tertiary (269 edges);
**tier 2** residential, unclassified, service, living_street, track (4,398); **tier 3** footway, cycleway, path (850);
**steps** 35 and **corridor** 52 as their own styles (today `world.ts` folds them into tier 3; R1).

**Verification (R0).** `npm test` 36/36 (adds tier, motion-precedence, theme-precedence and palette tests) · build
clean (main 114.78 kB gzip, landing 148.87 kB gzip) · contrast 58/58 · R0 browser harness (headless Chrome, outside the
repo) 23/23: full/ok, `?motion=reduced` → calm/override, OS reduced → calm/reduced-motion, `?motion=full` beats OS reduced,
stored preference via the footer control, URL beats stored, OS fallback, `--disable-webgl` → poster/no-webgl, landing
dark in either theme, OS light → light, `T` ignored while typing, toggle keeps camera + selection + route + blocks + Lab
position, light surfaces + meta theme-color, toggle ARIA state, persistence after refresh, `data-theme` present before the
bundle runs, About themed with the motion control, omnibox list above the chips, no console errors.
`scripts/ui_smoke.mjs` (unchanged; outside the R0 scope): workspace + Lab phases 84/84. The full run stops at its old
assertion "reduced motion shows the 2D poster" because R0 deliberately serves the calm 3D tier under reduced motion.
That expectation needs updating when the script is in scope. `api_ui_calls.mjs` 47/47; `python -m unittest` 89 OK.

## R1: navigation map

**Shared renderer.** `src/map/base.ts` `drawBase(ctx, camera, palette, opts)` draws only the static geography: ground,
areas (other/green/water), a decorative 2 × 3 px building shadow, building fills with category tints (mix 0.28 dark /
0.35 light, via `building.location_id → category`), a north-west edge highlight, 1 px building edges, road casings, then
fills (tier 3 → 1), dashed steps `[2,2]` and corridors `[5,3]`, and optional closed roads. That is 8 road strokes, all
batched Path2D. Every `MapView` (workspace, Lab main canvas, Lab compare canvases) renders it into an offscreen cache with a
20% margin, scales and translates the cache during gestures, and rebuilds when the camera settles (120 ms) or when the
theme, closed-roads setting, Lab dimming or tints change. Overlays stay in `MapView`: selection/hover, blocked
hatching, trace, ghost + route + walker, step focus, markers, labels, pins, tooltips. The relief is decorative and
implies no building height.

**Road tiers (real data).** No trunk/secondary/tertiary edge carries a name, so tier 1 = those major vehicular types
(269 edges) plus every vehicular edge of a named road whose named length is ≥ 1 km: 6th Avenue (3.0 km), IIT Kanpur Main
Road (1.75 km), 4th Avenue (1.6 km). The 1.38 km "IITK Academic Area Corridors" is a footway and stays tier 3. Tier 2 =
residential, unclassified, service, living_street, track. Tier 3 = footway, cycleway, path. Steps (35) and corridors
(52) are separate. Widths: 7 / 4.5 / 2 m clamped to 2.5–12 / 1.6–8 / 1–3.5 px; casings +2 / +2 / +1 px. Band-B road
names use each tier-1 name's longest straight pathway (chord ≥ 95% of its length: 282 / 184 / 209 m), since single edges
(≤ 241 m) rarely reach 120 px in band B.

**Labels.** Bands A < 0.35 ≤ B < 0.9 ≤ C ≤ 2.5 < D px/m. A: ≤ 12 landmark labels, 28 px separation, no ordinary markers.
B: ≤ 40 labels, tier-1 road names, 14 px markers (place-kind locations). C/D: ≤ 120 labels incl. unlinked named
buildings, 16 px markers. Instrument Serif italic 13 / 14 px with a 3 px ground-colour halo. Priority = category weight ×
(1 + log1p(footprint area / 50)). Placement is greedy, deterministic (forced selection first, then priority, then id)
and also avoids UI panels and other markers. With a category filter, other markers drop to 15% opacity; buildings are
not re-tinted.

**Camera.** Cursor-centred wheel zoom settling over 160 ms; pan inertia (τ ≈ 325 ms, stops below 4 px/s); double-click
×2; pinch; `+`/`−` and arrow keys (not while typing, not in the Lab where arrows step events); scale clamped to
0.8 × campus-fit … 12 px/m. `src/map/fit.ts` `fitBounds(bounds, viewport, occluders)` frames the campus core (building
rings + location anchors, no roads or outskirts). Every occluder overlapping the free area is cut from one side; all
combinations are tried and the largest scale wins. 24 px padding, 480 ms `easeTravel`, instant with reduced motion.
Occluders are the measured DOM rectangles (Home, omnibox, chips, controls, scale bar, ticket, place card, phone sheet,
Lab panels). Programmatic fits wait two frames so a newly grown panel is measured first. On phones the controls form one
row under the chips, so the map keeps its full width.

**Scale bar** above the ticket (hidden on phones): the brief's 50/100/200/500 m leave gaps (e.g. 0.7–0.8 px/m), so the
lengths are 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 500, 700, 1000 m. Every scale from 0.08 to 12 px/m gets an
80–140 px bar (unit-tested), labelled "map metres, not surveyed".

**Verification.** `npm test` 43/43 (adds road tiers on real data, widths, bands, scale bar, label collisions, real
category counts = 375, `fitBounds` at 1440/1920/390 with ≥ 85% fill and no overlap, palette thresholds). R1 browser harness
(headless Chrome, outside the repo; 1440×900, 1920×1080, 390×844 × dark/light) 80/80: core fill 0.88–0.94 of the free
area, no panel over the campus core, band A 12 landmarks and 0 markers, band B road names where eligible and ≤ 40
labels, detail band after selection, hit-testing selects Kelkar (mouse and touch), cursor-centred wheel zoom (Δ < 0.5 m),
fitted route clear of every panel, ticket contents, scale bar, 44 px controls with 8 px gaps, one 36 px chip row summing
to 375, no overflow, no console errors. Pan probe (SwiftShader): 59 cache blits / 1 rebuild, median frame 16.7 ms. R0
harness 23/23, `ui_smoke --phase ws` 84/84, API 47/47, contrast 58/58, Python 89 OK.

## R2: Algorithm Lab on the campus map

**Endpoint mismatch (A1), root cause.** The Lab always used the workspace's real `from` / `to` state; the ticket
*field* was wrong. `SearchBox` only copied its `value` prop into the input while `editing` was false, and `editing`
stayed true after typing without choosing a suggestion. Typing "Academic Affairs Building" and then picking a point on
the map set `from = { kind: "point", point: (-825, -91) }`, but the field kept the typed text, so the ticket read
"Academic Affairs Building" while the route and the Lab used the map point. Reproduced in Chrome (field "Academic
Affairs Building", Lab "Map point (-929, 260)"). Fix: any external `value` change replaces typed text; leaving a
controlled field (outside click, Tab, Esc) without choosing restores the real endpoint's label. The Lab receives
`labEndpoints({from, to}, lastValidRoutePair)`: the workspace objects themselves (or, if the ticket is incomplete, the
last pair that produced a route), so its trace requests carry the same `location_id` / `point` as the route request
(unit test + browser check of the recorded request bodies).

**Shared base, full opacity.** The `dim` wash is gone from `drawBase` and `networkDim` from `MapView`; the Lab draws
the same cached base as the workspace (buildings, tiers, green, water) plus place and road labels (category markers
hidden). New `buildings: "solid" | "outline"` option (Lab overflow menu, default solid). The Lab may zoom out to 0.5 ×
the whole-data fit (the workspace keeps 0.8 × the campus core) so BFS / DFS / Components networks fit.

**Trace rendering.** Every stroke is a real graph edge from `/api/map` (`edgeXY` by edge id; examined / relaxed ids
checked against `/api/map` in the browser, 0 unknown). Examined edges at 50% and finalised tree edges (Dijkstra / A*:
last relaxing edge before the settle; BFS: the edge before the first enqueue; DFS: the edge before the settled push) at
100%, width = the road's own tier width × 1.15 (same `world.edgeTier` as the workspace). They go to an offscreen trace
layer that is painted incrementally (only events since the last frame), scaled during gestures and rebuilt when the
camera settles. Six-stop OKLCH ramp (hues 262 → 300 → 335 → 15 → 40 → 75, C 0.16): dark L 0.55 → 0.85; light ends at
0.45 but starts at **0.61, not 0.75**, because 0.75 is ≈ 1.9:1 on the light ground (each stop ≥ 3:1; amber chroma
reduced to 0.094–0.128 where sRGB cannot reach 0.16). The ramp spans what is finalised *so far* (normaliser quantised
×1.08), so mid-run screenshots show the whole progression. Frontier: lime 6 px rings at ≥ 0.9 px/m, below that only
the current expansion's pushes; settled discs only at ≥ 0.9 px/m (2–5 px); current node 9 px with its real road or
nearest place name; examined edges flash paper for 120 ms (never with reduced motion); final route = the engine's
route geometry, lime core + theme casing, endpoint buildings outlined 2 px lime once reached. Components: Okabe–Ito
for non-main components (edges whose two ends share the label), main component neutral. DFS backtrack ticks.

**X shapes / long stroke (investigated).** Graph edges in this data are straight segments (`edges.json` length =
chord). The long straight lower-left strokes are real long edges, e.g. `e_1102_10` (540 m residential) and the
`e_266_*` tertiary road; they follow the drawn road. All 4,785 DFS tree links and every final-path pair are real
edges, and the 79 edge pairs that cross without a shared node are level-separated footways at z ≥ 40 (none in the
top-left). The X-like marks in the old Lab came from rendering: parent → child chords, backtrack squares and frontier
rings drawn over a 88%-dimmed base. The new renderer draws edges only along `edgeXY` and replaces squares with ticks.
Data note: `e_1102_23` and `e_587_33` share identical geometry (two source ways).

**Layout (A3).** Bar: Exit · segmented control (Dijkstra, A*, BFS, DFS, Components, Compare) · From → To chips ·
`?` hotkeys · `⋯` (buildings, BFS hop limit). No Run button: entering, switching algorithm or changing inputs requests a
fresh trace at event 0, paused. 72 px dock (reset, back, 44 px lime play, forward, speed 1×/4×/16×/64×/256× of 60 ev/s,
scrubber with neutral 60% progress and a lime thumb, event count), 12 px density strip above it (≤ 200 bins, ink at 40%;
counts finalising events per slice, because plain event counts are constant per slice and drew a solid block). 320 px
ledger (2 × 2 tiles, events / heap pushes, legend, aria-live caption when paused), collapsed by default below 1280 px;
toggling refits in 300 ms. Controls (zoom, fit, theme) 12 px left of the ledger or 16 px from the edge, above the
strip (32 px above the dock, since the strip occupies the 16 px band). Phones: algorithm sheet, two-row dock,
ledger sheet with a 64 px peek. Camera saved on entry, restored on exit.

**Road-tier audit.** R1 summed lengths per name. R2 identifies long named roads by connected geometry (union–find over
same-name vehicular edges sharing end points). Result on the real data: identical classification (0 of 5,604 edges
differ, 389 tier-1); 6th Avenue, IIT Kanpur Main Road and 4th Avenue are each one connected run; no same-name
vehicular neighbours differ in tier; deterministic under input reordering. The workspace and the Lab both read
`world.edgeTier`.

**Checks.** Unit 51/51 (endpoint consistency, reducer, captions, density, compare sync and verdict, ramp, difference
view, tier audit). Browser harness 140/140 at 1440×900, 1024×768 and 390×844 in both themes (budgets at 1440: open
23.9%, collapsed 12.8%; 1024 with the ledger opened 34.0%, default collapsed 15.8%; phone map 71.6% of the height, no
overflow). R0 harness 23/23, R1 harness 78/78, API 47/47, contrast 58/58, Python 89. `ui_smoke.mjs` (unchanged, out of
scope): 34 passed, then stops at its "Run Dijkstra" button, which R2 removes by design. Playback probe (SwiftShader):
Dijkstra 16× median frame 6.9 ms / p95 7.4; DFS 256× with a pan 7.0 / 13.8 (208 cached blits); full DFS repaint
(26,176 events) 14.6 ms.

**Outstanding for R4.** Workspace mobile controls: zoom buttons and two other controls are hidden on phones (only 6 of
8 controls show); not complete. The full `ui_smoke.mjs` run needs updating for the R0 calm tier and the R2 Lab.

## R3: landing scene and camera (`1f89052`)

**Scene** (`landing/scene.ts`, still plain three.js in the lazy `Landing` chunk). Real footprints and the same heights
as before (verified floors where recorded, one neutral height otherwise). Walls are shaded by their outward normal
against one sun direction (north-west), roofs are lit and lightly tinted by the building's category (only when the
building links to a location), and every building gets a contact footprint plus a plan-view drop shadow (south-east,
0.9 × height). The ground carries the dataset's real areas (green, water, other). Roads are ribbons at the R1 tier
widths in metres (7 / 4.5 / 2 m) with a minimum screen width, and distance fog adds depth. No shadow maps, bloom or
particles. The landing stays dark.

**Camera** (`landing/views.ts`, `Landing.tsx`). Six chapter keyframes (Open 64°/−32° establishing oblique, Place
40°/−14°, Discover, The Line, The Lab 58°/−20° over the Dijkstra trace, Close 90° top-down) expanded into the flown
track: Discover visits each accepted stop (highlighted building, emphasised label), The Line starts at the route start,
the Lab holds a slow orbit. Scroll is smoothed (τ 280 ms) and each segment uses a symmetric ease. On desktop the
compositions are framed to the right of the chapter cards. The last view is unchanged, so the geometric handoff is
exact.

**Route and algorithms.** The Line draws the engine's route geometry as a lime ribbon with a dark casing. The camera
follows the drawing head, turned towards the direction of travel but held within ±40° of the chapter azimuth. The Lab
chapter draws the engine's Dijkstra and A* traces along real edges (`/api/map` edge ids), with Dijkstra in the
Algorithm Lab ramp by settle order (normalised by the nodes settled so far) and A* in paper on top; the base is not
dimmed.

## R4: integration, mobile, accessibility

**Architecture (final).** Landing: lazy chunk with its own WebGL scene and three tiers. Full = reveal plus scroll
choreography; calm (reduced motion) = the same 3D scene with no reveal or camera flight and CTAs live at once; poster =
2D fallback, used only without WebGL or after a scene failure. Workspace: Canvas 2D `MapView` with the shared
`drawBase` (R1). Lab: the same canvas at full base opacity with an incremental trace layer (R2). The 3D → 2D handoff is
geometric when the measured alignment error is below the threshold, otherwise a crossfade (calm: always crossfade).

**Mobile controls.** Phones (≤ 760 px) show one right-aligned row of five 44 × 44 px buttons under the category chips:
Zoom out, Zoom in, Fit campus, Algorithm Lab, More. More opens a labelled menu with 44 px rows: Light theme (toggle),
Show closed roads (toggle), Block mode (toggle), About & credits. The menu closes on selection, Esc (focus returns to
More) or an outside tap. Checked at 390 × 844 and 320 × 640 in both themes: all targets 44 px, one row on screen, no
horizontal overflow. Desktop keeps the eight-button column. Lab phone targets (Exit, algorithm, chips, `?`, `⋯`,
transport, speed, map controls) were raised to 44 px; the phone dock is 112 px in two rows. At ≤ 360 px the From / To
chips keep 44 px and the keyboard-shortcut list moves from "?" into the `⋯` menu (no Lab control under 44 px and no
overflow at 320 × 640 or 390 × 844).

**Accessibility.** Theme toggles (workspace, phone menu, Lab) now have a stable name, "Light theme", with
`aria-pressed` for the state (before, a pressed button named "Switch to dark theme" contradicted itself). Landing chapter
index buttons carry `aria-current="step"` and a chapter name; category legend items get a visible focus outline. Already
in place and re-checked: native range scrubber with `aria-valuetext`, `aria-expanded` on Lab popovers and the More
menu, `aria-pressed` on chips and toggles, tour dots with `aria-current`, Esc closes popovers / sheets before exiting,
no hover-only actions (category highlight also on focus).

**R3 follow-ups.** The Discover → Line step (566 px per 120 ms sample) was a real discontinuity, not a sampling effect:
recorded every frame, a chapter jump moved the camera 1,015 px in one frame with single-frame spikes, because the
smoothed scroll swept through all six tight stop views in a few hundred ms. Fix: camera inertia on the flown view
(exponential filter, τ 220 ms, in target, log-span and angles), with the span opening with the remaining distance on
long hops (the camera pulls back and flies over). Measured per frame after the fix: chapter jump max 117–123 px/frame
and 2.2–3.1° turn; last stop → route start 80 px/frame; reference Place → Discover 6 px/frame. The remaining flagged
"spikes" are 2.7 px steps from the diagnostic rounding the target to whole metres. Overrides (descent handoff, arrival,
tour) and the calm tier are not filtered.

A one-time stall of 300–390 ms at scroll ≈ 0.67 remains on the first pass in headless Chrome (none on a second pass).
A Chrome trace attributes it to the GPU process rasterising page tiles as the Lab chapter's content first comes into
view (`RasterDecoderImpl::DoEndRasterCHROMIUM::Flush`, 320 ms), not to WebGL, the camera or the scene code; with
SwiftShader that raster runs in software on the same GPU thread. Disabling the cards' backdrop blur and two warm-up
renders of the trace meshes did not change it, so neither was kept. Its size on a hardware GPU is unverified.

**Other R3 checks.** Tab hidden for real (second tab brought to front): `document.hidden` true, loop paused, 0 frames
in 1 s; back in front: running, 61 frames in 1 s. Handoff: geometric in full mode at 1440 × 900 (max alignment error
4.7e-13 px over 822 points) and 390 × 844 (3.5e-13 px over 862 points); calm: crossfade. No WebGL
(`--disable-3d-apis`): poster tier, reason `no-webgl`, enters the workspace with a crossfade, no errors.
`data-webgl-live` returns to 0 after every handoff (5× enter / leave in the smoke test).

**`scripts/ui_smoke.mjs` (updated in R4).** Obsolete assertions replaced, coverage kept or added. Reduced motion now
asserts the calm 3D tier (WebGL scene, CTAs live at once); a second browser without WebGL asserts the poster tier and
its crossfade into the workspace; the reduced-motion tour runs over the calm scene. Lab: no Run button; native slider
semantics; each algorithm opens a fresh trace at event 0, paused; play / pause / step / scrub / reset, captions,
stats, components legend; keyboard; density strip ≤ 200 bins; Compare inside the algorithm control with two canvases,
verdict, sync by finish and the difference view; Esc exits with From / To kept. Reduced-motion Lab: 1× speed, BFS and
DFS open paused at event 0. Phone: zoom in / out, fit, Lab and More as 44 px targets, zoom works, the menu's four
items, Esc closes it. The About check now exits the Lab first (the Lab replaces the workspace controls since R2).

**Bundle sizes (R4 final build, raw / gzip -9).**

| File | Raw | Gzip |
|---|---|---|
| `index` JS (workspace, Lab, app) | 385,049 B | 125,509 B |
| `Landing` JS (lazy; the only chunk with three.js) | 579,907 B | 150,055 B |
| `index` CSS | 53,461 B | 12,934 B |
| `Landing` CSS | 9,442 B | 2,654 B |
| `landing_scene.json` (fetched by the 3D landing only) | 120,487 B | 26,315 B |
| Fonts (16 woff2 + 4 woff, already compressed) | 432,032 B | n/a |

**Final checks (R4).** `npm test` (frontend; `node --test "src/**/*.test.ts"`) 51/51. `npm run build` OK. Python:
`python -m pytest -q tests` 89 passed (`python -m unittest discover` at the repository root collects 0 tests because
`tests/` is laid out for pytest). `node scripts/ui_smoke.mjs` 122 passed, 0 failed, no console errors.
`node scripts/api_ui_calls.mjs` 47/47. `node scripts/check_contrast.mjs` 58/58. Browser harnesses: R2 Lab 140/140, then
139/140 after the last Lab CSS change (the one failure, "→ steps one event" 59 → 61, read the position before the
pause had taken effect; rechecked with a 200 ms settle: 12/12 steps exactly +1 / −1) at 1440 × 900, 1024 × 768 and
390 × 844 in both themes, R1 map 78/78, R0 23/23, phone controls 32/32 (390 × 844 and
320 × 640, both themes), landing captures at 1440 × 900 and 390 × 844 (full) and 1440 × 900 (calm): distinct
compositions, handoff, context release and no console errors all pass; the desktop 120 ms-sampled Line continuity
check fails on the one-time raster stall described above (max 310 px against a 178 px median).

**Known limitations.** Frame rates and the raster stall are measured with software rendering only. The landing remains
dark-only by design. On phones the landing chapter cards cover much of the scene.

## Final polish (after the final review)

Six issues from the review, fixed without redesigning completed work:

1. **Stale search box.** The omnibox is now bound to the selected place (`value = selected?.name ?? ""`, reusing the R2
   SearchBox rule: an external change replaces typed text; leaving without choosing restores the real state); clearing
   the text clears the selection. Checked: after choosing PK Kelkar Library the field names it; while its card stays
   open after a route it still names it; closing the card empties it; changing an endpoint leaves it empty; typing
   "Libr" shows the query and Esc restores the empty state.
2. **Loud closing chapter.** The Dijkstra / A* traces fade out over the first part of Close (after their replay has
   finished); campus, lighting and the lime route stay. During the descent the lime route fades with the flattening
   buildings, so nothing vanishes at the cut. The Lab chapter is unchanged.
3. **Mobile landing framing.** On phones each story chapter now opens with a scene window (`padding-top: 52svh`), and
   in Discover, the Lab and Close the camera lifts the subject 25% of the screen height (portrait only); the portrait
   Lab span fits the trace into the open area; The Line's follow span is 1.3× wider on portrait screens. At 390 × 844
   and 320 × 640: the highlighted Discover stop, The Line's start and both Lab endpoints sit above the card.
   Desktop compositions are unchanged.
4. **Clipped Discover labels.** Landing labels are clamped inside the canvas, hidden when their anchor is off-screen,
   and placed active stop first, skipping any that would cover a chapter card or another label (sizes cached, no
   per-label layout). All six stops checked at 1440 × 900.
5. **Compare leak.** The side-by-side panes sit on a full-bleed backdrop in the map ground colour; the top bar stacks
   above it. No strip of the main map, pin or label shows between or beside the panes (both themes).
6. **Route view.** (A) With a route shown, places within 56 px of it keep full markers and labels; the rest stay as
   quieter 40% markers (still clickable) without labels, and label spacing widens. (B) The ticket may use the free
   height (`calc(100vh - 200px)`): distance, time, breakdown, blocked roads and the recalculation note are visible
   without scrolling at 1440 × 900 (611 / 611 px); the steps stay collapsible. (C) After a block-triggered
   recalculation that changes the route, the camera reframes (480 ms ease) only if the new route is not already clear
   of the panels, never zooming in beyond the current level.

**Screenshots.** `docs/final-review/` (ignored by Git): `desktop/` (36) and `mobile/` (34), with
`desktop-results.json`, `mobile-results.json` and `mobile-landing-results.json` / `-v2.json`. Seven mobile landing
frames from the first mobile run predate fix 3 and are superseded by the `-chapter` frames (kept, not deleted).

**Checks.** `npm test` 51/51; `npm run build` OK; `python -m pytest -q tests` 89 passed; `node scripts/ui_smoke.mjs`
122/122; `node scripts/api_ui_calls.mjs` 47/47; `node scripts/check_contrast.mjs` 58/58. Review journeys: desktop
37/37 (all six Discover stops, search states, route panel, reframed detour, Compare in both themes, handoff, calm
tier, no console errors), mobile workspace / Lab 28/31 in the first run (the three failures were the pre-fix mobile
landing framing), mobile landing after the fix 12/12 at 390 × 844 and 320 × 640. Regression harnesses: R2 Lab 140/140
(1440 × 900, 1024 × 768, 390 × 844, both themes), R1 map 78/78.

**Remaining limitations.** The one-time first-scroll stall under software rendering is unchanged and unknown on real
GPUs. On phones the chapter card still covers the scene while it is being read (the scene window comes first).

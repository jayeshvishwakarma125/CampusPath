# CampusPath

Campus navigation and graph-algorithm visualisation for IIT Kanpur. Routing, snapping, search and every
graph algorithm run in a C++17 engine; a Python standard-library server exposes them as an HTTP API and serves a
React + Canvas 2D frontend that only displays what the API returns.
Status: Session 1 (data pipeline, engine, API) and Session 2 (frontend, end-to-end checks) complete.

Map data: IIT Kanpur 3D Map project by Nisarg Parashar (educational, non-commercial permission); probable
OpenStreetMap origin ("© OpenStreetMap contributors", to be confirmed). Full credits: [docs/attribution.md](docs/attribution.md).
The original project in `iitk-3d-map-main/`, the ZIP, `reference/` and `data/original/` are never modified.

## Setup from a fresh clone (Windows, PowerShell, repository root)

Prerequisites: Python 3.11+, Node.js 24 + npm, MSYS2 UCRT64 with `g++`, `cmake`, `ninja` in `C:\msys64\ucrt64\bin`.

A clone contains the original ZIP and the tracked byte-identical copy `data/original/campus.json`, but not the
extracted folder or the `reference/` copy (both git-ignored / untracked). Recreate them as in Phase 1 Step A, then verify:

```powershell
Expand-Archive iitk-3d-map-main.zip -DestinationPath .                 # creates iitk-3d-map-main/
New-Item -ItemType Directory -Force reference | Out-Null
Copy-Item -Recurse iitk-3d-map-main reference/iitk-3d-map-main          # verified read-only reference copy
python scripts/verify_phase1.py --step A                                # ZIP / folder / reference / data/original checksums
```

Build and run:

```powershell
$env:PYTHONDONTWRITEBYTECODE=1
python preprocessing/run_preprocessing.py                     # campus.json -> data/processed/*.json (also run by the launcher)
$env:Path = "C:\msys64\ucrt64\bin;" + $env:Path               # use UCRT64 g++, never C:\MinGW
cmake -S engine -B engine/build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_COMPILER=C:/msys64/ucrt64/bin/g++.exe
cmake --build engine/build
cd frontend; npm install; npm run build; cd ..                # -> frontend/dist (served by the backend)
python backend/server.py --port 8000                          # or: python run_campuspath.py (builds engine / preprocesses if needed)
# open http://127.0.0.1:8000/
```

Frontend development: keep the server on :8000 and run `cd frontend; npm run dev` (Vite on :5173 proxies `/api`).

## Verification

```powershell
python -m unittest discover -s tests                          # Python, oracle, engine-vs-oracle, API (starts its own server)
cd engine/build; ctest --output-on-failure; cd ../..          # C++ unit + real-data tests
python scripts/verify_phase1.py --step A                      # protected data checksums (also --step B, C)
cd frontend; npm run build; cd ..                             # TypeScript check + production build
node scripts/api_ui_calls.mjs                                 # the exact API calls the UI makes (server on :8000)
node scripts/ui_smoke.mjs --shots shots                       # headless Chrome/Edge end-to-end UI run (server on :8000, built frontend)
cd frontend; npm test; cd ..                                  # frontend unit tests (node:test)
python scripts/build_landing_scene.py --check                 # landing scene data is current
./engine/build/campuspath_engine.exe --data data/processed --bench 200
```

`ui_smoke.mjs` uses only Node built-ins and a local Chrome or Edge over the DevTools protocol (set `CHROME=<path>`
if neither is in the default location). It fails on any browser console error; the 4xx responses that the frozen API
deliberately returns for error cases (e.g. `UNREACHABLE`) are counted separately because Chrome logs them as network errors.

## Architecture

```
campus.json --(preprocessing/, Python)--> data/processed/*.json --(engine, C++)--> JSON Lines <--> backend/server.py (HTTP) <--> browser
```

**Deviation from the brief:** the brief specified a C++ HTTP server (cpp-httplib). CampusPath instead runs a
Python `http.server` that talks to one persistent C++ engine process over stdin/stdout (JSON Lines). All
graph construction, routing and algorithms stay in C++; Python only validates, serialises access, restarts
the engine and serves files. The only third-party code is `nlohmann/json` v3.11.3 (vendored, MIT).

## HTTP API (frozen, contract 1.0.0)

`GET /api/health`, `GET /api/locations`, `GET /api/search?q=&limit=`, `POST /api/route`,
`POST /api/algorithm/trace`, `GET /api/graph/stats`, `GET /api/map`. Shapes, error codes and HTTP statuses:
[docs/contracts.md](docs/contracts.md) ("API addendum", "HTTP API", Change log) and
[SESSION_1_HANDOVER.md](SESSION_1_HANDOVER.md) §3–5. TypeScript types: [contracts/campuspath.d.ts](contracts/campuspath.d.ts).

### `map_geometry.json` (`GET /api/map`)

```
{ contract_version, bounds: [min_x, min_z, max_x, max_z],
  buildings: [{index, origin: campus_json|runtime_added, name|null, location_id|null, rings: [[x,z,x,z,...], ...]}],
  areas:     [{type, rings: [[x,z,...], ...]}],
  edges:     [[edge_id, x1, z1, x2, z2, road_type, road_name|null, default_blocked], ...],
  pathways:  [{id: "pw_<k>", name|null, length_m, edge_ids: [...], default_blocked}] }
```

Coordinates are local planar metres: x east, z **south** (draw with z increasing downwards). A pathway is a
maximal chain of edges between nodes of structural degree ≠ 2 (also split where `default_blocked` changes);
block a pathway by sending all its `edge_ids` in `blocked_edge_ids`.

## DSA map

| Structure / algorithm | File | Complexity | Where used |
|---|---|---|---|
| Linked-list adjacency graph (owns cells, copy deleted) | `engine/include/cp/graph.hpp`, `engine/src/graph.cpp` | add edge O(1); neighbours O(deg) | every search; built once from `data/processed` |
| Queue (linked list) | `engine/include/cp/queue.hpp` | O(1) push/pop | BFS (Algorithms tab) |
| Stack (linked list) | `engine/include/cp/stack.hpp` | O(1) push/pop | DFS, path reconstruction |
| Binary min-heap (lazy deletion, no `std::priority_queue`) | `engine/include/cp/min_heap.hpp` | insert/extract O(log n), heapify O(n) | Dijkstra, A* (`/api/route`, traces) |
| Trie (prefix search) | `engine/include/cp/trie.hpp`, `engine/src/trie.cpp` | insert O(L), prefix O(P + results) | `/api/search` (search box, From/To fields) |
| Hash table (separate chaining, FNV-1a) | `engine/include/cp/hash_table.hpp` | O(1) expected | exact-name search, id lookups |
| Dijkstra | `engine/src/dijkstra.cpp` | O((V + E) log V) | Navigate (default), Algorithms, Compare |
| A* (h = euclid / max table speed) | `engine/src/astar.cpp` | O((V + E) log V) worst case | Navigate (A* toggle), Algorithms, Compare |
| Path reconstruction (Stack) | `engine/src/path.cpp` | O(path) | route `node_ids` / `path` event |
| BFS (Queue) | `engine/src/bfs.cpp` | O(V + E) | Algorithms tab, hop-limited |
| DFS (iterative, Stack) | `engine/src/dfs.cpp` | O(V + E) | Algorithms tab |
| Connected components | `engine/src/components.cpp` | O(V + E + C log C) | Algorithms tab; preprocessing component ids |
| Snapping (uniform grid, no-entry rejection) | `engine/src/snap.cpp` | ~O(nearby candidates) | route endpoints, map-picked points, re-snap after blocking |
| Router (blocking mask, same-edge, errors) | `engine/src/router.cpp` | one search per request | `/api/route`, `/api/algorithm/trace` |
| Search (hash exact, trie prefix / word prefix) | `engine/src/search.cpp` | O(P + results) | `/api/search` |
| JSON Lines protocol | `engine/src/protocol.cpp`, `engine/src/main.cpp` | — | backend ↔ engine |
| Uniform spatial grids (display only) | `frontend/src/map/world.ts` | ~O(nearby) per query | map hover / click hit-testing (buildings, pathways) |
| Point-in-polygon (ray casting) | `frontend/src/map/world.ts` | O(ring vertices) | building selection |
| Typed-array event timelines | `frontend/src/map/trace.ts` | O(events) build, O(nodes) per frame | algorithm playback and scrubbing |

The frontend never routes: distances, times, routes and algorithm events are drawn exactly as returned.
The frontend's own geometry is limited to hit-testing, camera math, the straight-line "Nearby" list (labelled as such)
and visual interpolation of the route-drawing animation.

## Frontend (`frontend/`): "The Line"

Vite + React 18 + TypeScript + framer-motion + three.js (landing only, lazily loaded); plain CSS design tokens
(`src/design/`); self-hosted fonts (Instrument Serif, Inter Tight, JetBrains Mono); hand-written Canvas 2D map
(`src/map/MapView.ts`); one API client (`src/api/`). Run and build commands are unchanged (`npm install`, `npm run build`,
served by `backend/server.py`). Design notes, safeguards and measurements: [docs/ui_redesign_notes.md](docs/ui_redesign_notes.md).

* **Landing** (`src/landing/`): a 3D night-survey scene of the campus with real footprints. Heights appear only where
  `campus.json` records floors (generated by `python scripts/build_landing_scene.py` into `frontend/public/landing_scene.json`;
  `--check` verifies it is current). The opening reveal is geometric (straight-line distance), not an algorithm run.
  Five scroll chapters show real API numbers, one real route, and real Dijkstra vs A* traces. With reduced motion or no
  WebGL it falls back to a 2D poster.
* **Discovery tour** (`src/tour/`): six stops resolved by exact name at runtime (snapped, main component only), with
  walking previews between them from `/api/route`.
* **Workspace** (`src/workspace/`, `src/components/Workspace.tsx`): omnibox (`/`), category chips, place card, and a route
  ticket with Dijkstra | A*, steps by road name, and pathway blocking with automatic recalculation (the banner shows the
  real difference). Entering from the landing hands the 3D camera over to the 2D map. The alignment is measured
  (`src/transitions/handoff.ts`); if it fails, the app crossfades instead.
* **Algorithm Lab** (`src/lab/`): Dijkstra, A*, BFS, DFS and components replayed from engine events, with a timeline,
  density strip, captions, keyboard control and a synchronised Dijkstra vs A* compare view.
* Tests: `cd frontend; npm test` (node:test on the pure modules: views, reveal, heights, stops, route diff, steps, lab
  reducer/captions/density/compare, handoff alignment, palette contrast).

## Limitations

* Coordinate scale is unverified (reference formula only); walking times are estimates from the reference speed table (1.3 / steps 0.55 / corridor 1.15 m/s).
* A location is routed from its primary snap only (nearest entrance or anchor); a snap never proves a valid entrance. 20 locations are `far_from_network`; the UI says their route ends are approximate.
* Snapping considers all routable components, unlike the reference (main component only). Locations nearest to a non-main component (8 today) route only within that component; other destinations are `UNREACHABLE`, which the UI explains as "not connected by walkable paths in the campus data".
* Closed and no-entry roads come from the reference author and are not independently verified. No accessibility claims (`is_steps` is a road-type flag only).
* Route steps are grouped by road name only; there are no turn instructions. Many campus roads are unnamed ("Unnamed path").
* Out of scope: alternative routes, bridges / critical paths, guided walkthroughs.
* Chrome logs the API's intentional 4xx error responses in the console's network channel; the app itself logs no errors.
* The fresh-clone extraction commands above were not re-run in a separate clone in Session 2.

## Manual demo checklist

1. Open http://127.0.0.1:8000/ → landing with the drifting campus map; press **Explore the campus**.
2. Explore: toggle **Food** → list of food places; open one → info card (hours/website only when present), "Nearby (straight-line distance)".
3. Search "kelkar" with the keyboard (↓ / Enter) → map flies to PK Kelkar Library; click a building or marker on the map to select it.
4. **Route from here**; set the destination by search ("hall 5") → **Find route** → animated route, A/B pins, distance, time, network/access split, nodes explored.
5. Click a step → it is highlighted and framed; **Fit route** frames the whole route again.
6. **Block mode** → click a pathway on the route → red dashes, automatic recalculation, "the route changed"; **Clear**.
7. Start = Outreach Auditorium → "No walkable connection" (`UNREACHABLE`). Start = destination → "the same". Start = Hall 2 Block A → "nearest walkable path is 91 m away … approximate".
8. Pick a destination with the crosshair button and a click on the map.
9. Algorithms: run Dijkstra, A*, BFS (hop limit), DFS, Components; use play / pause / step / reset / speed / scrubber; **Compare** Dijkstra vs A*.
10. Toggle **Show closed roads**; open **About & credits**.
11. Narrow the window to phone width: the panel becomes a bottom sheet; enable reduced motion in the OS: no autoplay, traces open at their final state.

# CampusPath

Campus navigation and graph-algorithm visualisation for IIT Kanpur. Routing, snapping, search and every
graph algorithm run in a C++17 engine; a Python standard-library server exposes them as an HTTP API.
Status: Session 1 (data pipeline, engine, API) complete; frontend is Session 2.

Map data: derived from the IIT Kanpur 3D map project by Nisarg Parashar (educational, non-commercial
permission; the `osm` fields indicate probable OpenStreetMap origin, "© OpenStreetMap contributors").
The original project in `iitk-3d-map-main/` and `reference/` is never modified.

## Windows quick start (PowerShell)

Prerequisites: Python 3.11+, Node.js 24 (tests only), MSYS2 UCRT64 with `g++`, `cmake`, `ninja` in `C:\msys64\ucrt64\bin`.

```powershell
$env:PYTHONDONTWRITEBYTECODE=1
python run_campuspath.py              # builds the engine if missing, preprocesses if needed, serves on :8000
# open http://127.0.0.1:8000/api/health  ->  {"ok": true, "data": {"status": "ok", ...}}
```

Step by step:

```powershell
python preprocessing/run_preprocessing.py                     # campus.json -> data/processed/*.json
$env:Path = "C:\msys64\ucrt64\bin;" + $env:Path               # use UCRT64 g++, never C:\MinGW
cmake -S engine -B engine/build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_COMPILER=C:/msys64/ucrt64/bin/g++.exe
cmake --build engine/build
python backend/server.py --port 8000
```

Tests:

```powershell
python -m unittest discover -s tests -p "test_*.py" -v       # Python, oracle, engine-vs-oracle, API
cd engine/build; ctest --output-on-failure; cd ../..          # C++ unit + real-data tests
./engine/build/campuspath_engine.exe --data data/processed --bench 200
python scripts/verify_phase1.py --step A                      # protected data integrity (also B, C)
```

## Architecture

```
campus.json --(preprocessing/, Python)--> data/processed/*.json --(engine, C++)--> JSON Lines <--> backend/server.py (HTTP) <--> browser
```

**Deviation from the brief:** the brief specified a C++ HTTP server (cpp-httplib). CampusPath instead runs a
Python `http.server` that talks to one persistent C++ engine process over stdin/stdout (JSON Lines). All
graph construction, routing and algorithms stay in C++; Python only validates, serialises access, restarts
the engine and serves files. The only third-party code is `nlohmann/json` v3.11.3 (vendored, MIT).

## HTTP API (frozen for Session 2)

`GET /api/health`, `GET /api/locations`, `GET /api/search?q=&limit=`, `POST /api/route`,
`POST /api/algorithm/trace`, `GET /api/graph/stats`, `GET /api/map`. Shapes, error codes and HTTP statuses:
[docs/contracts.md](docs/contracts.md) ("API addendum" and "HTTP API").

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

## Engine modules (`engine/`)

| Structure / algorithm | File | Complexity |
|---|---|---|
| Linked-list adjacency graph (owns cells, copy deleted) | `include/cp/graph.hpp`, `src/graph.cpp` | add edge O(1); neighbours O(deg) |
| Queue (linked list) | `include/cp/queue.hpp` | O(1) push/pop |
| Stack (linked list) | `include/cp/stack.hpp` | O(1) push/pop |
| Binary min-heap (lazy deletion, no `std::priority_queue`) | `include/cp/min_heap.hpp` | insert/extract O(log n), heapify O(n) |
| Trie (prefix search) | `include/cp/trie.hpp`, `src/trie.cpp` | insert O(L), prefix O(P + results) |
| Hash table (separate chaining, FNV-1a) | `include/cp/hash_table.hpp` | O(1) expected |
| Dijkstra | `src/dijkstra.cpp` | O((V + E) log V) |
| A* (h = euclid / max table speed) | `src/astar.cpp` | O((V + E) log V) worst case |
| Path reconstruction (Stack) | `src/path.cpp` | O(path) |
| BFS (Queue) | `src/bfs.cpp` | O(V + E) |
| DFS (iterative, Stack) | `src/dfs.cpp` | O(V + E) |
| Connected components | `src/components.cpp` | O(V + E + C log C) |
| Snapping (uniform grid, no-entry rejection) | `src/snap.cpp` | ~O(nearby candidates) |
| Router (blocking mask, same-edge, errors) | `src/router.cpp` | one search per request |
| Search (hash exact, trie prefix / word prefix) | `src/search.cpp` | O(P + results) |
| JSON Lines protocol | `src/protocol.cpp`, `src/main.cpp` | — |

## Limitations

* Coordinate scale is unverified (reference formula only); walking times are estimates from the reference speed table (1.3 / steps 0.55 / corridor 1.15 m/s).
* A location is routed from its primary snap only (nearest entrance or anchor); a snap never proves a valid entrance.
* Snapping considers all routable components, unlike the reference (main component only). Locations nearest to a non-main component (8 today) route only within that component; other destinations are `UNREACHABLE`.
* Closed and no-entry roads come from the reference author and are not independently verified. No accessibility claims (`is_steps` is a road-type flag only).

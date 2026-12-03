# Session 1 handover

Facts only. Build and run details live in [README.md](README.md); contracts in [docs/contracts.md](docs/contracts.md).

## 1. Architecture and file locations

`campus.json` → `preprocessing/` (Python) → `data/processed/*.json` → `engine/` (C++17, `campuspath_engine --serve`, JSON Lines) ↔ `backend/server.py` (stdlib HTTP) ↔ browser.
- Protected, never modified or committed: `iitk-3d-map-main/`, `iitk-3d-map-main.zip`, `reference/`, `data/original/`.
- `preprocessing/run_preprocessing.py`, `preprocessing/campuspath_prep/`, `preprocessing/config.json`.
- `engine/` (CMake; headers `include/cp/`, sources `src/`, tests `tests/engine_tests.cpp`, vendored `third_party/nlohmann/json.hpp` v3.11.3). Build output `engine/build/` is git-ignored.
- `backend/server.py`, `backend/engine_bridge.py`, launcher `run_campuspath.py`.
- Oracle (test tool only): `tests/oracle/reference_oracle.cjs`, fixtures `tests/fixtures/oracle_expected_routes.json`.
- Frontend goes in `frontend/` (only `README.md` today); the server serves `frontend/dist/` when it exists, with SPA fallback to `index.html`.

## 2. Windows commands (PowerShell, repo root)

```powershell
$env:PYTHONDONTWRITEBYTECODE=1
python run_campuspath.py            # builds engine if missing, preprocesses if needed, serves http://127.0.0.1:8000
# manual: python preprocessing/run_preprocessing.py
#         $env:Path = "C:\msys64\ucrt64\bin;" + $env:Path
#         cmake -S engine -B engine/build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_COMPILER=C:/msys64/ucrt64/bin/g++.exe
#         cmake --build engine/build
#         python backend/server.py --port 8000
```
Server is up when `GET http://127.0.0.1:8000/api/health` returns `{"ok": true, "data": {"status": "ok", ...}}`.
`C:\MinGW\bin\g++` is first on PATH on this machine; always use the UCRT64 compiler as above.

## 3. Engine protocol

`engine/build/campuspath_engine.exe --data data/processed --serve`: one JSON object per stdin line, one per stdout line,
flushed after each response (stdout in binary mode, `\n` only). Request `{"id", "op", "params"}`; response
`{"id", "ok": true, "data"}` or `{"id", "ok": false, "error": {"code", "message"}}`. `--bench N` prints a JSON benchmark.
- `health` → `{"edges": 5604, "locations": 375, "max_walk_speed_mps": 1.3, "nodes": 5047, "status": "ok"}`
- `search` `{"q": "kelkar", "limit": 3}` → `{"query": "kelkar", "results": [{"category": "academic", "kind": "place", "location_id": "loc_building_2", "match": "word_prefix", "name": "PK Kelkar Library"}]}`
- `route` `{"from": {"location_id": "loc_place_0"}, "to": {"location_id": "loc_place_1"}, "algorithm": "dijkstra", "cost_model": "time"}` →
  `route`: `network_distance_m 765.326, access_distance_m 110.411, total_distance_m 875.737, network_time_s 588.712, access_time_s 84.932, total_time_s 673.644, cost_value 588.712`;
  `route.from = {"access_distance_m": 32.596, "edge_id": "e_552_8", "location_id": "loc_place_0", "query_point": [-353.4, 920.8], "snap_point": [-321.223, 926.01], "t": 0.896146}`;
  10 node_ids, 11 segments (first `{"edge_id": "e_552_8", "t_start": 0.896146, "t_end": 1.0, "length_m": 1.105, "walk_time_s": 0.85}`), 12 geometry points;
  `stats {"algorithm": "dijkstra", "nodes_expanded": 410, "edges_examined": 921, "heap_pushes": 462, "events_truncated": false}`.
- `trace` `{"algorithm": "astar", "from": {...}, "to": {...}, "max_events": 8}` → events `["push","n_-3197_9166",7.332]`, `["push","n_-3214_9271",0.85]`, `["pop",...]`, `["settle",...]`, `["examine","e_552_7","n_-3197_9166","n_-3157_8961"]`, `["relax","e_552_7","n_-3157_8961",23.399,"n_-3197_9166"]`, ...; `events_truncated: true`; stats `{nodes_expanded 52, edges_examined 126, heap_pushes 72}`.
- Error example: `{"ok": false, "error": {"code": "UNREACHABLE", "message": "Start and destination are in different routable components (rc0 and rc5); they are not connected."}}`

## 4. HTTP endpoints (**frozen for Session 2**; later changes need a Change-log entry in docs/contracts.md)

Envelope: `{ok: true, data, meta: {contract_version: "1.0.0"}}` or `{ok: false, error: {code, message, details?}}`. CORS `*`; gzip when requested.
| Endpoint | Request | data |
|---|---|---|
| `GET /api/health` | — | engine health + `engine_pid`, `engine_restarts` |
| `GET /api/locations` | — | `{count, categories, locations: [{id, name, category, kind, anchor:[x,z], aliases, details, flags, snap: {status, warnings, routable_component_id, distance_m, edge_id, point}}]}` |
| `GET /api/search?q=&limit=` | limit default 10, max 50 | engine `search` data |
| `POST /api/route` | `route_request` (schema-validated) | `route_response` |
| `POST /api/algorithm/trace` | `{algorithm: dijkstra|astar|bfs|dfs|components, from?, to?, cost_model?, use_default_blocked?, blocked_edge_ids?, max_hops?, max_events?}` | `{algorithm, events, events_truncated, stats, result}` |
| `GET /api/graph/stats` | — | `graph_statistics` |
| `GET /api/map` | — | `map_geometry` (section 5) |

HTTP status per code: `INVALID_JSON` 400, `INVALID_REQUEST` 400, `UNKNOWN_LOCATION` 404, `INTERNAL` 500; `SAME_LOCATION`, `LOCATION_NOT_ROUTABLE`, `SNAP_TOO_FAR`, `UNREACHABLE`, `NO_ROUTE_AFTER_BLOCKING`, `UNKNOWN_EDGE`, `TRACE_TOO_LARGE` 422. Unknown `/api/...` path: 404 with `INVALID_REQUEST`.

## 5. `data/processed/` files (all validate against `contracts/schemas`)

| File | Shape | Key facts |
|---|---|---|
| `nodes.json` (954,542 B) | `{contract_version, nodes: [node]}` | 5047 nodes; `routable_component_id` never null |
| `edges.json` (3,185,200 B) | `{contract_version, edges: [edge]}` | 5604 edges, 5570 routable, 34 default-blocked (32 closed, 2 no-entry) |
| `locations.json` (468,766 B) | `{contract_version, search_synonyms, locations}` | 375 locations |
| `default_blocked_edges.json` | `{contract_version, dataset_sha256, rules (12), blocked_edges (34)}` | rules verbatim from the reference |
| `graph_statistics.json` | counts, lengths, degrees, speeds, component tables, default_block_effect | 28 structural (sc0 4820 nodes), 54 routable (rc0 4786 nodes) |
| `preprocessing_report.json` | lists | 1 skipped same-node pair, 3 near misses, 9 merges, 8 duplicate-name groups, 35 unmatched info |
| `map_geometry.json` (753,973 B, compact) | see README | 623 buildings, 120 areas, 5604 edges, 2539 pathways; bounds `[-1698.5, -1686.7, 1695.7, 1699.4]` |

map_geometry examples:
- building `{"index": 0, "origin": "campus_json", "name": "New RA Hostel", "location_id": "loc_building_0", "rings": [[-312.5, 938.4, -312.3, 957.3, ...]]}`
- area `{"type": "water", "rings": [[-564.7, 1438.3, -564.7, 1448.2, ...]]}`
- edge `["e_1000_0", -52.4, 304.7, -51.5, 305.4, "steps", null, false]`
- pathway `{"id": "pw_22", "name": "Lane 12", "length_m": 27.928, "edge_ids": ["e_101_0", "e_101_1"], "default_blocked": false}`

## 6. Versions

Contract `1.0.0` (provisional until acceptance; changes in the Change log). Tools used: Python 3.11.9, Node v24.14.1, g++ 16.2.0 (MSYS2 UCRT64 Rev7), CMake 4.5.1, Ninja 1.13.2, Git 2.52.0.windows.1, nlohmann/json 3.11.3.

## 7. Last test results (M4 run)

- `python -m unittest discover -s tests -p "test_*.py"`: 88 run, 88 passed, 0 failed, 0 skipped.
- `ctest` in `engine/build`: 2/2 passed (unit suite 1845 checks incl. 400 Dijkstra-vs-Bellman-Ford cases and 3796 heuristic admissibility checks; real-data suite).
- Oracle vs engine: 230 fixture queries (200 node pairs + 30 point pairs) compared, 0 excluded, 0 mismatches; worst relative difference 3.27e-6, all within 1e-6 relative + 0.0005 s output rounding.
- `campuspath_engine --bench 200` (time model, 3 repeats): Dijkstra avg 2555.9 nodes expanded, ~433 µs; A* avg 1064.1 nodes, ~257 µs; 200/200 equal costs.
- `scripts/verify_phase1.py --step A/B/C`: 86/63/56 passed, 0 failed. Second preprocessing run byte-identical (0 differing files).

## 8. Commits

`5e3123f` Phase 1 / A: Repository foundation · `e9bb0d6` Phase 1 / B: Dataset and reference-code analysis · `7f45a9f` Phase 1 / C: Data contracts ·
`3191550` Session 1 / M1: oracle and geographical preprocessing · `294bbe4` Session 1 / M2: C++ engine · `522a130` Session 1 / M3: backend and API freeze · `e1987a4` Session 1 / M4: tests and stabilisation. Nothing pushed.

## 9. Limitations, open items, contract changes

- **Contract changes (Change log):** runtime-added building index `613 + k`; snapping across all routable components (status `non_main_routable_component` = snapped outside rc0, routable only within that component); warning `closer_edge_in_non_main_routable_component` removed. API addendum and frozen HTTP API added.
- 8 locations snap into non-main components: Outreach Auditorium and Students' Placement Office (rc5, identical snap point), Hall 3 Block 4 (rc9), Saumya Sports, Tennis Court C1, Tennis Court C2 (rc11), Park 67 (rc1), Girls Hall 1 place record (rc16). Routes from them to rc0 return `UNREACHABLE`.
- Two locations with an identical snap point give a valid route with empty `segments`/`edge_ids` and zero network distance.
- Direct same-edge routes have empty `node_ids`; their trace has no `reach`/`path` node (no virtual IDs by design).
- Primary snap only (nearest entrance, else anchor; 336 provisional anchor snaps). Scale unverified; times are estimates; closures are reference-derived.
- Unmatched info records (35) are listed in the report and not attached to any location.
- Bridges / critical paths not implemented (out of scope). No known unresolved bugs.

## 10. Starting Session 2

1. `git status --short` should show only `?? iitk-3d-map-main/`.
2. Rebuild the engine if `engine/build/campuspath_engine.exe` is missing (section 2); then `python run_campuspath.py`.
3. Check `GET /api/health`, then paste the Session 2 prompt.

Frontend facts:
- 375 locations; categories: academic 126, hostel 101, food 52, civic 34, shop 32, sports 25, worship 3, health 2. Kinds: place 256, blk 118, feat 1.
- Snap status: snapped 367, non_main_routable_component 8. Warnings: far_from_network 20, multiple_entrances 16.
- Coordinates are planar metres; x grows east, z grows **south**, so draw z downwards. Bounds are listed in section 5.
- Blocking a pathway: send all of its `edge_ids` in `blocked_edge_ids`. Default-blocked edges are flagged in `edges[...][7]` and in `pathways[].default_blocked`.
- Non-main-component locations can only route within their own component; show the `UNREACHABLE` message for anything else.
- Traces are capped by `max_events` (default 50000, server limit 200000) and flag `events_truncated`. A full campus Dijkstra trace is a few thousand events (~2,600 nodes settled).

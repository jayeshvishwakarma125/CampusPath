# CampusPath — Phase 1 Corrected Execution Plan

**Status:** Plan only. Nothing has been created, executed or modified in the CampusPath repository.
**Scope:** Phase 1 — Project Foundation and Geographical Data Processing.
**Execution model:** Eight sequential steps (A–H). Each step is implemented only after a separate prompt from the project owner, and the next step never begins automatically.

---

## Contents

1. [Global conventions](#1-global-conventions)
2. [Eight-step plan](#2-eight-step-plan)
3. [Component and edge connectivity contracts](#3-component-and-edge-connectivity-contracts)
4. [Git checkpoint and approval procedure](#4-git-checkpoint-and-approval-procedure)
5. [Preservation of the existing workspace and checksum requirements](#5-preservation-of-the-existing-workspace-and-checksum-requirements)
6. [Rules carried over from the original Phase 1 prompt](#6-rules-carried-over-from-the-original-phase-1-prompt)
7. [Technical conflicts and open decisions](#7-technical-conflicts-and-open-decisions)
8. [Phase 1 completion criteria](#8-phase-1-completion-criteria)

---

## 1. Global conventions

| Item | Decision |
|---|---|
| Platform | Windows 11, MSYS2 UCRT64 GCC 16.2, CMake 4.5.1, Ninja 1.13.2, Node.js 24.14.1, npm 11.11.0 |
| C++ standard (Phase 2 onward) | C++17 |
| Python | Standard library only, tests with `unittest`. The launcher (`py -3` or `python`) and version are detected in Step A and documented. No `pip install`. |
| Node | Built-ins only (`fs`, `vm`, `path`, `crypto`). No npm dependencies. |
| Commands | PowerShell-compatible. Paths via `pathlib`. Files opened with `encoding="utf-8"` and `newline="\n"`. |
| Generated JSON | UTF-8, LF, trailing newline, deterministic ordering, no timestamps, no absolute paths, no NaN/Infinity. |
| Units | Coordinates and lengths in metres, travel times in seconds, rounded to 3 decimals. Coordinates are `[x, z]` local planar metres, z increasing southwards. |
| Cost separation | Distance (`length_m`) and travel time (`walk_time_s`) are always separate fields. There is no single "weight". |
| Step reporting | Each step ends with a report (files created or modified, real test results, failures, unresolved issues) and then stops for approval. Reports list files and counts and do not reprint generated files. |
| Scope limit | No production C++ engine, HTTP server or frontend is written in Phase 1. |

### Common test and verification commands

| Purpose | Command |
|---|---|
| Per-step verification | `python scripts/verify_phase1.py --step <A..H>` |
| Full verification (Step H) | `python scripts/verify_phase1.py --all` |
| Unit tests | `python -m unittest discover -s tests -p "test_*.py" -v` |
| Preprocessing | `python preprocessing/run_preprocessing.py` |
| Reproducibility | `python scripts/check_reproducibility.py` |
| Oracle graph export | `node tests/oracle/reference_oracle.cjs graph` |
| Repository state | `git status --short` and `git diff --stat` |

The script names above are the planned names. They are created in the step indicated in the table in section 2.

---

## 2. Eight-step plan

Each step has: objectives, implementation tasks, expected files, acceptance criteria, relevant tests, exact commands, and a definition of completion. After each step the agent stops and waits for approval.

### Step overview

| Step | Name | Main outcome |
|---|---|---|
| A | Repository Foundation | Folder skeleton, preserved originals, reference copy, checksums, integrity verification |
| B | Dataset and Reference-Code Analysis | Measured dataset facts, reference-routing documentation, data-quality findings |
| C | Data Contracts | Frozen v1.0.0 schemas, ID conventions, TypeScript types, API shapes |
| D | Reference Oracle | Node CLI running the original routing logic, deterministic fixtures, parity checker |
| E | Geographical Preprocessing Pipeline | Six generated data files, SVG overview, reproducible pipeline |
| F | Automated Testing | Full test suite including oracle parity and reproducibility |
| G | Documentation | Architecture, contracts, data dictionary, preprocessing, attribution, README |
| H | Final Verification | Full verification script, Phase 1 report, completion assessment |

---

### Step A — Repository Foundation

**Objectives**
- Establish the CampusPath folder structure without disturbing the existing workspace.
- Preserve the original source and verify it by checksum.
- Prepare Git configuration without altering history.

**Implementation tasks**
1. Inspect the workspace. List `iitk-3d-map-main/`, `iitk-3d-map-main.zip`, existing files and the Git state (`git log`, `git status`). Record the hash of the initial commit.
2. Determine whether the initial commit already tracks the original folder and ZIP. Do not untrack or remove anything.
3. Compute SHA-256 for the ZIP and for every file in the original extracted folder. Write the manifest.
4. Compare the original extracted folder against the ZIP's entries by reading the ZIP directly (no extraction), file by file.
5. Copy the original extracted folder to `reference/iitk-3d-map-main/` without modification. Verify the copy file by file against the original folder and against the ZIP. Stop if any check fails.
6. Copy `campus.json` to `data/original/campus.json` and verify the copy by SHA-256.
7. Create the folder skeleton below, with `.gitkeep` files and one-line README files where useful.
8. Create `.gitignore` and `.gitattributes` (see below).
9. Record the Python launcher and version, Node version and Git version.
10. Create `scripts/verify_phase1.py` supporting `--step A`.

**Folder skeleton**

```
<workspace>/
├─ iitk-3d-map-main/              # ORIGINAL — untouched
├─ iitk-3d-map-main.zip           # ORIGINAL — untouched
├─ reference/iitk-3d-map-main/    # verified copy used by analysis and the oracle
├─ data/
│  ├─ original/campus.json        # byte-identical copy
│  ├─ processed/                  # generated outputs (Step E)
│  └─ validation/                 # optional scale_anchors.json
├─ checksums/original_tree.sha256
├─ preprocessing/
│  ├─ config.json
│  ├─ analysis/
│  └─ campuspath_prep/            # loader, graph, snapping, virtual_edges, locations, blocked, report, io_utils
├─ contracts/
│  ├─ schemas/
│  └─ campuspath.d.ts
├─ engine/                        # placeholder README only (Phase 2)
├─ frontend/                      # placeholder README only (Phase 4)
├─ tests/
│  ├─ unit/
│  ├─ oracle/
│  └─ fixtures/
├─ scripts/
├─ docs/
│  └─ figures/
├─ CHECKSUMS.txt
├─ .gitignore
├─ .gitattributes
└─ README.md
```

**`.gitignore` content (intent)**
- Python caches, `node_modules`, build directories, editor folders, OS files.
- `reference/` (default decision, see section 7).
- `data/original/` and `data/processed/` remain tracked.

**`.gitattributes` content (intent)**
- Line-ending normalisation (`text eol=lf`) applies only to new CampusPath directories and file types (`*.py`, `*.js`, `*.cjs`, `*.md`, `*.json` under CampusPath-owned paths).
- The original folder (`iitk-3d-map-main/**`) and `data/original/campus.json` are marked non-text (`-text`) so Git cannot alter their bytes.

**Expected files and deliverables**
- Folder skeleton, `.gitignore`, `.gitattributes`.
- `CHECKSUMS.txt`: ZIP hash, `campus.json` hash, hashes of `js/ui/directions.js`, `js/world/roads.js`, `js/world/data.js`, `js/ui/search.js`, and the initial commit hash.
- `checksums/original_tree.sha256`: hash of every file in the original extracted folder.
- `reference/iitk-3d-map-main/` (verified copy), `data/original/campus.json`.
- `scripts/verify_phase1.py` with `--step A`.

**Acceptance criteria**
- The original folder and ZIP are unchanged (hashes equal the pre-step manifest).
- The original folder equals the ZIP contents.
- The reference copy equals the original folder, file for file.
- `data/original/campus.json` is byte-identical to the original.
- The initial commit is unchanged and remains an ancestor of HEAD.
- Nothing was written into the original folder (no caches, no new files).

**Relevant tests**
- Checksum verification of all four categories above.
- Count check: file count in original folder, ZIP and reference copy are equal.
- `git status --short` shows no modification of tracked original files.

**Commands**
```powershell
python scripts/verify_phase1.py --step A
git status --short
git diff --stat
git log --oneline --all
```

**Complete when:** every acceptance criterion passes and the report is delivered. Commit only after explicit approval.

---

### Step B — Dataset and Reference-Code Analysis

**Objectives**
- Establish measured facts about `campus.json` and the reference routing code.
- Replace all preliminary statistics with independently computed ones.

**Implementation tasks**
1. Inventory every top-level key of `campus.json`: record count, field names with frequency, coordinate layout, sample record. Cover buildings, roads, areas, rails, labels, points, places, lamps, trees, dpts, dlines, lanes, info, util, walks, links.
2. Roads: counts by type, named versus unnamed, and usage of `lv`, `b`, `w`, `s` fields. State their meaning only if supported by the JavaScript; otherwise mark unknown.
3. Buildings, places, `info`, `dpts`, `util`: counts by type or category, field usage, records with hours, website or OSM identifiers.
4. Identify how destinations are assembled at runtime (empty `labels`/`points`/`walks`): read `js/world/places.js`, `js/world/buildings.js`, `js/landmarks/*`, `js/ui/labels.js`, `js/ui/search.js`, `js/ui/cards.js`, `js/main.js` as needed. Document `kind`, `cat`, `alt`, `rank`, `tier`, `nrm`, `SYN`, and the acronym rule.
5. Check `js/world/data.js` for runtime modifications of roads, places and buildings (renamed places, removed places, Hall 12/13 additions). Record exactly which affect routing or destinations.
6. Document `js/ui/directions.js` with line references: eligible road types, node key rule (`round(x*10)`, `round(z*10)`, exact-key merge), segment creation, skipped segments, `CLOSED` and `NOENTRY` constants and rules, `isClosed` (both endpoints and midpoint within 2.5 m), `segX` crossing test, cost function and speeds, `navSnap`, `navRoute` including same-edge handling and the access-time formula, `GATES`, main-component-only behaviour.
7. Measure graph statistics: nodes, segments, skipped segments by reason, isolated nodes created only by skipped segments, structural and routable components (sizes, bounding boxes), parallel/duplicate pairs, zero-length segments, degree distribution, total and main-component length, near-miss node pairs (under 1.5 m, different components), anchors far from the network, duplicate location names, records with missing names or coordinates.
8. Coordinate scale: record the lat/lon conversion in `js/ui/my-location.js` as evidence, check internal plausibility (median and longest segment), and state the scale status honestly.

**Expected files and deliverables**
- `docs/analysis_notes.md` (findings with evidence and line references).
- `preprocessing/analysis/*.py` (rerunnable scripts that produce every number) and `preprocessing/analysis/run_all.py`.

**Acceptance criteria**
- Every statistic in the notes is produced by a saved script.
- Preliminary figures from earlier discussion are explicitly confirmed or corrected.
- Discrepancies between prompt assumptions and real data are listed.
- The scale status is `unverified_reference_formula_only` unless anchors exist.
- Nothing under the originals or reference copy was modified.

**Relevant tests**
- Re-running `run_all.py` produces identical output.
- Spot-check of several counts by an independent method.
- Integrity re-verification (`--step A` checks still pass).

**Commands**
```powershell
python preprocessing/analysis/run_all.py
python scripts/verify_phase1.py --step B
git status --short
```

**Complete when:** the notes and scripts are delivered, reproducible, and reviewed. Commit only after approval.

---

### Step C — Data Contracts

**Objectives**
- Define one set of contracts used consistently by Python, C++ and React.
- Freeze contract version 1.0.0.

**Implementation tasks**
1. Write JSON Schemas (draft 2020-12) for nodes, edges, locations, default blocked edges, routing request, routing response, algorithm events, API envelopes and errors.
2. Write `contracts/campuspath.d.ts` (types only).
3. Define stable ID conventions (section 3.1).
4. Define the structural versus routable component model (section 3).
5. Define example fixtures for every contract in `tests/fixtures/contracts/`.
6. Write a small stdlib validator (required fields and types) for fixtures and, later, generated files.
7. Write `docs/contracts.md` with field tables, units, nullability, examples, error codes and HTTP statuses.
8. Specify the compact algorithm event format (field order, types, when emitted, truncation flag).

**Contract content (summary of decisions)**

*Conventions:* `contract_version` `"1.0.0"`; arrays sorted by ID; `null` for unknown.

*Stable IDs:* node `n_<kx>_<kz>`; edge `e_<roadIndex>_<segIndex>`; location `loc_<source>_<index>`; structural component `sc<k>`; routable component `rc<k>`; blocked rule `closed_<k>` or `noentry_<k>`. Details in section 3.1.

*Node:* `{ id, x, z, structural_component_id, routable_component_id, degree_structural, degree_routable }`.

*Edge:*
```
{ id, from, to, length_m, walk_time_s, road_type, road_name,
  is_steps, is_corridor, snappable,
  default_blocked, blocked_reason,
  structural_component_id,
  from_routable_component_id, to_routable_component_id,
  joins_routable_components,
  source: { road_index, seg_index, level, bridge_flag } }
```

*Location:* `{ id, name, name_normalized, kind, category, aliases[], anchor, footprint_ref, entrances[], details, snap, entrance_snaps[], source, merged_from[], flags[] }`, plus top-level `search_synonyms`.

*Snap object:* `{ method, provisional, edge_id, t, point, distance_m, routable_component_id, status, warnings[] }` with status one of `snapped`, `too_far`, `unreachable_component`, `no_eligible_edge`, `blocked_by_no_entry`.

*Default blocked file:* `{ contract_version, dataset_sha256, rules[], blocked_edges[] }`, where rules are copied verbatim from the reference constants with the reference's own comment as `description`.

*Routing request (`POST /api/route`):*
```
{ from: { location_id } | { point: [x, z] },
  to:   { location_id } | { point: [x, z] },
  algorithm: "dijkstra" | "astar",
  cost_model: "time" | "distance",
  use_default_blocked: true,
  blocked_edge_ids: [],
  options: { avoid_steps: false, max_snap_distance_m: 75,
             trace: { enabled: false, max_events: 50000 } } }
```

*Routing response (`data`):* `request_echo`, `route` (`from`, `to`, `node_ids`, `edge_ids`, `segments[]` with `t_start`/`t_end`, `geometry`, `network_distance_m`, `access_distance_m`, `total_distance_m`, `network_time_s`, `access_time_s`, `total_time_s`, `cost_value`, `cost_model`, `time_basis`), `stats` (`algorithm`, `nodes_expanded`, `edges_examined`, `heap_pushes`, `runtime_us`, `events_truncated`), `events` or `null`. `access_time_s = access_distance_m / access_walk_speed_mps` (1.3, reference behaviour). `time_basis` is `reference_walk_speeds_unmeasured`.

*Algorithm events (compact arrays):* `["push", node_id, cost]`, `["pop", node_id, cost]`, `["examine", edge_id, from_node, to_node]`, `["relax", edge_id, to_node, new_cost, parent_node]`, `["settle", node_id, cost]`, `["reach", node_id]`, `["path", [node_ids]]`, `["level", depth]`, `["comp", component_id, node_id]`, `["bridge", edge_id]`.

*Envelopes:* success `{ ok: true, data, meta: { contract_version } }`; error `{ ok: false, error: { code, message, details? } }`.

*Error codes:* `INVALID_JSON`, `INVALID_REQUEST`, `UNKNOWN_LOCATION`, `SAME_LOCATION`, `LOCATION_NOT_ROUTABLE`, `SNAP_TOO_FAR`, `UNREACHABLE`, `NO_ROUTE_AFTER_BLOCKING`, `UNKNOWN_EDGE`, `TRACE_TOO_LARGE`, `INTERNAL`, each with defined semantics and HTTP status.

*Additional outputs defined here:* `graph_statistics.json` (counts, structural and routable component tables, `default_block_effect`, degree distribution, lengths, speed table, `max_walk_speed_mps` for the A* heuristic, location counts by kind, category and snap status, scale status) and `preprocessing_report.json` (config, checksums, skipped segments with IDs, near-miss pairs, duplicate names, merge decisions, warnings, known limitations).

**Expected files and deliverables**
- `contracts/schemas/*.schema.json`, `contracts/campuspath.d.ts`.
- `docs/contracts.md`.
- `tests/fixtures/contracts/*.json`.
- `tests/unit/test_contracts.py` and the stdlib validator.

**Acceptance criteria**
- Every fixture validates.
- The schemas and the TypeScript types agree on every field name and type.
- IDs, units and nullability are specified for every field.
- Structural and routable component fields appear in nodes, edges, snaps and statistics exactly as in section 3.
- Distance and time are separate in every structure.

**Relevant tests**
- Fixture validation, negative fixtures (missing required field, wrong type), ID pattern checks.

**Commands**
```powershell
python -m unittest tests/unit/test_contracts.py -v
python scripts/verify_phase1.py --step C
```

**Complete when:** contracts are delivered, validated and reviewed. They are then frozen at 1.0.0. Any later change requires a version bump and the owner's approval.

---

### Step D — Reference Oracle

**Objectives**
- Run the original JavaScript routing logic, unmodified, as a reference-only tool.
- Produce deterministic test fixtures for Phase 2.

**Implementation tasks**
1. Write `tests/oracle/reference_oracle.cjs` (Node 24, built-ins only). It reads the routing section of `reference/.../js/ui/directions.js` as text, using stable start and end markers, and the `ROAD` constant from `js/world/roads.js` by text extraction (the rendering code is not executed).
2. Guard: abort if the markers are missing or the extracted text's SHA-256 differs from the hash stored in `tests/oracle/oracle_source.sha256`.
3. Evaluate the extracted code in a `node:vm` context with minimal stubs: `data` (parsed `campus.json`), `ROAD`, `cleanName` (replicated exactly, or stubbed only if it affects naming only, and documented), and `THREE.MathUtils.clamp`. `navMode` is `walk`. No DOM.
4. CLI commands:
   - `graph`: node count, edge count (main component), component sizes, closed and no-entry skipped counts, node keys in a form comparable to our `nodes.json`.
   - `snap --x X --z Z`: snapped edge endpoints, `t`, snapped point, distance.
   - `route --fx --fz --tx --tz`: points, polyline length, `sec`, snap distances.
   - `--batch input.json --out output.json` for many queries.
5. Generate `tests/fixtures/oracle_expected_routes.json` with at least 200 deterministic node-pair queries from the main component, using a seeded pseudo-random generator implemented in the script (no `Math.random`). Each entry stores the oracle's `sec`, polyline length and snap data.
6. Write the parity checker (`tests/oracle/parity_check.py`) that compares an oracle graph export with our `nodes.json` and `edges.json`. In Step D it is tested against the oracle's own export only.
7. Document the mapping between oracle quantities and ours: reference `sec` equals network time plus `(snapStart + snapEnd) / 1.3`; the reference polyline length includes the connector segments; the reference removes closed and no-entry segments and keeps only the largest component, whereas our `edges.json` keeps blocked edges flagged. Parity therefore means: our edges with `default_blocked = false` whose endpoints are in `rc0` equal the reference graph.
8. Fallback only if extraction proves impossible: a clearly labelled faithful transcription in `tests/oracle/reference_transcribed.cjs`, with line references and a source-region hash test. The reason is recorded in the report.

**Expected files and deliverables**
- `tests/oracle/reference_oracle.cjs`, `tests/oracle/oracle_source.sha256`, `tests/oracle/parity_check.py`.
- `tests/fixtures/oracle_expected_routes.json` (node pairs).
- Oracle usage notes (carried into `docs/preprocessing.md` in Step G).

**Acceptance criteria**
- The oracle runs on Windows with Node 24.14.1.
- Reference files are unmodified (checksums unchanged).
- The oracle produces identical output on two runs.
- The source-hash guard fails when the extracted text is altered (verified with a deliberate negative test on a temporary copy, not on reference files).
- At least 200 deterministic node-pair fixtures exist.

**Relevant tests**
- Determinism (two runs equal), guard negative test, `graph`, `snap` and `route` smoke tests on known coordinates, parity checker self-consistency.

**Commands**
```powershell
node tests/oracle/reference_oracle.cjs graph
node tests/oracle/reference_oracle.cjs snap --x -244.0 --z 263.1
node tests/oracle/reference_oracle.cjs route --fx <x> --fz <z> --tx <x> --tz <z>
python scripts/verify_phase1.py --step D
```

**Complete when:** the oracle and fixtures are delivered and verified. Location-pair fixtures and the real parity assertions are intentionally deferred to Step F, because `locations.json` does not exist until Step E.

---

### Step E — Geographical Preprocessing Pipeline

**Objectives**
- Build a reproducible Python pipeline that generates the graph, locations, snaps and blocked-edge data.

**Implementation tasks**

*Configuration (`preprocessing/config.json`)*
```
{ "snap_max_distance_m": 75,
  "walk_speed_mps": { "default": 1.3, "steps": 0.55, "corridor": 1.15 },
  "access_walk_speed_mps": 1.3,
  "eligible_road_types": [ ...derived and asserted against the reference... ],
  "excluded_road_types": ["runway", "taxiway"],
  "closed_match_tolerance_m": 2.5,
  "entrance_building_tolerance_m": 3.0,
  "near_miss_threshold_m": 1.5,
  "merge_name_distance_m": 30.0,
  "coordinate_round_digits": 3 }
```
No constant is hardcoded in the code. The eligible road-type list is asserted against the reference at pipeline start.

*Graph construction*
1. Load `data/original/campus.json` and verify its SHA-256 against `CHECKSUMS.txt`; abort on mismatch.
2. Iterate roads in array order. Skip ineligible types. For each consecutive point pair compute node keys (`floor(v*10 + 0.5)`) and the edge ID, counting every pair so IDs never shift.
3. Create nodes lazily; node position is the coordinate of the first point that created the key (reference behaviour). `length_m` uses the two nodes' stored coordinates.
4. Same-node pairs (self-loops, zero length) are excluded and recorded under `skipped_segments`. Closed and no-entry segments are kept and flagged `default_blocked`. Parallel edges are preserved with distinct IDs.
5. `walk_time_s = length_m / speed(road_type)`.
6. Compute structural components over all eligible edges and routable components over edges that are not default-blocked, using iterative traversal. Assign IDs as in section 3. Populate node, edge and statistics fields.
7. Sort nodes and edges by ID string for deterministic output.

*Blocked edges*
8. Read `CLOSED` and `NOENTRY` from the reference file programmatically and assert equality with the values the code uses. Apply the reference rules exactly (2.5 m, both endpoints and midpoint; strict-interior segment crossing), flagging rather than dropping. Report edges, names, types and length per rule, rules that match nothing, and the effect on connectivity.

*Locations*
9. Build locations from the runtime-assembly findings of Step B. Candidates: named places, named buildings, utilities. Excluded: lanes, unnamed records, `people.json`.
10. Attach `info` records (hours, website, operator, OSM reference) by normalised-name equality or footprint containment or proximity within the configured distance. An `info` record alone never creates a location unless Step B shows the reference treats it as a destination. Unmatched `info` records are listed in the report.
11. Merge a place and a building only if the normalised names are equal and they are within `merge_name_distance_m`, recording `merged_from`. Other same-name records remain separate with the flag `duplicate_name`.
12. Use the reference's own categories where reproducible from code; otherwise `uncategorised`.
13. Aliases come from `alt` arrays and the reference acronym rule. Generic `SYN` entries become top-level `search_synonyms`, not aliases. Alias collisions are reported, never silently resolved.
14. Entrance matching: attach `dpts` entrance and main-entrance points to a location when the point lies inside its footprint or within the configured tolerance of the boundary (point-in-polygon plus point-to-segment distance). Add the reference `GATES` entries for Girls Hall 6 as `reference_gate`. Empty `entrances` is valid; entrances are never fabricated.

*Snapping and virtual splitting*
15. Snapping candidates are snappable edges (not corridors), not default-blocked, in `rc0`, found with a uniform grid index whose results must equal brute force. Nearest point on a segment is clamped to `t` in [0, 1]. Candidates whose connector strictly crosses a no-entry line are rejected in favour of the next nearest.
16. With entrances, every entrance is snapped (`entrance_snaps`) and the one with the smallest snap distance is primary (documented as nearest-by-snap, not nearest-by-route). Without entrances, the anchor is snapped with method `anchor_nearest_edge` and `provisional = true`.
17. Status rules: `snapped` if distance is at most the threshold, `too_far` if above, `no_eligible_edge`, `blocked_by_no_entry`, `unreachable_component` if the only nearby candidate is outside `rc0`. If a nearer edge exists in another routable component, add the warning `closer_edge_in_isolated_component`. No location is dropped for failing to snap. `snapped` means only that a walkable segment exists within the threshold.
18. Virtual splitting: pure function `split_edge(length, time, t)` returning two sub-edges proportional to `t`. `t = 0` or `1` collapses to the existing node, with no zero-length edge. Same-edge source and destination travel `|t1 - t2| * length`. The original edge and ID are preserved, and split pieces are request-local and never written to disk.

*Outputs*
19. Write `nodes.json`, `edges.json`, `locations.json`, `default_blocked_edges.json`, `graph_statistics.json` and `preprocessing_report.json` to `data/processed/`.
20. Generate `docs/figures/graph_overview.svg` with a hand-written stdlib SVG writer: main routable component grey, other components coloured, default-blocked edges red, `too_far` locations marked.

**Expected files and deliverables**
- `preprocessing/campuspath_prep/*`, `preprocessing/run_preprocessing.py`, `preprocessing/config.json`.
- The six generated files, the SVG overview, `scripts/check_reproducibility.py`.

**Acceptance criteria**
- All six files validate against the contracts and contain no timestamps, absolute paths or NaN.
- Two runs produce byte-identical files.
- Every edge references existing nodes; every default-blocked edge exists in `edges.json`.
- Every location has an explicit snap status. Provisional snaps are labelled. No entrance was fabricated.
- Every `too_far`, `unreachable_component`, provisional and `duplicate_name` location is listed in the report.
- No unreachable location was silently connected. No coordinates were merged approximately.

**Relevant tests**
- Smoke validation against the schemas, reproducibility check, grid-versus-brute-force snap spot check, visual inspection of the SVG (described in the report).

**Commands**
```powershell
python preprocessing/run_preprocessing.py
python scripts/check_reproducibility.py
python scripts/verify_phase1.py --step E
```

**Complete when:** outputs are generated, valid and reproducible, and reviewed. Commit only after approval.

---

### Step F — Automated Testing

**Objectives**
- Verify the pipeline and data with executed, non-weakened tests.

**Implementation tasks and required coverage**
1. **JSON parsing and integrity:** `campus.json` loads, checksum matches, required keys exist, coordinate arrays have even length, no NaN.
2. **Stable IDs:** node ID from a hand-computed key; edge IDs unique, pattern-valid and pointing to valid road and segment indices; IDs identical across two runs; node IDs unaffected by shuffling road order on a synthetic dataset.
3. **Coordinate handling:** key rounding, including negative and exact .5 cases, compared against Node's `Math.round` through one subprocess call.
4. **Distances:** 3-4-5 triangle, axis-aligned, zero-length, large values; every stored `length_m` equals its recomputation within 1e-3.
5. **Shared intersections:** synthetic crossing roads with a shared vertex give a degree-4 junction; crossings without a shared vertex create no junction; vertices 0.2 m apart that round to different keys are not merged.
6. **Parallel and duplicate edges:** two roads over the same node pair give two edges with distinct IDs; real-data counts match the report.
7. **Components:** synthetic graph with three components and an isolated node; structural versus routable behaviour as specified in section 3.4; component sizes sum to the node count in both tables; `rc0` is the largest.
8. **Snapping:** interior point, beyond an endpoint (clamps to 0 and 1), on the segment, zero-length segment; grid index equals brute force on at least 500 random points; no-entry rejection; threshold boundary at 74.9, 75.0 and 75.1 m; entrance preferred over anchor; unreachable-component status.
9. **Virtual splitting:** lengths and times sum to the original within 1e-9; `t = 0`, `t = 1`; same-edge rule.
10. **Default blocked edges:** rules equal the reference constants; every `blocked_reason` references an existing rule; blocked edge sets in `edges.json` and `default_blocked_edges.json` are identical; a synthetic edge on a closed polyline is flagged and one 3 m away is not.
11. **Contracts:** all generated files validate; the "no timestamps or absolute paths" check exists.
12. **Reproducibility:** two pipeline runs give byte-identical outputs.
13. **Oracle parity** (requires Node and `reference/`):
    - Node set (by key), edge count and total length of our unblocked `rc0` graph equal the oracle's graph (length within 1e-6). Any difference is reported with examples and never hidden by loosening the test.
    - For the 200 or more node pairs, a test-only Dijkstra located in `tests/` (labelled as a test helper, not the product algorithm) over our `edges.json` (unblocked, `rc0`, `walk_time_s`) matches the oracle time within 1e-6 relative.
    - Generate and check at least 30 location-to-location pairs: network time plus access times versus the oracle's `sec`, within a documented tolerance, with every mismatch listed and explained.
    - The helper is also tested on a hand-built graph whose shortest path is known by inspection, so a shared data error cannot pass silently.

Tests that need `reference/` or Node use `skipTest` with an explicit message. The verification script reports them as skipped, not passed.

**Expected files and deliverables**
- `tests/unit/test_*.py`, `tests/oracle/test_parity.py`, synthetic fixtures, `tests/fixtures/oracle_expected_routes.json` (extended with location pairs).

**Acceptance criteria**
- All required test areas exist and have been executed.
- Exact run, passed, failed and skipped counts are reported.
- Real failures are fixed at the cause. No assertion was weakened.
- Oracle parity ran on the owner's machine, or the report states why it was skipped.

**Commands**
```powershell
python -m unittest discover -s tests -p "test_*.py" -v
python scripts/verify_phase1.py --step F
```

**Complete when:** all tests pass, or each failure is explained and awaiting the owner's decision. Commit only after approval.

---

### Step G — Documentation

**Objectives**
- Document the system, data and methodology truthfully, with generated statistics.

**Implementation tasks**
1. `docs/architecture.md`: system diagram, module boundaries, data flow, ID scheme, Python/C++/React responsibilities, how the C++ engine will load the processed files, cost model (time versus distance, A* heuristic `euclid / max_walk_speed_mps`), virtual-edge strategy, immutable base graph with request-local virtual nodes.
2. `docs/contracts.md`: finalised from Step C.
3. `docs/attribution.md`: original project, URL, creator (Nisarg Parashar), permission statement (educational, non-commercial) with a note to retain written evidence, what was found about a licence file, reused versus independently implemented, statement that the reference JavaScript routing is not part of the product. The `osm` fields suggest OpenStreetMap-derived data, which requires "© OpenStreetMap contributors" under ODbL. This is stated as probable and to be confirmed with the creator, citing the count of records with `osm`.
4. `docs/data_dictionary.md`: every field of every generated file, its source, units, nullability, category mapping, and the runtime modifications found in Step B.
5. `docs/preprocessing.md`: pipeline steps, PowerShell commands, config reference, graph-generation method, distance and time calculation, snapping and virtual-split method, blocked-edge derivation, structural versus routable components, scale-validation status and what is needed to verify it, oracle usage and parity definition, reproducibility procedure, Python version, generated statistics.
6. Update `README.md`: purpose, honest status, quick start, folder map, attribution summary, links.
7. `scripts/render_doc_stats.py` fills statistics sections from the generated JSON so no number is typed by hand.

**Known limitations that must be stated**
- Coordinate scale unverified unless anchors are supplied.
- The 75 m snapping threshold is not entrance validation.
- Walking times are estimates from reference constants, not measurements.
- The `lv` and `b` semantics are not fully understood.
- Closed and no-entry rules come from the reference author's local knowledge and are not independently verified.
- No wheelchair-accessibility claim; `steps` is only a flag.
- Oracle comparison shares the same underlying data, so shared data errors cannot be detected by it.

**Acceptance criteria**
- All six documents exist.
- Every statistic is generated from the output JSON.
- Attribution and licence uncertainty are stated honestly.
- The contracts document matches the actual output shapes.

**Relevant tests**
- Re-running `render_doc_stats.py` produces no diff; a check that documents contain no stale numbers.

**Commands**
```powershell
python scripts/render_doc_stats.py
python scripts/verify_phase1.py --step G
```

**Complete when:** documentation is delivered and reviewed. Commit only after approval.

---

### Step H — Final Verification

**Objectives**
- Prove that Phase 1 acceptance criteria are met, with executed evidence.

**Implementation tasks**
1. Extend `scripts/verify_phase1.py` with `--all`. It must:
   1. Verify checksums (ZIP, original tree, reference copy, `campus.json`, copied dataset, the four reference source files).
   2. Confirm the original folder and ZIP are unmodified and that `git status` shows no change to `data/original/campus.json`.
   3. Confirm the initial commit is intact and an ancestor of HEAD.
   4. Run preprocessing twice into temporary directories, compare hashes, and confirm `data/processed/` equals the first run.
   5. Validate every generated file against the contracts.
   6. Run the complete unit test suite and print run, passed, failed and skipped counts.
   7. Run the oracle parity tests, or print `SKIPPED: <reason>`.
   8. Print a summary table of key statistics and warnings, and exit non-zero on any failure.
2. Write `docs/phase1_report.md`:
   - What was implemented and the files created or modified.
   - Real test results with exact counts.
   - Failures and how they were fixed.
   - A status table per item using exactly these labels: **Implemented / Executed / Unit tested / Integration (oracle) tested / Manually verified / Not tested**.
   - Known issues, open decisions, remaining tasks.
   - Each completion criterion in section 8 marked met or not met, with evidence.

**Acceptance criteria**
- `verify_phase1.py --all` exits 0 and its output is in the report.
- All criteria in section 8 are marked with evidence.

**Commands**
```powershell
python scripts/verify_phase1.py --all
git status --short
git log --oneline --all
```

**Complete when:** the report is delivered. The tag `phase1-complete` is created only if every criterion is verified and the owner explicitly approves. Otherwise no tag is created and the blockers are listed.

---

## 3. Component and edge connectivity contracts

These definitions replace the single `component_id` used in the earlier prompt.

### 3.1 Stable identifier conventions

| Entity | Format | Notes |
|---|---|---|
| Node | `n_<kx>_<kz>` | `kx = floor(x*10 + 0.5)`, `kz = floor(z*10 + 0.5)`; minus signs kept; derived from coordinates only |
| Edge | `e_<roadIndex>_<segIndex>` | Index in the `roads` array and 0-based consecutive pair index; every pair is counted, including later-skipped pairs; valid for the recorded `campus.json` checksum |
| Location | `loc_<source>_<index>` | `source` is `place`, `building`, `info` or `util`; independent of name text; merged records keep the primary source ID and list `merged_from` |
| Structural component | `sc<k>` | Numbered by node count (largest first); ties broken by the smallest node ID as a string |
| Routable component | `rc<k>` | Same ordering rule; `rc0` is always the main routable component |
| Blocked rule | `closed_<k>` or `noentry_<k>` | Index in the reference `CLOSED` or `NOENTRY` list |

### 3.2 Definitions

| Concept | Definition |
|---|---|
| Structural component | A connected component computed over **all eligible edges, including default-blocked edges** |
| Routable component | A connected component computed over **only edges that are not default-blocked** |
| Main routable component | `rc0`. It is used for normal navigation and for reference-oracle parity, because the reference removes blocked segments before computing components |

### 3.3 Node, edge and snap fields

**Node**
```json
{
  "id": "n_-244_2631",
  "x": -24.4,
  "z": 263.1,
  "structural_component_id": "sc0",
  "routable_component_id": "rc0",
  "degree_structural": 3,
  "degree_routable": 3
}
```
- A node whose incident edges are all default-blocked forms a singleton routable component and has `degree_routable = 0`. Its routable component ID is never `null`.
- Parallel edges are counted separately in degrees.

**Edge (connectivity fields)**
```json
{
  "default_blocked": true,
  "blocked_reason": { "rule": "closed_3", "basis": "reference_hardcoded" },
  "structural_component_id": "sc0",
  "from_routable_component_id": "rc0",
  "to_routable_component_id": "rc7",
  "joins_routable_components": true
}
```
- There is **deliberately no single `routable_component_id` on an edge**, so a default-blocked edge that connects two routable components is never given a misleading single ID.
- `structural_component_id` is always defined and describes edge connectivity, because both endpoints necessarily share one structural component.
- `from_routable_component_id` and `to_routable_component_id` record how the endpoints relate to routable components.
- `joins_routable_components` is `true` when the two endpoint IDs differ, which can only happen for default-blocked edges.
- For an edge that is not default-blocked, the two endpoint routable IDs are always equal.

**Snap object**
- `snap.component_id` is renamed `snap.routable_component_id`.
- Snap candidates are unblocked edges, so both endpoints share one routable component.
- Status `unreachable_component` means the snapped routable component is not `rc0`.
- The warning `closer_edge_in_isolated_component` is kept.
- The same field applies to each entry of `entrance_snaps`.

### 3.4 Statistics and tests

**`graph_statistics.json`**
- Two component tables, structural and routable. Each row has ID, node count, edge count, total length, bounding box and an `is_main` flag (main means `sc0` or `rc0` respectively).
- A `default_block_effect` section: structural component count, routable component count, number of blocked edges that join distinct routable components, and length removed from the main component by default blocks.

**Tests added for this correction**
- Synthetic graph in which one blocked edge links two parts: 1 structural component, 2 routable components, and the blocked edge has different endpoint routable IDs with `joins_routable_components = true`.
- Every unblocked edge has equal endpoint routable IDs.
- Every edge's endpoints share one structural component.
- Component node counts sum to the node count in both tables.
- A node with only blocked edges is a routable singleton with `degree_routable = 0`.
- Oracle parity uses unblocked edges within `rc0`.
- Schema and fixture checks for the new fields.

### 3.5 Parts of the earlier prompt that change

| Earlier prompt section | Change |
|---|---|
| Component ID convention | `c<k>` replaced by `sc<k>` and `rc<k>` |
| Node contract | `component_id` and `degree` replaced by the four fields in section 3.3 |
| Edge contract | `component_id` replaced by the structural ID and the endpoint routable IDs |
| Location snap | `component_id` replaced by `routable_component_id` |
| Pipeline component step | Compute both component sets; routable set used for parity and snapping |
| Statistics | Two component tables plus `default_block_effect` |
| Completion criterion on components | Both component types reported and tested |
| Test coverage items on components and parity | Updated as above |

---

## 4. Git checkpoint and approval procedure

### 4.1 After each completed step

1. Run all tests relevant to the step.
2. Run `git status --short` and `git diff --stat`.
3. Show the files created or modified.
4. Show the actual test results (run, passed, failed, skipped).
5. Report failures and unresolved issues.
6. **Stop.** Do not stage, commit or start the next step.

### 4.2 After the owner's explicit approval

1. Stage named paths only. `git add -A` and `git add .` are not used.
2. Commit with the message `Phase 1 / <step letter>: <short summary>`.
3. Do not push.

### 4.3 Prohibited actions

- Never rewrite, amend or delete the existing initial commit.
- Never run `git commit --amend`, `git reset` (hard or otherwise on committed history), `git rebase`, `git filter-branch`, `git push --force`, or any command that rewrites history.
- Never untrack or remove tracked original files (`git rm`) without explicit instruction.
- Never create the `phase1-complete` tag until every acceptance criterion in section 8 has been verified in Step H and the owner explicitly approves.

### 4.4 Initial-commit protection

- Step A records the hash of the initial commit in `CHECKSUMS.txt`.
- Every later `verify_phase1.py` run confirms that this commit still exists and is an ancestor of HEAD.

---

## 5. Preservation of the existing workspace and checksum requirements

### 5.1 Three separate zones

| Zone | Location | Rule |
|---|---|---|
| Original source | `iitk-3d-map-main/` and `iitk-3d-map-main.zip` in the workspace root | Read-only. Never deleted, overwritten, renamed, reformatted or modified. No scripts run from or write into these paths, so no cache files appear there. |
| Reference copy | `reference/iitk-3d-map-main/` | Verified copy of the extracted folder. All analysis and the oracle read this copy, never the originals. |
| Generated CampusPath data | `data/original/campus.json`, `data/processed/` | Copied dataset (byte-identical) and generated outputs. |

### 5.2 Checksum requirements

| Check | Method | Failure behaviour |
|---|---|---|
| ZIP integrity | SHA-256 of `iitk-3d-map-main.zip` recorded in `CHECKSUMS.txt` and re-checked | Stop |
| Original folder versus ZIP | Compare every extracted file with the corresponding ZIP entry by reading the ZIP directly, without extracting | Stop |
| Original tree manifest | SHA-256 of every file written to `checksums/original_tree.sha256` before any other work, re-checked by every later verification run | Stop |
| Reference copy | File-by-file SHA-256 comparison against the original folder and against the ZIP; file counts equal | Do not proceed if any check fails |
| Dataset copy | `data/original/campus.json` SHA-256 equals the original `campus.json` | Stop |
| Key source files | SHA-256 of `js/ui/directions.js`, `js/world/roads.js`, `js/world/data.js`, `js/ui/search.js` recorded | Stop |
| Pipeline start | The pipeline verifies the `campus.json` checksum before running | Abort |
| Edge-ID validity | The `campus.json` checksum is stored in `preprocessing_report.json` and `default_blocked_edges.json` | Documented |

### 5.3 Git-related protections

- `.gitattributes` marks `iitk-3d-map-main/**` and `data/original/campus.json` as non-text (`-text`). Git therefore cannot alter their bytes through line-ending conversion.
- Line-ending rules apply only to CampusPath-owned paths.
- Step A checks whether the initial commit already tracks the original folder or ZIP. If so, they stay tracked and unchanged.
- `reference/` is untracked by default (section 7).

---

## 6. Rules carried over from the original Phase 1 prompt

1. Original geographical data is never modified.
2. All core routing algorithms are implemented later, independently, in C++. Python is used only for preprocessing and validation. The original JavaScript routing code is reference-only.
3. Stable node and edge IDs are used everywhere.
4. Distance and travel time are always separate.
5. Original coordinates and geometry are preserved.
6. No false intersections. Node merging happens only on the exact reference key. Near-misses are reported, never merged.
7. No fabricated locations, entrances, descriptions, hours, categories or statistics. Unknown values are `null` or an explicit `unknown` or `provisional` marker.
8. Unreachable or distant locations are never silently connected. Every location keeps an explicit snap status.
9. No wheelchair-accessibility claim. A `steps` flag is not accessibility.
10. Coordinate scale is not claimed verified without anchors. Distance uses planar Euclidean calculation only, never Haversine on local x/z.
11. Generated files contain no timestamps, absolute paths or machine-specific values.
12. `people.json` is neither processed nor published.
13. No unnecessary dependencies. Working functionality is preserved. Tests are never weakened to pass. Completion is never claimed without executed evidence.
14. If real data contradicts an assumption, the discrepancy is documented and not guessed.
15. The snapping threshold is 75 m and configurable. A snap within the threshold does not prove a valid entrance connection.

---

## 7. Technical conflicts and open decisions

| # | Item | Status and proposed handling |
|---|---|---|
| 1 | **Coordinate-scale anchors** | **Needed from the owner.** At least three real campus distances with sources, supplied as `data/validation/scale_anchors.json`. Not needed before Step E, but without them Step H reports the scale as `unverified_reference_formula_only`. |
| 2 | **Is `reference/` tracked in Git?** | Default is untracked, because it duplicates the original folder already in the workspace and the ZIP carries no licence file. Single-line change in `.gitignore` if the owner wants it tracked. Needs confirmation. |
| 3 | **Contract freeze at Step C** | Contracts are frozen at 1.0.0 before pipeline code exists. If Step E reveals a contract error, the agent stops and proposes a versioned change instead of editing quietly. Needs confirmation. |
| 4 | **Oracle fixtures and parity timing** | Step D can only produce node-pair fixtures. Location-pair fixtures and the real parity assertions run in Step F, after `locations.json` exists in Step E. |
| 5 | **Whether the initial commit tracks the originals** | Determined by the agent in Step A. Does not require a decision unless something unexpected is found. |
| 6 | **Python launcher** | `py -3` versus `python` and MSYS2 versus Windows Python are detected and documented in Step A. |
| 7 | **OpenStreetMap attribution** | The `osm` fields suggest OSM-derived data. Treated as probable until the creator confirms. The owner should ask the creator. |
| 8 | **Locations beyond the threshold or in isolated components** | Preliminary replication suggests a number of places lie more than 60 m from the network. The owner decides how to treat them after Step E. |
| 9 | **Report size** | Reports contain lists and counts only. Generated files are not reprinted, to limit token use. |

---

## 8. Phase 1 completion criteria

Phase 1 is complete only if every item below is true and evidenced in `docs/phase1_report.md`.

1. The original folder and ZIP are unchanged, the reference copy is verified, and `data/original/campus.json` is byte-identical to the original (SHA-256 recorded and re-verified).
2. All six generated files exist in `data/processed/`, validate against the contracts, and contain no timestamps, absolute paths or NaN.
3. Two independent preprocessing runs produce byte-identical outputs.
4. Node and edge IDs follow the documented scheme and are unique. Every edge references existing nodes. Every default-blocked edge exists in `edges.json`.
5. Structural and routable components are both computed, reported and tested, and the endpoint relationship of default-blocked edges is documented (section 3).
6. Graph parity: our unblocked `rc0` graph matches the reference oracle's graph (node set, edge count, total length), or each discrepancy is listed with an evidenced explanation.
7. Component analysis is complete. Every component is listed with size and bounds. Locations in isolated components or beyond the snap threshold are listed individually. None was silently connected.
8. Every location carries an explicit snap status. Provisional (anchor-based) snaps are labelled. No entrance was fabricated.
9. Distance and travel time are separate everywhere. Speed constants and their source are documented. The coordinate-scale status is stated honestly.
10. The oracle runs on Windows with Node 24, answers node, route and snap queries, and the Phase 2 regression fixtures exist.
11. All required tests were executed. The report lists exact run, passed, failed and skipped counts. No failure is hidden, and no test was weakened.
12. All documents exist. Numbers in them come from generated output. Attribution and licence uncertainty are stated honestly.
13. No C++ engine, server or frontend code was written. No third-party dependencies were added. `campus.json` was not modified. The original folder and ZIP are unchanged. The initial commit is intact.
14. Every commit was made only after the owner's explicit approval, and the tag `phase1-complete` is created only after items 1–13 are verified.

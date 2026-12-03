# CampusPath — Step B analysis notes

Every number below comes from a saved script in `preprocessing/analysis/` and is stored in a results file
under `preprocessing/analysis/results/`. Nothing here was typed from memory. All graph figures come from an
**independent Python re-implementation** of the reference routing rules, not from running the JavaScript;
they must be confirmed against the real JS when the oracle is built (Step D).

| Results file | Produced by | Content |
|---|---|---|
| `results/inventory.json` | `inventory.py` | per-key record counts, field frequencies, facets, samples |
| `results/reference_rules.json` | `reference_rules.py` | parsed constants, line references, runtime-modification scan, scale evidence |
| `results/graph_stats.json` | `graph_stats.py` | graph, structural and routable components, blocked-rule effects, near misses |
| `results/destinations.json` | `destinations.py` + `runtime_model.py` | derived runtime destinations (static emulation) |
| `results/snap_analysis.json` | `snap_analysis.py` | snap distances under reference rules |
| `results/data_quality.json` | `data_quality.py` | missing fields, duplicate names, entrances, scale plausibility |

Reproduce: `$env:PYTHONDONTWRITEBYTECODE=1; python preprocessing/analysis/run_all.py`.
Inputs: `data/original/campus.json` (checksum verified against `CHECKSUMS.txt` before use) and `reference/iitk-3d-map-main/js`.

---

## 1. Dataset inventory (`results/inventory.json`)

Coordinates are local planar `[x, z]` numbers (metres per the reference formula, scale unverified, see section 9).
All coordinate arrays are even-length, finite, flat `x,z,x,z,...` (roads, dlines, links) or a list of such rings (buildings, areas).

| Key | Records | Record shape | Notes |
|---|---:|---|---|
| `buildings` | 613 | `r` rings, `t`, `n`, `fn`, `alt`, `ab`, `l`, `hn`, `feat`, `s`, `sty`, ... | 191 named, 422 unnamed; 4 have more than one ring |
| `roads` | 1135 | `p` flat points, `t`, `n`, `s`, `lv`, `b`, `w` | 83 named, 1052 unnamed; 2 to 77 points each |
| `areas` | 120 | `r` rings, `t` | park 27, resid 25, pitch:* 39, parking 9, others |
| `rails` | 3 | flat `[x,z,...]` | rendering only |
| `labels`, `points`, `walks` | 0 | — | **empty in the data**; filled at runtime from other keys |
| `places` | 168 | `n`, `x`, `z`, `c`, `a`, `s`, `alt` (8), `x4` | `c` categories below |
| `lamps`, `trees` | 23, 20 | `[x,z]` | rendering only |
| `dpts` | 267 | `t`, `x`, `z`, `r`, `n` | detail points, see table below |
| `dlines` | 54 | `t`, `p`, `lv`, `w`, `src`, `x4` | corridor 29, metro 9, wall 6, power 5, fence 2, canal 1, ditch 1, hedge 1 |
| `lanes` | 58 | `n`, `x`, `z` | road-name labels only (4th Avenue appears 4 times, 6th Avenue 6, Main Road 4) |
| `info` | 255 | `n`, `x`, `z`, `k`, `h`, `web`, `op`, `osm`, `sh`, `lv`, `wc`, `cu`, `ph`, `ds`, `alt` | see below |
| `util` | 64 | `t`, `n`, `x`, `z`, `h` | 19 named; feeds "nearby facilities" (`spots.js:12`), not destinations |
| `links` | 51 | `q`, `s`, `lv`, `ax` | hall corridors (rendering) |

**Roads by type** (`results/inventory.json`, `roads_facets`)

| Type | Count | Type | Count | Type | Count |
|---|---:|---|---:|---|---:|
| residential | 672 | steps | 25 | tertiary | 5 |
| footway | 172 | unclassified | 21 | secondary | 3 |
| service | 111 | path | 13 | trunk | 3 |
| cycleway | 61 | living_street | 9 | runway / taxiway / trunk_link | 1 / 1 / 1 |
| corridor | 30 | track | 7 | | |

Road fields: `lv` on 48 roads (values 1 and 2), `b` on 42 (always 1), both on 37, `w` on 3, `s` on all (`n` 1127, `o` 8).
Meaning supported by the JS: `lv` + `b` are rendered as raised walkways at height `lv*4.2` (`details.js:65`) and skipped for ground footways
(`roads.js:14`); `w` is a width override (`roads.js:12`). **Not supported by any JS: the meaning of `s`, `src`, `x4`, `rs`, `ml`, and `b` without `lv`
(`details.js:77` uses it for something I did not decode). They are recorded as `unknown`.**

**Places by category `c`:** academic 29, civic 32, food 34, health 2, hostel 22, shop 30, sports 17, worship 2 (sum 168).

**Buildings by type `t`:** yes 272, residential 110, house 74, dormitory 71, university 66, retail 10, school 4, then 1 each of construction,
hospital, kindergarten, office, pavilion, train_station.

**`info` (255):** all 255 carry `osm` (node 99, way 153, relation 3); `h` hours 26, `web` 44, `op` 23, short name `sh` 47, level `lv` 81,
`k` kind on 161 (fast_food 19, restaurant 19, university 11, pitch 11, ...). `wc` appears on 14 records (yes 12, no 2); the card renders it as
"Step-free / Not step-free" (`cards.js:58`). It is sparse and unverified, so no accessibility claim may be built on it.

**`dpts` by type:** entrance 143, entrance_main 13, gate 16, lift_gate 3 (the entrance-like ones), hn 40, power_tower 12, toilets 9, water 6, bike 5,
helipad 4, planter 4, water_tower 3, comm_tower 2, fountain 2, and 1 each of atm, bus, ev, hydrant, post. 45 `dpts` are named, but **none of
the 143 `entrance` or 13 `entrance_main` records has a name**.

---

## 2. Reference routing code (`js/ui/directions.js` unless stated; `results/reference_rules.json`)

| Rule | Lines | Finding |
|---|---|---|
| Road eligibility | 32 | `ROAD[r.t]` or `t==='corridor'`, excluding `runway`, `taxiway`. `ROAD` (`roads.js:3`) has **no `corridor` key**: corridor is an explicit exception |
| Eligible types in the data | — | corridor, cycleway, footway, living_street, path, residential, secondary, service, steps, tertiary, track, trunk, trunk_link, unclassified (14); 2 roads skipped |
| Node key | 30 | `Math.round(x*10)+','+Math.round(z*10)`: half rounds toward +infinity. Plan formula `floor(v*10+0.5)` agrees on all 13490 coordinates |
| Node position | 30 | the **first** coordinate that creates a key; later points with the same key are ignored |
| Segment creation | 35 | consecutive points; skipped if same node, `isClosed`, or `crossesNoEntry` (tested in that order); `prev` still advances |
| Skip tests use | 35 | stored node positions, not raw coordinates |
| Nodes of skipped segments | 30, 35 | nodes are created **before** the tests, so skipped segments can leave isolated nodes |
| `CLOSED` | 4–12 | 7 polylines, rule index `closed_0..closed_6` |
| `NOENTRY` | 13–19 | 5 two-point lines, rule index `noentry_0..noentry_4` |
| `segX` | 22–23 | proper crossing, `0<t<1 && 0<u<1` strictly, parallel (|d|<1e-9) is no crossing |
| `nearPoly` / `isClosed` | 25–27 | within **2.5 m** (strict `<`); closed only if both endpoints **and** midpoint are near the same polyline |
| Components | 37–40 | iterative DFS over the routable adjacency; main = largest by node count, first one wins ties |
| `NAV.edges` | 41 | only main-component edges, each once; parallel edges are kept |
| Speeds | 44, 46 | walk: `steps` 0.55, `corridor` 1.15, everything else 1.3 m/s; cost = `d / speed`. A cycle table exists but is out of scope |
| `navSnap` | 47–51 | ignores `corridor` edges; closest point with `t` clamped to [0,1]; **connector must not strictly cross a no-entry line**; first edge wins ties; main component only; **no distance limit** |
| `navRoute` | 52–73 | binary-heap Dijkstra on `NAV.adj`; start seeded on both ends of the snapped edge; same-edge shortcut at line 65 |
| Access time | 71 | `sec = tot + (sA.d + sB.d)/1.3`: connectors cost time at 1.3 m/s |
| Polyline | 64–70 | route points include the two connector segments and both snap points |
| `GATES` | 20–21 | one entry: `girls hall 6` with AB Gate (-134, 869) and CD Gate (-20, 972); `navRouteGated` 182–191 adds connector time |
| `cleanName` | `world/buildings.js:20` | strips ", IIT Kanpur"/"IITK", fixes `P K `, `Dept Of`, `H.R.`, `HallN`, collapses spaces |
| Lat/lon | `ui/my-location.js:4` | see section 9 |

---

## 3. Does runtime code change the routing graph? **No.**

Evidence (`results/reference_rules.json`, `runtime_modifications`):

* The routing graph is built once from `data.roads` at `directions.js:32`. `data` is `CAMPUS`, the parsed `campus.json` (`data.js:3`, `main.js:21`).
* A scan of every `js/` file found **6 references to the roads array and 0 writes to it**: `directions.js:32`, `roads.js:9`,
  `details.js:39, 65, 77, 84`, all reads. One generic assignment-pattern match (`data.js:7`, `r.n='CMHW'`) is on `data.info`, not roads.
* `data.js` touches only `places`, `buildings` and `info`; it never reads or writes `roads`.
* Hall 12/13 corridors go into `window.__h13cor`, read only by `landmarks/halls.js:29` for drawing. They are **not** roads and not in `NAV`.

**Therefore the routing graph equals the raw `campus.json` roads after the reference's own filtering (section 2). Effect of runtime changes on routing: zero.**
The oracle can read `data/original/campus.json` directly for the graph.

**Runtime changes that do affect destinations (not routing)**

| `data.js` line | Change |
|---|---|
| 4 | removes places "Wazwan Foods" and "Chocolate Room" (168 → 166) |
| 6–7 | renames building and info record "Counselling Service" to "CMHW", with new `fn` and `alt` |
| 11–16 | adds 10 Hall 13 buildings (8 named) from an embedded layout |
| 20–27 | removes the 8 Hall 12 source buildings and re-adds a mirrored layout (net named buildings 191 → 199) |
| 29–32 | adds alias names from `data/styles.json` to buildings |

---

## 4. Runtime destination assembly (`results/destinations.json`)

**Method and limits.** Derived by static emulation of `data.js`, `buildings.js:71-156`, `places.js`, `power-entrances.js:52`, `labels.js:4`,
`search.js:3-9`. Not run in a browser. Labels pushed by `js/landmarks/*` (6, listed below) are **not derived**.

**Pipeline** (all in one shared scope, loaded in `index.html:43-87` order):

1. `buildings.js:147-155`: each named building becomes a label unless its name matches `SKIP` (line 19). `Hall N <suffix>` buildings become kind `blk`
   labels named `Hall N <suffix>` (cat `food` if mess/canteen, else `hostel`); a bare `Hall N` only feeds `hallGroups`. `b.feat` makes kind `feat`.
   Position is the **vertex average** of the outer ring (`helpers.js:39`), not an area centroid.
2. `places.js:6-11`: extra labels from `info` records: Lecture Hall 8/9, "TB <room>" Tutorial Block rooms (kind `blk`), Tennis Court C1–C6 (kind `blk`), Kargil Circle.
3. `places.js:12`: a `Hall N` label from `hallGroups` when no place has that name.
4. `places.js:14-19`: each `places` record (after `cleanName`) becomes a label **unless a label with the same lower-case name already exists**; `cat` = `p.c`.
5. `places.js:20`: default `tier`: 1 if `TIER1` matches, 3 if food/shop or a few name patterns, else 2.
6. `power-entrances.js:52-54`: `lanes` become kind `lane`; poi and `hn` labels are never searchable.
7. `labels.js:4`: stable sort by tier ascending then rank descending.
8. `search.js:6`: only kinds undefined, `feat`, `lane`, `blk` are searchable; **duplicates by lower-case name keep the first** after the sort.
9. `directions.js:154`: the from/to suggestions exclude `lane`; people and special items need a building label.

**Derived counts**

| | Total | place/building (no kind) | `blk` | `feat` | `lane` |
|---|---:|---:|---:|---:|---:|
| Labels before de-duplication | 426 | — | — | — | 58 |
| Searchable (after de-dup) | 414 | 248 | 118 | 1 | 47 |
| **Routable destinations (no lanes)** | **367** | 248 | 118 | 1 | 0 |

(The place/`blk` split above comes from `destinations.json`, `search_items.table`; the 367 total is `direction_destinations_excluding_lanes.total`.)

| Category | Destinations | | Source of the 367 | Count |
|---|---:|---|---|---:|
| academic | 125 | | `places` records | 150 |
| hostel | 98 | | named buildings (non-hall) | 96 |
| food | 51 | | `Hall N <suffix>` building blocks | 83 |
| shop | 30 | | service-building labels | 5 |
| sports | 25 | | info-derived (L8/L9 2, TB rooms 24, courts 6, Kargil 1) | 33 |
| civic | 33 | | | |
| worship | 3 | | | |
| health | 2 | | | |

* **Category source:** places use the data field `c`; buildings use the regex function `bcat()` (`buildings.js:22-24`) on the name, falling back to
  `hostel` for dormitory/residential/house types, else `academic`. Eight categories: academic, hostel, food, shop, sports, worship, health, civic.
* **De-duplication:** 12 labels dropped by name (4th Avenue 3, 6th Avenue 5, Main Road 3, Technopark 1); 16 places never became labels
  because a label with the same name already existed (e.g. Girls Hall 1, Visitor Hostel, Old Shopping Complex, Flight Lab, Nescafé from a building;
  Domino's, ICICI Bank, Union Bank of India from an earlier place; L8 and L9 from the info-derived labels).
* **Aliases:** from `alt` arrays (places 8, buildings 13 plus `styles.json`), `fn`, and the acronym rule at `search.js:8`
  (first letter of each word longer than 1 character; digit words kept whole). There are **4 alias-key collisions** (e.g. `l20` →
  L20 and New Lecture Hall Complex; `health centre` → HC and Health Centre) and **23 acronym collisions** (e.g. `cc` → 4 places, `h5b` → Hall 5 Block A..I).
  The runtime resolves them by score, not uniquely, so aliases cannot be unique keys.
* **`SYN`** (`search.js:4`): 22 generic query rewrites (hospital → health, library → kelkar, ...); applied only when the whole query equals the key.
* **Not derived:** `Cessna VT-DUM` (`academic.js:109`), `Main Gate (SIS)` (`gates.js:18`), `SAC Tower` (`oat-sac.js:28`), `OAT Food Court`
  (`oat-sac.js:110`), `Pronite Stage` (`pronite.js:9`), `India Post Office` (`services.js:31`). Whether each push is conditional was not evaluated.
  None of the six names collides with a derived name.
* **People:** `people.js` adds person search items from `people.json`. Out of scope (plan rule 12).

---

## 5. Graph statistics (`results/graph_stats.json`)

Definitions (plan section 3): **structural** = all eligible non-same-node segments including closed and no-entry; **routable** = the same minus closed and
no-entry (this is what the reference computes). Both use the same node set.

| Figure | Value | Label |
|---|---:|---|
| Roads / eligible / skipped by type | 1135 / 1133 / 2 | — |
| Nodes | 5047 | shared |
| Consecutive point pairs (candidate segments) | 5605 | — |
| Same-node pairs (self-loop, zero length) | 1 (`e_1110_2`, corridor) | skipped |
| Closed segments | 32 | skipped from routable |
| No-entry segments | 2 | skipped from routable |
| **Segments, routable (ok)** | **5570** | routable |
| Segments, structural | 5604 | structural |
| Length, routable / structural | 160604.749 m / 162329.418 m | — |
| Longest / median / mean ok segment | 540.283 / 17.685 / 28.834 m | routable |
| Zero-length raw point pairs | 1 | — |
| Nodes with degree 0 | 24 routable, 0 structural | all 24 touch only closed segments |
| Parallel node pairs (2 segments each) | 31 routable, 31 structural | extra segments 31 |
| **Components, structural** | **28** | main `sc0` = 4820 nodes, 5389 segments |
| **Components, routable** | **54** | main `rc0` = 4786 nodes, 5347 segments |
| Network bounding box (x, z) | [-1698.5, -1686.7] to [1695.7, 1699.4] m | — |

Degree distribution, routable: 0:24, 1:540, 2:3052, 3:1235, 4:192, 5:1, 6:3. Structural: 1:533, 2:3070, 3:1248, 4:192, 5:1, 6:3.
Parallel edges are counted separately in degrees.

**Component tables.** Routable sizes: 4786, 59, 48, 25, 9, 6, 6, 6, 6, 6, 6, 6, 5, 5, 5, 5, 4, 3, 3, 3, 3, then 9 components of 2 and 24 singletons
(full list with edges, length and bounding boxes in `graph_stats.json`).

| ID | Nodes | Segments | Length (m) | Label |
|---|---:|---:|---:|---|
| sc0 | 4820 | 5389 | 156156.652 | structural, main |
| sc1 | 59 | 61 | 594.584 | structural |
| sc2 | 48 | 49 | 2541.073 | structural |
| sc3 | 25 | 27 | 2037.994 | structural |
| rc0 | 4786 | 5347 | 154214.670 | routable, main |
| rc1 | 59 | 61 | 594.584 | routable |
| rc2 | 48 | 49 | 2541.073 | routable |
| rc3 | 25 | 27 | 2037.994 | routable |

**Default-block effect.** The 34 blocked segments (32 closed + 2 no-entry) are not independent: **32 of 34 join two distinct routable components**
(the closed roads are long chains whose interior nodes become singletons). Main structural component 4820 nodes vs main routable 4786; the main
routable is a subset of the main structural. Blocked-segment length inside `sc0`: 1724.669 m; an additional 217.314 m of ok segments is stranded
outside `rc0`; together 1941.982 m, the difference between the two main-component lengths.

| Rule | Segments | Length (m) | Roads |
|---|---:|---:|---|
| closed_0 | 4 | 592.346 | unnamed service |
| closed_1 | 1 | 165.615 | unnamed service |
| closed_2 | 3 | 258.523 | unnamed residential |
| closed_3 | 4 | 240.177 | unnamed service |
| closed_4 | 10 | 144.392 | Hall 12 back connector 3, Hall 13 back connector 7 |
| closed_5 | 10 | 292.916 | Hall 5 Back Connector Road |
| **closed_6** | **0** | 0 | **matches nothing** (airstrip chauraha) |
| noentry_1 | 1 | 12.800 | footway |
| noentry_3 | 1 | 17.900 | cycleway |
| **noentry_0, 2, 4** | **0** | 0 | **match no road segment** (they still reject snap connectors) |

No closed segment also crosses a no-entry line (0).

**Cross-checks (all passed):** components by BFS equal components by union-find (structural and routable); node-key rounding by `js_round`, by
`floor(10v+0.5)` and by exact decimal text arithmetic agree on all 13490 coordinates (0 disagreements). Independent unit tests re-count nodes and pairs.

**Near-miss pairs under 1.5 m** (report only, never merged): 77 node pairs closer than 1.5 m in total; **3 in different routable components**
(also different structural components):

| Nodes | Distance | Routable | Structural |
|---|---:|---|---|
| n_-244_2631, n_-255_2626 | 1.208 m | rc19, rc0 | sc17, sc0 |
| n_-2219_2721, n_-2221_2707 | 1.414 m | rc0, rc22 | sc0, sc20 |
| n_-2102_2702, n_-2116_2707 | 1.487 m | rc0, rc22 | sc0, sc20 |

**Level handling (new finding).** The reference ignores `lv` and `b`: 130 routable segments (1452.672 m, mostly footways) come from raised-walkway roads, and
32 of their 140 nodes are shared with ground-level roads purely because x,z round to the same key. Whether a real level change exists there is not knowable
from the data.

---

## 6. Data quality (`results/data_quality.json`)

| Check | Result |
|---|---|
| Missing name / coordinates | places 0/0, info 0/0, lanes 0/0, dpts 0/0; util 45 of 64 unnamed; buildings 422 of 613 unnamed (valid: unnamed) |
| Degenerate footprints | 0 |
| Text encoding | no mojibake; the only non-ASCII characters in name fields are the é of "Nescafé" and an en dash in one metro line name |
| Duplicate names, places | Domino's 2, ICICI Bank 2, Union Bank of India 2 |
| Duplicate names, buildings | Technopark 2 |
| Duplicate names, info | 15 names repeat (ICICI Bank 4, "IITK academic area corridors" 12, ...) |
| Place name equals a building name | 12 cases (Employees Association, Fire Station, Flight Lab, Girls Hall 1, Gupta Shake, Nescafé, Old Shopping Complex, Saumya Sports, Subway, Tata 1MG Pharmacy, Visitor Hostel, Visitor's Hostel 2) |
| `info` records whose name equals a destination key | 223 of 255; 63 of those carry hours, website or operator |
| `info` records with hours, website or operator | 73 |
| Entrance-like `dpts` | 143 entrance + 13 entrance_main + 16 gate + 3 lift_gate; 0 named entrances; `GATES` has 2 entries, 1 building |

Entrance-to-building matching was **not** attempted (later step).

---

## 7. Snap-distance findings (`results/snap_analysis.json`)

Reference rules: main-routable edges only, no corridors, connectors may not cross a no-entry line. Percentiles by nearest rank. The reference has **no
distance limit**, so every point snaps. Candidate edges: 5324 main, 194 in other components.

| Set | n | Median | p90 | p99 | Max | >30 m | >60 m | >75 m | Closer segment in non-main component |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Place anchors (runtime-filtered) | 166 | 17.2 | 54.1 | 109.9 | 215.8 | 47 | 15 | 10 | 4 |
| Named building vertex-average centres (runtime-effective) | 199 | 24.9 | 65.9 | 91.5 | 100.4 | 86 | 27 | 10 | 3 |
| Derived routable destinations (static emulation) | 367 | 21.8 | 63.8 | 99.3 | 215.8 | 134 | 42 | 20 | 7 |

Distances are metres. **Above 75 m, place anchors:** Mango Orchard 215.8, ACES ground 109.9, Hall 1 99.3, Campus School 98.8, Hall 4 88.9, Hall 2 Canteen 85.6,
Hall 3 78.7, Hall 2 78.4, Institute Sports Stadium 77.8, PE Ground 77.8.
**Above 75 m, named buildings:** Hall 9 Block B 100.4, Hall 9 Block D 91.5, Hall 2 Block A 91.1, Hall 7 Mess 87.9, Hall 3 Mess 86.9, Hall 9 Block F 86.2,
Hall 2 Mess 84.6, Hall 9 Mess 78.0, Hall 5 Mess 76.6, Hall 5 Block H 76.4.
**Closer to a non-main component** (e.g. Outreach Auditorium: 71.5 m to the main component vs 21.8 m to a small one): the reference silently chooses the
main component; the pipeline must report this case.

Hostel complexes dominate the far cases because the anchor is inside the hall site, away from roads. 75 m is therefore not a good validity test on its own.

---

## 8. Entrances and gates

Counts only (section 6). The reference never uses entrance points for routing; it snaps the label anchor, except for Girls Hall 6 which uses the two `GATES`.

---

## 9. Coordinate scale

**Status: `unverified_reference_formula_only`.** Evidence: `ui/my-location.js:4`:
`x = (lon - 80.2347) * cos(26.5134°) * 111320`, `z = -(lat - 26.5134) * 110540`. So x grows eastward, z grows **southward**, units are metres
under that formula, and `Math.abs(x)<1700 && Math.abs(z)<1700` is the on-campus box (`my-location.js:11`). This is the reference author's formula, not a
validation. Plausibility only: median segment 17.7 m, longest 540.3 m, network extent 3394 × 3386 m, runway polyline 882.3 m. These are sensible
for a campus under a metres reading but verify nothing. **No anchors were invented.** To verify the scale we need at least 3 real distances between
identifiable campus points with sources (`data/validation/scale_anchors.json`). Distances must use planar Euclidean geometry, not Haversine.

---

## 10. Discrepancies

**Versus the earlier informal replication (hypotheses in the task)**

| Hypothesis | Measured | Verdict |
|---|---|---|
| ~5,047 nodes | 5047 | confirmed |
| ~5,570 segments | 5570 routable; 5605 consecutive pairs in total | confirmed, with definition made explicit |
| 54 components, main ~4,786 | 54 routable, main 4786 | confirmed (routable only) |
| 24 isolated nodes | 24 | confirmed; all are touched only by closed segments |
| 31 duplicate pairs | 31 | confirmed |
| 3 near-miss pairs | 3 (of 77 pairs under 1.5 m overall) | confirmed |
| 32 closed, 2 no-entry, 1 self-loop | 32, 2, 1 | confirmed |
| (not in hypotheses) structural components | **28**, main 4820 nodes | new; differs from routable |

**Versus the plan**

1. Plan section 5 step 2 says eligible types are "derived and asserted against the reference": `corridor` is eligible only through a special case (`directions.js:32`), not through `ROAD`.
2. Plan Step E item 9 lists "utilities" as location candidates. In the reference, `util` records are not destinations (`spots.js:12`: nearby-facility pins). Also, `info` records create destinations only in 4 narrow cases (33 labels).
3. Plan Step E item 14 and section 3.1 (`loc_<source>_<index>`): derived labels come from several source kinds, including `building_hall_block` (83), `building_service` (5) and `info_*` (33); a synthetic `Hall N` group label exists in code (`places.js:12`) but is not produced from this data because every hall already has a place record.
4. Plan Step E item 17 uses a 75 m threshold. The reference has **no threshold**; 20 of 367 derived destinations exceed 75 m, and 10 of 166 place anchors.
5. Plan section 3 assumes edge IDs count every pair including skipped ones; confirmed (`e_1110_2` is the same-node pair).
6. The reference ignores `lv` and `b`, a point the plan does not mention (section 5, level handling).
7. `closed_6` and `noentry_0/2/4` match no segment of the current graph; the plan's "rules that match nothing" report line is needed and non-empty.
8. The data has an `info.wc` field (14 records); the plan forbids accessibility claims, so it must not be exposed as a verified attribute.

---

## 11. Inputs for Step C

1. **Edge IDs** `e_<roadIndex>_<segIndex>` must count every consecutive pair (5605), including the 1 same-node pair, 32 closed and 2 no-entry; only 5570 are routable. Edges are stable only for the recorded `campus.json` SHA-256.
2. **Node IDs** `n_<kx>_<kz>` use JS `Math.round` semantics (half toward +infinity). Negative keys are normal (`n_-244_2631`); a key of 0 must print `0`, never `-0`.
3. **Locations come from four kinds of source**, not the plan's three. Define `source` values for place (150), building (96), hall-block building (83), service building (5) and info-derived (33), or normalise the ID scheme. `util` and `lanes` are not destinations. Landmark labels (6) need a decision.
4. **Category** is reproducible from code: places use `c`; buildings use `bcat()` rules (8 categories: academic, hostel, food, shop, sports, worship, health, civic). Keep category source (`data` or `rule`) as a field.
5. **Aliases:** sources are `alt`, `fn`, `styles.json` alt, and the acronym rule. There are 4 key collisions and 23 acronym collisions, so aliases must be non-unique search keys, never identifiers.
6. **Duplicate names:** 12 place/building pairs share a name, 3 duplicate place names, 1 duplicate building name; the runtime keeps the first by tier then rank. The contract needs `flags` (`duplicate_name`) and `merged_from`.
7. **Entrances:** 143 entrance and 13 main-entrance points exist, none named; `GATES` has 2 entries for 1 hall. `entrances` must allow an empty array; entrance points need `source` (`dpts`, `reference_gate`).
8. **Snap object:** the reference has no distance limit and silently picks the main component. Add `distance_m`, `closer_edge_in_isolated_component` (7 cases) and status values already in the plan; also note that a snap within 75 m does not validate an entrance.
9. **Blocked rules:** carry `closed_0..6` / `noentry_0..4` verbatim with comments; the ones matching nothing (`closed_6`, `noentry_0/2/4`) stay in the file with `matched_edges: 0`. 32 of the 34 blocked segments join distinct routable components, so `joins_routable_components` will be `true` for almost all blocked edges.
10. **Level fields:** consider recording `lv`/`b` on edges (source object) even though routing ignores them; 130 routable segments come from such roads.
11. **Scale:** `scale_status` is `unverified_reference_formula_only`; walking speeds are reference constants, not measurements.

---

## 12. Open limits of this analysis

* Graph figures are from a Python re-implementation; they are confirmed only against internal cross-checks until the JS oracle exists.
* Destination counts are static emulation; landmark-pushed labels and rendering-dependent behaviour are not evaluated.
* Meanings of `s`, `src`, `x4`, `rs`, `ml` and road `b` without `lv` are unknown.

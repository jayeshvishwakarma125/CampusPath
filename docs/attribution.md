# Attribution

## Dataset and original project

CampusPath is built on the dataset of the **IIT Kanpur 3D Map** project by **Nisarg Parashar**:
<https://nisarg3176.github.io/iitk-3d-map/>.

The creator has given permission to use the dataset for **educational, non-commercial** purposes. The original
project (`iitk-3d-map-main.zip`, its extracted folder and the `reference/` copy) is kept unmodified and is not
redistributed by this repository beyond the original ZIP.

## OpenStreetMap

The dataset contains OpenStreetMap identifiers (`osm` fields such as `way/376451986`), so parts of it probably
derive from OpenStreetMap: **© OpenStreetMap contributors** (data available under the Open Database License).
The exact provenance is **still to be confirmed with the dataset creator**.

## Our own work

* Routing, snapping, search and every graph algorithm (Dijkstra, A*, BFS, DFS, connected components) run in our
  independent C++17 implementation in `engine/`.
* The original project's JavaScript router is used **only as a test oracle** (`tests/oracle/`), never at runtime.
* The frontend (`frontend/`) draws the map with hand-written Canvas 2D code; it does not compute routes.

## Caveats shown to users

* Walking times are **estimates** from the reference walking speeds (1.3 m/s, steps 0.55 m/s, corridor 1.15 m/s),
  not measurements. The coordinate scale is unverified.
* Closed and no-entry roads come from the original project's author and are not independently verified.
* A route starts and ends at the nearest walkable path; a snap point is **not** a verified entrance.
* This is **not accessibility information**; `steps` is only a road type.

Third-party code: `nlohmann/json` v3.11.3 (MIT, vendored in `engine/third_party/`); frontend runtime
dependencies React 18.3.1, React DOM 18.3.1 and framer-motion 11.11.17 (MIT).

The same credits are shown in the app under **About & credits**.

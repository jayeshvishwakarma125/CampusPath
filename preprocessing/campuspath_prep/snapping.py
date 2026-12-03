"""Snapping onto the network.

Candidates: snappable (non-corridor), not default-blocked edges in ALL routable components.
Nearest point on the segment (t clamped to [0, 1], measured from edge.from); a candidate is
rejected when the connector strictly crosses a reference no-entry line. Ties: (distance, edge id).
The snap's routable component is the chosen edge's actual component; components are never joined.
"""
import math
from collections import defaultdict

from _common import crosses_no_entry, point_segment  # noqa: E402
from .io_utils import r3


class SnapIndex:
    def __init__(self, nodes, edges, noentry, cell=50.0):
        pos = {n["id"]: (n["x"], n["z"]) for n in nodes}
        self.noentry = noentry
        self.cell = cell
        self.cands = []
        for e in edges:
            if e["snappable"] and not e["default_blocked"]:
                (ax, az), (bx, bz) = pos[e["from"]], pos[e["to"]]
                self.cands.append((e["id"], ax, az, bx, bz, e["from_routable_component_id"]))
        self.grid = defaultdict(list)
        for i, (_, ax, az, bx, bz, _) in enumerate(self.cands):
            for gx in range(math.floor(min(ax, bx) / cell), math.floor(max(ax, bx) / cell) + 1):
                for gz in range(math.floor(min(az, bz) / cell), math.floor(max(az, bz) / cell) + 1):
                    self.grid[(gx, gz)].append(i)
        gx = [k[0] for k in self.grid]
        gz = [k[1] for k in self.grid]
        self.span = max(max(gx) - min(gx), max(gz) - min(gz)) + 2

    def _measure(self, i, x, z):
        eid, ax, az, bx, bz, rc = self.cands[i]
        t, px, pz, d = point_segment(x, z, ax, az, bx, bz)
        return (d, eid, i, t, px, pz, rc)

    def _result(self, best, x, z, crossed_any):
        if best is None:
            return {"status": "blocked_by_no_entry" if crossed_any else "no_eligible_edge"}
        d, eid, _, t, px, pz, rc = best
        return {"edge_id": eid, "t": round(t, 6) + 0.0, "point": [r3(px), r3(pz)], "distance_m": r3(d),
                "routable_component_id": rc,
                "status": "snapped" if rc == "rc0" else "non_main_routable_component"}

    def snap(self, x, z):
        cx, cz = math.floor(x / self.cell), math.floor(z / self.cell)
        seen, best, crossed = set(), None, False
        for ring in range(0, self.span + abs(cx) + abs(cz) + 2):
            found = []
            for gx in range(cx - ring, cx + ring + 1):
                for gz in range(cz - ring, cz + ring + 1):
                    if max(abs(gx - cx), abs(gz - cz)) != ring:
                        continue
                    for i in self.grid.get((gx, gz), ()):
                        if i not in seen:
                            seen.add(i)
                            found.append(self._measure(i, x, z))
            for m in sorted(found):
                if best is not None and m[:2] >= best[:2]:
                    continue
                if crosses_no_entry(x, z, m[4], m[5], self.noentry):
                    crossed = True
                    continue
                best = m
            # every unseen candidate lies at least `ring * cell` away
            if best is not None and best[0] <= ring * self.cell:
                break
            if len(seen) == len(self.cands):
                break
        return self._result(best, x, z, crossed)

    def snap_brute_force(self, x, z):
        best, crossed = None, False
        for m in sorted(self._measure(i, x, z) for i in range(len(self.cands))):
            if crosses_no_entry(x, z, m[4], m[5], self.noentry):
                crossed = True
                continue
            best = m
            break
        return self._result(best, x, z, crossed)

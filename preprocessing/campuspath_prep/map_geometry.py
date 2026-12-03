"""data/processed/map_geometry.json for the frontend (derived; shape documented in README).

{ contract_version, bounds: [min_x, min_z, max_x, max_z],
  buildings: [{index, origin, name, location_id|null, rings: [[x,z,...], ...]}],
  areas:     [{type, rings: [[x,z,...], ...]}],
  edges:     [[edge_id, x1, z1, x2, z2, road_type, road_name|null, default_blocked]],
  pathways:  [{id, name|null, length_m, edge_ids: [...], default_blocked}] }

A pathway is a maximal chain of edges between nodes whose structural degree is not 2; chains are
also split where default_blocked changes so every pathway is uniformly blocked or open.
"""
from collections import defaultdict

import runtime_model as rm  # noqa: E402
from .io_utils import r3


def pathways(nodes, edges):
    deg = {n["id"]: n["degree_structural"] for n in nodes}
    inc = defaultdict(list)
    for e in edges:
        inc[e["from"]].append(e)
        inc[e["to"]].append(e)
    used, out = set(), []

    def extend(e, node):
        chain = []
        while deg[node] == 2:
            nxt = [x for x in inc[node] if x["id"] not in used and x["default_blocked"] == e["default_blocked"]]
            if not nxt:
                break
            e = nxt[0]
            used.add(e["id"])
            chain.append(e)
            node = e["to"] if e["from"] == node else e["from"]
        return chain

    for e in edges:   # edges are sorted by id: deterministic
        if e["id"] in used:
            continue
        used.add(e["id"])
        back = extend(e, e["from"])
        fwd = extend(e, e["to"])
        chain = list(reversed(back)) + [e] + fwd
        names = [c["road_name"] for c in chain if c["road_name"]]
        top = sorted(set(names), key=lambda n: (-names.count(n), n))   # most common, ties by name
        out.append({"edge_ids": [c["id"] for c in chain], "name": top[0] if top else None,
                    "length_m": r3(sum(c["length_m"] for c in chain)), "default_blocked": e["default_blocked"]})
    out.sort(key=lambda p: min(p["edge_ids"]))
    for i, p in enumerate(out):
        p["id"] = "pw_%d" % i
    return [{"id": p["id"], "name": p["name"], "length_m": p["length_m"], "edge_ids": p["edge_ids"],
             "default_blocked": p["default_blocked"]} for p in out]


def build(data, nodes, edges, buildings, locations):
    pos = {n["id"]: (n["x"], n["z"]) for n in nodes}
    by_bld = {}
    for l in locations:
        if l["footprint_ref"]:
            by_bld[l["footprint_ref"]["record_index"]] = l["id"]
    blds = []
    for b in buildings:
        origin, idx = b["_ref"]
        blds.append({"index": idx, "origin": origin, "name": rm.clean_name(b["n"]) if b.get("n") else None,
                     "location_id": by_bld.get(idx), "rings": [[r3(v) for v in ring] for ring in b["r"]]})
    blds.sort(key=lambda b: b["index"])
    areas = [{"type": a["t"], "rings": [[r3(v) for v in ring] for ring in a["r"]]} for a in data["areas"]]
    es = [[e["id"], *pos[e["from"]], *pos[e["to"]], e["road_type"], e["road_name"], e["default_blocked"]] for e in edges]
    xs, zs = [], []
    for b in blds:
        for ring in b["rings"]:
            xs += ring[0::2]
            zs += ring[1::2]
    for x, z in pos.values():
        xs.append(x)
        zs.append(z)
    return {"contract_version": "1.0.0", "bounds": [min(xs), min(zs), max(xs), max(zs)], "buildings": blds,
            "areas": areas, "edges": es, "pathways": pathways(nodes, edges)}

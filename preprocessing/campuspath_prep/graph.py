"""Graph construction: exact reference node keys, every eligible segment, blocked flags, components."""
import math
from collections import defaultdict

from _common import (RefRules, build_reference_graph, components_bfs, near_poly, seg_cross)  # noqa: E402
from .io_utils import r3


def node_id(key):
    return "n_%d_%d" % key


def check_reference_agreement(cfg, rules):
    """Abort when the config disagrees with the constants parsed from the reference source."""
    eligible = {t for t in rules.road_table if t not in rules.excluded} | {"corridor"}
    if set(cfg["eligible_road_types"]) != eligible:
        raise SystemExit("config eligible_road_types differs from reference: %s" % sorted(eligible ^ set(cfg["eligible_road_types"])))
    if set(cfg["excluded_road_types"]) != rules.excluded:
        raise SystemExit("config excluded_road_types differs from reference")
    if cfg["walk_speed_mps"] != rules.speed or cfg["access_walk_speed_mps"] != rules.access_speed:
        raise SystemExit("config speeds differ from reference SPD / access speed")
    if cfg["closed_match_tolerance_m"] != 2.5:
        raise SystemExit("config closed tolerance differs from reference (2.5 m)")


def speed(cfg, road_type):
    s = cfg["walk_speed_mps"]
    return s.get(road_type, s["default"]) if road_type in ("steps", "corridor") else s["default"]


def _component_ids(n, pairs, prefix, ids):
    comp = components_bfs(n, pairs)
    members = defaultdict(list)
    for i, c in enumerate(comp):
        members[c].append(i)
    order = sorted(members, key=lambda c: (-len(members[c]), min(ids[i] for i in members[c])))
    name = {c: "%s%d" % (prefix, k) for k, c in enumerate(order)}
    return [name[c] for c in comp]


def build(data, cfg):
    rules = RefRules()
    check_reference_agreement(cfg, rules)
    g = build_reference_graph(data, rules)
    keys = [None] * len(g["nodes"])
    for k, i in g["key_to_id"].items():
        keys[i] = k
    ids = [node_id(k) for k in keys]
    pos = g["nodes"]
    skipped, segs = [], []
    for s in g["segs"]:
        eid = "e_%d_%d" % (s["road"], s["seg"])
        if s["status"] == "same_node":
            skipped.append({"edge_id": eid, "reason": "same_node"})
            continue
        rule = None
        a, b = pos[s["a"]], pos[s["b"]]
        if s["status"] == "closed":
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            k = next(i for i, p in enumerate(rules.closed)
                     if near_poly(a[0], a[1], p) and near_poly(b[0], b[1], p) and near_poly(mid[0], mid[1], p))
            rule = "closed_%d" % k
        elif s["status"] == "no_entry":
            k = next(i for i, c in enumerate(rules.noentry) if seg_cross(a[0], a[1], b[0], b[1], *c))
            rule = "noentry_%d" % k
        segs.append((eid, s, rule))
    n = len(pos)
    sc = _component_ids(n, [(s["a"], s["b"]) for _, s, _ in segs], "sc", ids)
    rc = _component_ids(n, [(s["a"], s["b"]) for _, s, r in segs if r is None], "rc", ids)
    deg_s, deg_r = [0] * n, [0] * n
    for _, s, r in segs:
        for v in (s["a"], s["b"]):
            deg_s[v] += 1
            if r is None:
                deg_r[v] += 1
    nodes = [{"id": ids[i], "x": r3(pos[i][0]), "z": r3(pos[i][1]), "structural_component_id": sc[i],
              "routable_component_id": rc[i], "degree_structural": deg_s[i], "degree_routable": deg_r[i]}
             for i in range(n)]
    roads = data["roads"]
    edges = []
    for eid, s, rule in segs:
        road = roads[s["road"]]
        lv, br = road.get("lv"), road.get("b")
        length = r3(math.hypot(pos[s["b"]][0] - pos[s["a"]][0], pos[s["b"]][1] - pos[s["a"]][1]))
        edges.append({
            "id": eid, "from": ids[s["a"]], "to": ids[s["b"]], "length_m": length,
            "walk_time_s": r3(length / speed(cfg, s["type"])),
            "road_type": s["type"], "road_name": road.get("n"),
            "is_steps": s["type"] == "steps", "is_corridor": s["type"] == "corridor",
            "snappable": s["type"] != "corridor", "default_blocked": rule is not None,
            "blocked_reason": {"rule": rule, "basis": "reference_hardcoded"} if rule else None,
            "structural_component_id": sc[s["a"]],
            "from_routable_component_id": rc[s["a"]], "to_routable_component_id": rc[s["b"]],
            "joins_routable_components": rc[s["a"]] != rc[s["b"]],
            "source": {"road_index": s["road"], "seg_index": s["seg"],
                       "level": float(lv) if lv is not None else None,
                       "bridge_flag": int(br) if br is not None else None}})
    nodes.sort(key=lambda x: x["id"])
    edges.sort(key=lambda x: x["id"])
    return {"nodes": nodes, "edges": edges, "skipped": sorted(skipped, key=lambda x: x["edge_id"]), "rules": rules,
            "near_miss": near_misses(nodes, cfg["near_miss_threshold_m"])}


def near_misses(nodes, th):
    grid = defaultdict(list)
    for i, nd in enumerate(nodes):
        grid[(math.floor(nd["x"] / th), math.floor(nd["z"] / th))].append(i)
    out = []
    for i, a in enumerate(nodes):
        cx, cz = math.floor(a["x"] / th), math.floor(a["z"] / th)
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for j in grid.get((cx + dx, cz + dz), ()):
                    b = nodes[j]
                    if j > i and a["routable_component_id"] != b["routable_component_id"]:
                        d = math.hypot(a["x"] - b["x"], a["z"] - b["z"])
                        if d < th:
                            out.append({"node_a": a["id"], "node_b": b["id"], "distance_m": r3(d),
                                        "routable_component_a": a["routable_component_id"],
                                        "routable_component_b": b["routable_component_id"]})
    return sorted(out, key=lambda p: (p["node_a"], p["node_b"]))

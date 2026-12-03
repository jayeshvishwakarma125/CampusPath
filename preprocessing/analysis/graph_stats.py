"""Step B / task 5: reference-graph statistics -> results/graph_stats.json.

Independent Python re-implementation of the reference NAV graph rules
(directions.js:28-43). NOT the JavaScript itself: figures must be confirmed
against the real JS when the oracle exists (a later step).

Definitions (plan section 3):
  structural components: all eligible, non-same-node segments, INCLUDING closed
                         and no-entry segments
  routable components:   the same graph with closed and no-entry segments removed
                         (this is what the reference computes)
Both use the same node set.
"""
import math
import statistics
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_FLOOR

from _common import (RefRules, build_reference_graph, components_bfs, components_union_find,
                     crosses_no_entry, js_round, load_campus, near_poly,
                     same_partition, seg_cross, write_result)

R3 = 3


def r3(v):
    return round(v, R3)


def nid(key):
    return "n_%d_%d" % key


def component_table(prefix, comp, nodes, keys, segs_in):
    """Rows for one component set, ordered by node count desc, ties by smallest node id string."""
    members = defaultdict(list)
    for i, c in enumerate(comp):
        members[c].append(i)
    edge_stats = defaultdict(lambda: [0, 0.0])
    for s in segs_in:
        e = edge_stats[comp[s["a"]]]
        e[0] += 1
        e[1] += s["len"]
    order = sorted(members, key=lambda c: (-len(members[c]), min(nid(keys[i]) for i in members[c])))
    rows, ids = [], {}
    for rank, c in enumerate(order):
        ids[c] = "%s%d" % (prefix, rank)
    for c in order:
        ms = members[c]
        xs = [nodes[i][0] for i in ms]
        zs = [nodes[i][1] for i in ms]
        rows.append({"id": ids[c], "node_count": len(ms), "edge_count": edge_stats[c][0],
                     "total_length_m": r3(edge_stats[c][1]),
                     "bbox": [r3(min(xs)), r3(min(zs)), r3(max(xs)), r3(max(zs))],
                     "is_main": ids[c] == prefix + "0"})
    return rows, ids


def key_rounding_crosscheck(data):
    """Compare three roundings of every coordinate that becomes a node key."""
    total = d_floor = d_exact = 0
    examples = []
    for r in data["roads"]:
        for v in r["p"]:
            total += 1
            t = v * 10
            a = js_round(t)                                  # JS Math.round on the double product
            b = math.floor(t + 0.5)                          # plan formula floor(v*10 + 0.5)
            # exact decimal text arithmetic, half toward +infinity (JS semantics): floor(10v + 0.5)
            c = int((Decimal(repr(v)) * 10 + Decimal("0.5")).to_integral_value(rounding=ROUND_FLOOR))
            if a != b:
                d_floor += 1
            if a != c:
                d_exact += 1
                if len(examples) < 10:
                    examples.append({"value": v, "js_round": a, "floor_plus_half": b, "exact_decimal": c})
    return {"coordinates_checked": total, "js_round_vs_floor_plus_half_disagreements": d_floor,
            "js_round_vs_exact_decimal_disagreements": d_exact, "examples": examples}


def main():
    data = load_campus()
    rules = RefRules()
    g = build_reference_graph(data, rules)
    nodes, segs = g["nodes"], g["segs"]
    keys = [None] * len(nodes)
    for k, i in g["key_to_id"].items():
        keys[i] = k
    n = len(nodes)

    ok = [s for s in segs if s["status"] == "ok"]
    blocked = [s for s in segs if s["status"] in ("closed", "no_entry")]
    structural_segs = [s for s in segs if s["status"] != "same_node"]
    by_status = Counter(s["status"] for s in segs)

    # ---- components, two algorithms each
    sc_bfs = components_bfs(n, [(s["a"], s["b"]) for s in structural_segs])
    sc_uf = components_union_find(n, [(s["a"], s["b"]) for s in structural_segs])
    rc_bfs = components_bfs(n, [(s["a"], s["b"]) for s in ok])
    rc_uf = components_union_find(n, [(s["a"], s["b"]) for s in ok])
    agree_s, agree_r = same_partition(sc_bfs, sc_uf), same_partition(rc_bfs, rc_uf)
    assert agree_s and agree_r, "BFS and union-find disagree"
    sc_rows, sc_ids = component_table("sc", sc_bfs, nodes, keys, structural_segs)
    rc_rows, rc_ids = component_table("rc", rc_bfs, nodes, keys, ok)

    # ---- degrees (parallel edges counted separately)
    deg_r, deg_s = [0] * n, [0] * n
    for s in ok:
        deg_r[s["a"]] += 1
        deg_r[s["b"]] += 1
    for s in structural_segs:
        deg_s[s["a"]] += 1
        deg_s[s["b"]] += 1

    # ---- nodes created only by skipped segments
    iso_routable = [i for i in range(n) if deg_r[i] == 0]
    iso_struct = [i for i in range(n) if deg_s[i] == 0]
    only_blocked = [i for i in iso_routable if deg_s[i] > 0]
    inc_status = defaultdict(set)
    for s in segs:
        inc_status[s["a"]].add(s["status"])
        inc_status[s["b"]].add(s["status"])

    # ---- parallel/duplicate pairs
    def parallel(seg_list):
        c = Counter(tuple(sorted((s["a"], s["b"]))) for s in seg_list)
        multi = {p: k for p, k in c.items() if k > 1}
        return {"node_pairs_with_multiple_segments": len(multi),
                "extra_segments": sum(k - 1 for k in multi.values()),
                "max_multiplicity": max(multi.values()) if multi else 1}, multi

    par_r, multi_r = parallel(ok)
    par_s, _ = parallel(structural_segs)

    # ---- blocked-rule attribution (first matching rule, as in JS `some`)
    closed_rows = defaultdict(lambda: {"segments": 0, "length_m": 0.0, "types": Counter(), "names": Counter()})
    noentry_rows = defaultdict(lambda: {"segments": 0, "length_m": 0.0, "types": Counter(), "names": Counter()})
    closed_and_cross = 0
    for s in blocked:
        a, b = nodes[s["a"]], nodes[s["b"]]
        if s["status"] == "closed":
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            k = next(i for i, p in enumerate(rules.closed)
                     if near_poly(a[0], a[1], p) and near_poly(b[0], b[1], p) and near_poly(mid[0], mid[1], p))
            row = closed_rows[k]
            if crosses_no_entry(a[0], a[1], b[0], b[1], rules.noentry):
                closed_and_cross += 1
        else:
            k = next(i for i, c in enumerate(rules.noentry)
                     if seg_cross(a[0], a[1], b[0], b[1], c[0], c[1], c[2], c[3]))
            row = noentry_rows[k]
        row["segments"] += 1
        row["length_m"] += s["len"]
        row["types"][s["type"]] += 1
        row["names"][s["road_name"] or "<unnamed>"] += 1

    def fmt(rows, prefix, n_rules):
        out = []
        for k in range(n_rules):
            r = rows.get(k)
            out.append({"rule": "%s_%d" % (prefix, k), "segments": r["segments"] if r else 0,
                        "length_m": r3(r["length_m"]) if r else 0.0,
                        "road_types": dict(sorted(r["types"].items())) if r else {},
                        "road_names": dict(sorted(r["names"].items())) if r else {}})
        return out

    closed_out = fmt(closed_rows, "closed", len(rules.closed))
    noentry_out = fmt(noentry_rows, "noentry", len(rules.noentry))

    # ---- default-block effect
    rc_main_id = "rc0"
    joins = [s for s in blocked if rc_bfs[s["a"]] != rc_bfs[s["b"]]]
    sc_main_members = {i for i in range(n) if sc_ids[sc_bfs[i]] == "sc0"}
    rc_main_members = {i for i in range(n) if rc_ids[rc_bfs[i]] == rc_main_id}
    sc_main_len = sum(s["len"] for s in structural_segs if sc_ids[sc_bfs[s["a"]]] == "sc0")
    rc_main_len = sum(s["len"] for s in ok if rc_ids[rc_bfs[s["a"]]] == rc_main_id)
    blocked_in_sc0_len = sum(s["len"] for s in blocked if sc_ids[sc_bfs[s["a"]]] == "sc0")
    effect = {
        "structural_component_count": len(sc_rows), "routable_component_count": len(rc_rows),
        "blocked_segments_total": len(blocked),
        "blocked_segments_joining_distinct_routable_components": len(joins),
        "blocked_segments_not_joining": len(blocked) - len(joins),
        "main_structural_nodes": len(sc_main_members), "main_routable_nodes": len(rc_main_members),
        "main_routable_subset_of_main_structural": rc_main_members <= sc_main_members,
        "main_structural_total_length_m": r3(sc_main_len), "main_routable_total_length_m": r3(rc_main_len),
        "length_removed_from_main_by_blocked_segments_m": r3(blocked_in_sc0_len),
        "structural_main_minus_routable_main_total_length_m": r3(sc_main_len - rc_main_len),
        "ok_length_stranded_in_sc0_but_outside_rc0_m": r3(sc_main_len - rc_main_len - blocked_in_sc0_len),
        "joining_segment_detail": [
            {"edge_id": "e_%d_%d" % (s["road"], s["seg"]), "status": s["status"],
             "length_m": r3(s["len"]), "from_rc": rc_ids[rc_bfs[s["a"]]], "to_rc": rc_ids[rc_bfs[s["b"]]],
             "road_type": s["type"], "road_name": s["road_name"]} for s in joins],
    }

    # ---- near-miss node pairs (< 1.5 m, different routable components); report only
    TH = 1.5
    grid = defaultdict(list)
    for i, (x, z) in enumerate(nodes):
        grid[(math.floor(x / TH), math.floor(z / TH))].append(i)
    near = []
    for i, (x, z) in enumerate(nodes):
        cx, cz = math.floor(x / TH), math.floor(z / TH)
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for j in grid.get((cx + dx, cz + dz), ()):
                    if j > i:
                        d = math.hypot(nodes[j][0] - x, nodes[j][1] - z)
                        if d < TH:
                            near.append((i, j, d))
    near_diff_r = [t for t in near if rc_bfs[t[0]] != rc_bfs[t[1]]]
    near_diff_s = [t for t in near if sc_bfs[t[0]] != sc_bfs[t[1]]]

    def near_row(t):
        i, j, d = t
        return {"node_a": nid(keys[i]), "node_b": nid(keys[j]), "distance_m": r3(d),
                "rc_a": rc_ids[rc_bfs[i]], "rc_b": rc_ids[rc_bfs[j]],
                "sc_a": sc_ids[sc_bfs[i]], "sc_b": sc_ids[sc_bfs[j]]}

    near_diff_r.sort(key=lambda t: (t[2], nid(keys[t[0]])))
    # ---- segment lengths and by type
    lens = sorted(s["len"] for s in ok)
    by_type = defaultdict(lambda: Counter())
    for s in segs:
        by_type[s["type"]][s["status"]] += 1
    raw_zero = 0
    for r in data["roads"]:
        if not rules.eligible(r["t"]):
            continue
        p = r["p"]
        for i in range(0, len(p) - 2, 2):
            if p[i] == p[i + 2] and p[i + 1] == p[i + 3]:
                raw_zero += 1
    same_node_rows = [{"edge_id": "e_%d_%d" % (s["road"], s["seg"]), "road_type": s["type"],
                       "road_name": s["road_name"], "node": nid(keys[s["a"]])}
                      for s in segs if s["status"] == "same_node"]

    def hist(vals):
        return dict(sorted(Counter(vals).items()))

    # roads flagged lv / b (raised walkways in the renderer, details.js:65) are routed as ground-level
    roads = data["roads"]
    flagged = lambda s: bool(roads[s["road"]].get("lv") or roads[s["road"]].get("b"))
    f_segs = [s for s in ok if flagged(s)]
    f_nodes = {x for s in f_segs for x in (s["a"], s["b"])}
    g_nodes = {x for s in ok if not flagged(s) for x in (s["a"], s["b"])}
    levels = {"routable_segments_from_roads_with_lv_or_b": len(f_segs),
              "length_m": r3(sum(s["len"] for s in f_segs)),
              "road_types": dict(sorted(Counter(s["type"] for s in f_segs).items())),
              "nodes_on_such_roads": len(f_nodes),
              "nodes_shared_with_unflagged_roads": len(f_nodes & g_nodes),
              "note": "the reference routing ignores lv and b; node keys use x,z only"}

    out = {
        "note": "Python re-implementation of reference NAV rules; confirm against JS oracle later.",
        "roads": {"total": len(data["roads"]), "eligible": g["eligible_roads"],
                  "ineligible_skipped": g["road_skips"]["ineligible_type"],
                  "eligible_with_fewer_than_2_points": g["road_skips"]["fewer_than_2_points"]},
        "nodes": {"count": n, "isolated_routable_deg0": len(iso_routable),
                  "isolated_structural_deg0": len(iso_struct),
                  "deg0_routable_only_incident_to_blocked_segments": len(only_blocked),
                  "deg0_routable_incident_statuses": dict(sorted(Counter(
                      "+".join(sorted(inc_status[i])) for i in iso_routable).items()))},
        "segments": {"total_consecutive_pairs": len(segs), "by_status": dict(sorted(by_status.items())),
                     "ok_count": len(ok), "blocked_count": len(blocked),
                     "structural_count": len(structural_segs),
                     "raw_zero_length_point_pairs": raw_zero,
                     "same_node_detail": same_node_rows,
                     "by_road_type_and_status": {t: dict(sorted(c.items())) for t, c in sorted(by_type.items())}},
        "length_m": {"ok_total": r3(sum(lens)), "structural_total": r3(sum(s["len"] for s in structural_segs)),
                     "ok_longest": r3(lens[-1]), "ok_median": r3(statistics.median(lens)),
                     "ok_mean": r3(statistics.fmean(lens)), "ok_shortest_nonzero": r3(lens[0])},
        "parallel_pairs": {"routable": par_r, "structural": par_s,
                           "routable_detail": [{"nodes": [nid(keys[a]), nid(keys[b])], "multiplicity": k}
                                               for (a, b), k in sorted(multi_r.items(),
                                                                        key=lambda kv: (nid(keys[kv[0][0]]), nid(keys[kv[0][1]])))]},
        "degree_distribution": {"routable": hist(deg_r), "structural": hist(deg_s)},
        "structural_components": {"count": len(sc_rows), "rows": sc_rows},
        "routable_components": {"count": len(rc_rows), "rows": rc_rows},
        "component_crosscheck": {"structural_bfs_equals_union_find": agree_s,
                                 "routable_bfs_equals_union_find": agree_r},
        "blocked_rules": {"closed": closed_out, "no_entry": noentry_out,
                          "closed_segments_that_also_cross_a_no_entry_line": closed_and_cross,
                          "closed_rules_matching_nothing": [r["rule"] for r in closed_out if r["segments"] == 0],
                          "noentry_rules_matching_nothing": [r["rule"] for r in noentry_out if r["segments"] == 0]},
        "default_block_effect": effect,
        "levels_lv_b": levels,
        "near_miss_pairs_under_1_5m": {
            "all_pairs": len(near), "different_routable_components": len(near_diff_r),
            "different_structural_components": len(near_diff_s),
            "pairs_different_routable": [near_row(t) for t in near_diff_r]},
        "key_rounding_crosscheck": key_rounding_crosscheck(data),
        "bounding_box_m": [r3(min(x for x, _ in nodes)), r3(min(z for _, z in nodes)),
                           r3(max(x for x, _ in nodes)), r3(max(z for _, z in nodes))],
    }
    # structural hard asserts
    assert sum(r["node_count"] for r in sc_rows) == n and sum(r["node_count"] for r in rc_rows) == n
    assert rc_rows[0]["node_count"] >= rc_rows[1]["node_count"]
    write_result("graph_stats.json", out)
    print("graph_stats.json: nodes=%d pairs=%d ok=%d blocked=%d sc=%d rc=%d main_rc=%d" % (
        n, len(segs), len(ok), len(blocked), len(sc_rows), len(rc_rows), rc_rows[0]["node_count"]))


if __name__ == "__main__":
    main()

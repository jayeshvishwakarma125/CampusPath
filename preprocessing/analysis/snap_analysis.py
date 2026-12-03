"""Step B / task 6 (snap part): snap distances using the reference navSnap rules.

Reference rules (directions.js:47-51): candidate edges are the main-routable-component
edges, excluding corridors; the connector from the query point to its closest point must
not strictly cross a no-entry line; ties keep the first edge. Distances only; this does
NOT implement entrance matching or any pipeline snapping.
"""
import math
from statistics import median

from _common import (RefRules, build_reference_graph, components_bfs, crosses_no_entry,
                     load_campus, point_segment, write_result)
from runtime_model import clean_name, derive_labels, effective_data, search_items, to_pts, centroid


def nearest_rank(sorted_vals, p):
    return sorted_vals[max(0, math.ceil(p / 100 * len(sorted_vals)) - 1)]


def main():
    data = load_campus()
    rules = RefRules()
    g = build_reference_graph(data, rules)
    nodes, segs = g["nodes"], g["segs"]
    ok = [s for s in segs if s["status"] == "ok"]
    comp = components_bfs(len(nodes), [(s["a"], s["b"]) for s in ok])
    sizes = {}
    for c in comp:
        sizes[c] = sizes.get(c, 0) + 1
    main_c = min(sizes, key=lambda c: (-sizes[c], c))  # reference: first component reaching the max size

    # reference NAV.edges ordering (directions.js:41)
    adj = [[] for _ in nodes]
    for s in ok:
        adj[s["a"]].append((s["b"], s))
        adj[s["b"]].append((s["a"], s))
    main_edges = []
    for a in range(len(nodes)):
        if comp[a] != main_c:
            continue
        for to, s in adj[a]:
            if to > a and s["type"] != "corridor":
                A, B = nodes[a], nodes[to]
                main_edges.append((A[0], A[1], B[0], B[1]))
    other_edges = [(nodes[s["a"]][0], nodes[s["a"]][1], nodes[s["b"]][0], nodes[s["b"]][1])
                   for s in ok if comp[s["a"]] != main_c and s["type"] != "corridor"]
    noentry = rules.noentry

    def nearest(x, z, edges):
        best = None
        for (ax, az, bx, bz) in edges:
            _, px, pz, d = point_segment(x, z, ax, az, bx, bz)
            if (best is None or d < best) and not crosses_no_entry(x, z, px, pz, noentry):
                best = d
        return best

    eff = effective_data(data)
    labels, _ = derive_labels(data, eff)
    items, _ = search_items(labels)
    dests = [i["l"] for i in items if i["l"].get("kind") != "lane"]
    sets = {
        "places_anchor (runtime-filtered, %d)" % len(eff["places"]):
            [(clean_name(p["n"]), p["x"], p["z"]) for p in eff["places"]],
        "named_buildings_centroid (runtime-effective)":
            [(b["n"],) + centroid(to_pts(b["r"][0])) for b in eff["buildings"] if b.get("n")],
        "derived_direction_destinations (static emulation)":
            [(l["name"], l["x"], l["z"]) for l in dests],
    }
    results = {"candidate_edges_main_non_corridor": len(main_edges),
               "candidate_edges_other_components_non_corridor": len(other_edges),
               "main_routable_component_nodes": sizes[main_c],
               "percentile_method": "nearest-rank", "sets": {}}
    for label, pts in sets.items():
        rows = []
        for name, x, z in pts:
            d = nearest(x, z, main_edges)
            d_other = nearest(x, z, other_edges)
            rows.append((name, x, z, d, d_other))
        have = sorted(r[3] for r in rows if r[3] is not None)
        far = sorted([r for r in rows if r[3] is not None and r[3] > 75], key=lambda r: (-r[3], r[0]))
        closer_other = [r for r in rows if r[3] is not None and r[4] is not None and r[4] < r[3]]
        results["sets"][label] = {
            "count": len(rows), "no_snap_candidate": sum(1 for r in rows if r[3] is None),
            "median_m": round(median(have), 3), "p90_m": round(nearest_rank(have, 90), 3),
            "p99_m": round(nearest_rank(have, 99), 3), "max_m": round(have[-1], 3),
            "above_30m": sum(1 for v in have if v > 30), "above_60m": sum(1 for v in have if v > 60),
            "above_75m": sum(1 for v in have if v > 75),
            "names_above_75m": [{"name": r[0], "distance_m": round(r[3], 3)} for r in far],
            "closer_segment_in_non_main_routable_component": len(closer_other),
            "closer_other_examples": [{"name": r[0], "main_m": round(r[3], 3), "other_m": round(r[4], 3)}
                                      for r in sorted(closer_other, key=lambda r: r[0])[:25]],
        }
    write_result("snap_analysis.json", results)
    for k, v in results["sets"].items():
        print("%s: n=%d median=%.1f p90=%.1f p99=%.1f max=%.1f >75=%d" % (
            k[:40], v["count"], v["median_m"], v["p90_m"], v["p99_m"], v["max_m"], v["above_75m"]))


if __name__ == "__main__":
    main()

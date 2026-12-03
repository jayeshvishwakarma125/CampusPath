"""graph_statistics.json and preprocessing_report.json."""
from collections import Counter, defaultdict
from statistics import median

import runtime_model as rm  # noqa: E402
from .io_utils import r3


def _table(nodes, edges, field, prefix, edge_filter):
    groups = defaultdict(list)
    for n in nodes:
        groups[n[field]].append(n)
    estat = defaultdict(lambda: [0, 0.0])
    for e in edges:
        if edge_filter(e):
            key = e["structural_component_id"] if prefix == "sc" else e["from_routable_component_id"]
            estat[key][0] += 1
            estat[key][1] += e["length_m"]
    rows = []
    for cid in sorted(groups, key=lambda c: int(c[2:])):
        ms = groups[cid]
        rows.append({"id": cid, "node_count": len(ms), "edge_count": estat[cid][0],
                     "total_length_m": r3(estat[cid][1]),
                     "bbox": [min(m["x"] for m in ms), min(m["z"] for m in ms), max(m["x"] for m in ms), max(m["z"] for m in ms)],
                     "is_main": cid == prefix + "0"})
    return {"count": len(rows), "rows": rows}


def statistics(cfg, sha, nodes, edges, locations):
    unb = [e for e in edges if not e["default_blocked"]]
    blocked = [e for e in edges if e["default_blocked"]]
    sc = _table(nodes, edges, "structural_component_id", "sc", lambda e: True)
    rc = _table(nodes, edges, "routable_component_id", "rc", lambda e: not e["default_blocked"])
    lens = sorted(e["length_m"] for e in unb)
    speeds = cfg["walk_speed_mps"]
    return {
        "contract_version": "1.0.0", "dataset_sha256": sha,
        "counts": {"nodes": len(nodes), "edges": len(edges), "edges_routable": len(unb),
                   "edges_default_blocked": len(blocked), "locations": len(locations)},
        "lengths_m": {"total_structural": r3(sum(e["length_m"] for e in edges)), "total_routable": r3(sum(lens)),
                      "longest_routable_edge": lens[-1], "median_routable_edge": r3(median(lens))},
        "degree_distribution": {
            "structural": {str(k): v for k, v in sorted(Counter(n["degree_structural"] for n in nodes).items())},
            "routable": {str(k): v for k, v in sorted(Counter(n["degree_routable"] for n in nodes).items())}},
        "speeds_mps": dict(speeds), "access_walk_speed_mps": cfg["access_walk_speed_mps"],
        "max_walk_speed_mps": max(speeds.values()),
        "structural_components": sc, "routable_components": rc,
        "default_block_effect": {
            "structural_component_count": sc["count"], "routable_component_count": rc["count"],
            "blocked_edges_total": len(blocked),
            "blocked_edges_joining_routable_components": sum(e["joins_routable_components"] for e in blocked),
            "blocked_length_in_main_structural_m": r3(sum(e["length_m"] for e in blocked if e["structural_component_id"] == "sc0")),
            "main_structural_minus_routable_length_m": r3(sc["rows"][0]["total_length_m"] - rc["rows"][0]["total_length_m"])},
        "locations": {"by_kind": dict(sorted(Counter(l["kind"] for l in locations).items())),
                      "by_category": dict(sorted(Counter(l["category"] for l in locations).items())),
                      "by_snap_status": dict(sorted(Counter(l["snap"]["status"] for l in locations).items()))},
        "scale": {"status": "unverified_reference_formula_only"}}


def report(cfg, sha, checksums, graph, blocked, loc):
    locations = loc["locations"]
    groups = defaultdict(list)
    for l in locations:
        groups[l["name_normalized"]].append(l["id"])
    alias = defaultdict(set)
    for l in locations:
        for a in l["aliases"]:
            alias[rm.nrm(a["text"])].add(l["id"])
    return {
        "contract_version": "1.0.0", "dataset_sha256": sha, "config": cfg, "checksums": checksums,
        "skipped_segments": graph["skipped"], "near_miss_pairs": graph["near_miss"],
        "duplicate_names": [{"key": k, "location_ids": sorted(v)} for k, v in sorted(groups.items()) if len(v) > 1],
        "merge_decisions": sorted(loc["merges"], key=lambda m: m["primary_id"]),
        "unmatched_info": loc["unmatched_info"],
        "locations_far_from_network": [{"location_id": l["id"], "distance_m": l["snap"]["distance_m"]}
                                       for l in locations if "far_from_network" in l["snap"]["warnings"]],
        "locations_non_main_routable_component": [l["id"] for l in locations
                                                  if l["snap"]["status"] == "non_main_routable_component"],
        "locations_provisional_snap": [l["id"] for l in locations if l["snap"]["provisional"]],
        "blocked_rules_matching_nothing": [r["id"] for r in blocked["rules"] if r["edge_count"] == 0],
        "alias_collisions": [{"key": k, "location_ids": sorted(v)} for k, v in sorted(alias.items()) if len(v) > 1],
        "warnings": [],
        "known_limitations": [
            "Coordinate scale unverified (reference formula only).",
            "Walking times are estimates from reference speed constants, not measurements.",
            "Closed and no-entry rules come from the reference author and are not independently verified.",
            "The review threshold (far_from_network) does not validate an entrance connection.",
            "Snapping considers all routable components; the reference snaps to the main component only.",
            "lv and b fields are carried but have no routing semantics.",
            "No wheelchair-accessibility claim; is_steps is a road-type flag only."]}

"""Step B / task 6 (data quality) and 7 (scale plausibility) -> results/data_quality.json."""
import math
import re
from collections import Counter, defaultdict
from statistics import median

from _common import RefRules, build_reference_graph, load_campus, read_ref, write_result
from runtime_model import clean_name, derive_labels, effective_data, nrm, search_items

MOJIBAKE = re.compile("[ÃÂâ][\u0080-¿€™‚-›]|Ã|Â")


def dupes(names):
    c = Counter(n.lower() for n in names)
    return {k: v for k, v in sorted(c.items()) if v > 1}


def main():
    data = load_campus()
    rules = RefRules()
    eff = effective_data(data)

    # ---- missing names / coordinates
    def missing(records, need_name=True, coords=("x", "z")):
        no_name = sum(1 for r in records if need_name and not r.get("n"))
        no_xy = sum(1 for r in records if any(c not in r for c in coords))
        return {"count": len(records), "missing_name": no_name, "missing_xz": no_xy}

    missing_report = {
        "places": missing(data["places"]), "info": missing(data["info"]), "util": missing(data["util"]),
        "lanes": missing(data["lanes"]), "dpts": missing(data["dpts"], need_name=False),
        "buildings": {"count": len(data["buildings"]),
                      "missing_name": sum(1 for b in data["buildings"] if not b.get("n")),
                      "missing_or_degenerate_footprint": sum(1 for b in data["buildings"]
                                                              if not b.get("r") or len(b["r"][0]) < 6)},
    }

    # ---- duplicate names
    pl = [clean_name(p["n"]) for p in data["places"]]
    bn = [clean_name(b["n"]) for b in data["buildings"] if b.get("n")]
    inf = [r["n"] for r in data["info"] if r.get("n")]
    both = sorted(set(n.lower() for n in pl) & set(n.lower() for n in bn))
    dup = {"places": dupes(pl), "buildings": dupes(bn), "info": dupes(inf),
           "place_and_building_share_name": {"count": len(both), "names": both},
           "lanes": dupes([l["n"] for l in data["lanes"]])}

    # ---- mojibake in string fields
    moj = defaultdict(list)
    for key in ("places", "buildings", "info", "util", "lanes", "dpts"):
        for r in data[key]:
            for f in ("n", "fn", "sh", "op"):
                v = r.get(f)
                if isinstance(v, str) and MOJIBAKE.search(v):
                    moj[key].append(v)
            for a in r.get("alt", []) if isinstance(r.get("alt"), list) else []:
                if MOJIBAKE.search(a):
                    moj[key].append(a)
    mojibake = {k: sorted(set(v)) for k, v in moj.items()}

    # ---- entrance-type dpts and GATES
    dp = Counter(r["t"] for r in data["dpts"])
    entrance_types = {t: dp[t] for t in ("entrance", "entrance_main", "gate", "lift_gate") if t in dp}
    entrance_named = {t: sum(1 for r in data["dpts"] if r["t"] == t and r.get("n"))
                      for t in entrance_types}
    entrances = {"dpts_entrance_like_by_type": entrance_types, "named_by_type": entrance_named,
                 "reference_GATES_entries": 2, "reference_GATES_buildings": ["girls hall 6"],
                 "note": "counts only; entrance-to-building matching is a later step"}

    # ---- info records vs destination names (name equality only)
    labels, _ = derive_labels(data, eff)
    items, _ = search_items(labels)
    keys = set()
    for i in items:
        if i["l"].get("kind") != "lane":
            keys.update(i["keys"])
    matched = [r for r in data["info"] if r.get("n") and (nrm(clean_name(r["n"])) in keys or nrm(r.get("sh", "")) in keys)]
    attr = lambda r: any(r.get(f) for f in ("h", "web", "op"))
    info_vs_dest = {"info_total": len(data["info"]), "info_with_hours_website_or_operator": sum(1 for r in data["info"] if attr(r)),
                    "info_name_equals_a_destination_key": len(matched),
                    "of_those_with_hours_website_or_operator": sum(1 for r in matched if attr(r)),
                    "info_without_name": sum(1 for r in data["info"] if not r.get("n"))}

    # ---- scale plausibility (not verification)
    g = build_reference_graph(data, rules)
    lens = sorted(s["len"] for s in g["segs"] if s["status"] == "ok")
    runway = [r for r in data["roads"] if r["t"] == "runway"]
    rlen = 0.0
    for r in runway:
        p = r["p"]
        rlen += sum(math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) for i in range(0, len(p) - 2, 2))
    xs = [x for x, _ in g["nodes"]]
    zs = [z for _, z in g["nodes"]]
    scale = {
        "status": "unverified_reference_formula_only",
        "median_ok_segment_m": round(median(lens), 3), "longest_ok_segment_m": round(lens[-1], 3),
        "runway_polyline_length_m": round(rlen, 3), "runway_name": runway[0].get("n") if runway else None,
        "network_extent_x_m": round(max(xs) - min(xs), 3), "network_extent_z_m": round(max(zs) - min(zs), 3),
        "plausibility_statement": "segment lengths and extents are of walking-network magnitude under a metres "
                                  "interpretation; this does not verify the scale",
        "anchors_available": False, "needed": ">=3 real distances with sources (data/validation/scale_anchors.json)",
    }
    out = {"missing": missing_report, "duplicate_names": dup, "mojibake_strings": mojibake,
           "entrances": entrances, "info_vs_destinations": info_vs_dest, "scale_plausibility": scale}
    write_result("data_quality.json", out)
    print("data_quality.json: mojibake keys=%s dup_place_building=%d" % (sorted(mojibake), len(both)))


if __name__ == "__main__":
    main()

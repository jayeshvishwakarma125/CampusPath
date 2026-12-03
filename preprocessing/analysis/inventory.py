"""Step B / task 1-3: dataset inventory of campus.json -> results/inventory.json."""
import math
from collections import Counter

from _common import load_campus, write_result

MAX_DISTINCT = 30  # list value counts only for low-cardinality fields


def short(v, n=6):
    """Truncate long arrays in sample records so the result file stays small."""
    if isinstance(v, list):
        if len(v) > n:
            return [short(x, n) for x in v[:n]] + ["...(%d items)" % len(v)]
        return [short(x, n) for x in v]
    if isinstance(v, dict):
        return {k: short(x, n) for k, x in v.items()}
    return v


def coord_layout(records, key):
    """Describe a coordinate-bearing array field."""
    info = {"field": key, "records_with_field": 0, "odd_length": 0, "non_finite": 0,
            "ring_lists": 0, "flat_lists": 0}
    for r in records:
        if not isinstance(r, dict) or key not in r:
            continue
        info["records_with_field"] += 1
        v = r[key]
        if v and isinstance(v[0], list):
            info["ring_lists"] += 1
            flats = v
        else:
            info["flat_lists"] += 1
            flats = [v]
        for f in flats:
            if len(f) % 2:
                info["odd_length"] += 1
            if any(not math.isfinite(x) for x in f):
                info["non_finite"] += 1
    return info


def describe(key, records):
    out = {"json_type": "list", "count": len(records), "empty": len(records) == 0}
    if not records:
        return out
    first = records[0]
    if isinstance(first, dict):
        out["record_kind"] = "object"
        freq, types, values = Counter(), {}, {}
        for r in records:
            for f, v in r.items():
                freq[f] += 1
                types.setdefault(f, Counter())[type(v).__name__] += 1
                if isinstance(v, (str, bool, int, float)) or v is None:
                    values.setdefault(f, Counter())[v if not isinstance(v, float) else repr(v)] += 1
        out["fields"] = {}
        for f in sorted(freq):
            entry = {"count": freq[f], "types": dict(sorted(types[f].items()))}
            vc = values.get(f)
            if vc and len(vc) <= MAX_DISTINCT:
                entry["values"] = {str(k): c for k, c in sorted(vc.items(), key=lambda kv: (-kv[1], str(kv[0])))}
            elif vc:
                entry["distinct_values"] = len(vc)
            out["fields"][f] = entry
    else:
        out["record_kind"] = "array"
        lens = Counter(len(r) for r in records)
        out["array_lengths"] = {str(k): v for k, v in sorted(lens.items())}
    out["sample"] = short(first)
    return out


def main():
    data = load_campus()
    inv = {"top_level_keys": list(data.keys()), "keys": {}}
    for k in data:
        inv["keys"][k] = describe(k, data[k])

    # coordinate layouts
    inv["coordinate_layouts"] = {
        "roads.p": coord_layout(data["roads"], "p"),
        "buildings.r": coord_layout(data["buildings"], "r"),
        "areas.r": coord_layout(data["areas"], "r"),
        "dlines.p": coord_layout(data["dlines"], "p"),
        "links.q": coord_layout(data["links"], "q"),
        "rails (flat arrays)": {"count": len(data["rails"]),
                                "odd_length": sum(len(r) % 2 for r in data["rails"])},
        "lamps / trees (x,z pairs)": {"lamps": len(data["lamps"]), "trees": len(data["trees"]),
                                      "lamp_len": sorted({len(r) for r in data["lamps"]}),
                                      "tree_len": sorted({len(r) for r in data["trees"]})},
    }

    # roads facets
    roads = data["roads"]
    named = sum(1 for r in roads if r.get("n"))
    inv["roads_facets"] = {
        "by_type": dict(sorted(Counter(r["t"] for r in roads).items())),
        "named": named, "unnamed": len(roads) - named,
        "by_type_named": {t: sum(1 for r in roads if r["t"] == t and r.get("n"))
                          for t in sorted({r["t"] for r in roads})},
        "field_usage": {f: sum(1 for r in roads if f in r) for f in ("lv", "b", "w", "s", "n", "p", "t")},
        "lv_values": dict(sorted(Counter(str(r["lv"]) for r in roads if "lv" in r).items())),
        "b_values": dict(sorted(Counter(str(r["b"]) for r in roads if "b" in r).items())),
        "s_values": dict(sorted(Counter(str(r["s"]) for r in roads if "s" in r).items())),
        "w_distinct": len({r["w"] for r in roads if "w" in r}),
        "lv_and_b_both": sum(1 for r in roads if "lv" in r and "b" in r),
        "points_per_road_min": min(len(r["p"]) // 2 for r in roads),
        "points_per_road_max": max(len(r["p"]) // 2 for r in roads),
        "roads_with_fewer_than_2_points": sum(1 for r in roads if len(r["p"]) < 4),
    }

    b = data["buildings"]
    inv["buildings_facets"] = {
        "named": sum(1 for x in b if x.get("n")), "unnamed": sum(1 for x in b if not x.get("n")),
        "by_type": dict(sorted(Counter(x.get("t", "<none>") for x in b).items())),
        "with_alt": sum(1 for x in b if x.get("alt")), "with_fn": sum(1 for x in b if "fn" in x),
        "with_ab": sum(1 for x in b if "ab" in x), "with_multiple_rings": sum(1 for x in b if len(x["r"]) > 1),
    }

    p = data["places"]
    inv["places_facets"] = {
        "by_category_c": dict(sorted(Counter(x.get("c", "<none>") for x in p).items())),
        "named": sum(1 for x in p if x.get("n")),
        "with_area_a": sum(1 for x in p if "a" in x), "with_alt": sum(1 for x in p if x.get("alt")),
    }

    info = data["info"]
    inv["info_facets"] = {
        "by_kind_k": dict(sorted(Counter(x.get("k", "<none>") for x in info).items())),
        "with_hours_h": sum(1 for x in info if x.get("h")),
        "with_website_web": sum(1 for x in info if x.get("web")),
        "with_operator_op": sum(1 for x in info if x.get("op")),
        "with_osm": sum(1 for x in info if x.get("osm")),
        "osm_by_prefix": dict(sorted(Counter(x["osm"].split("/")[0] for x in info if x.get("osm")).items())),
        "with_short_name_sh": sum(1 for x in info if "sh" in x),
        "with_level_lv": sum(1 for x in info if "lv" in x),
    }

    dp = data["dpts"]
    inv["dpts_facets"] = {"by_type_t": dict(sorted(Counter(x.get("t", "<none>") for x in dp).items())),
                          "named": sum(1 for x in dp if x.get("n"))}
    inv["util_facets"] = {"by_type_t": dict(sorted(Counter(x.get("t", "<none>") for x in data["util"]).items())),
                          "named": sum(1 for x in data["util"] if x.get("n"))}
    inv["dlines_facets"] = {"by_type_t": dict(sorted(Counter(x.get("t", "<none>") for x in data["dlines"]).items()))}
    inv["areas_facets"] = {"by_type_t": dict(sorted(Counter(x.get("t", "<none>") for x in data["areas"]).items()))}
    inv["links_facets"] = {"fields": sorted({f for x in data["links"] for f in x}),
                           "by_s": dict(sorted(Counter(str(x.get("s")) for x in data["links"]).items()))}
    inv["empty_keys"] = [k for k in data if not data[k]]
    inv["nonempty_keys"] = [k for k in data if data[k]]
    write_result("inventory.json", inv)
    print("inventory.json written (%d keys, empty: %s)" % (len(data), inv["empty_keys"]))


if __name__ == "__main__":
    main()

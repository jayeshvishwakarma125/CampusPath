"""Step B / task 4: runtime destination assembly -> results/destinations.json.

Static emulation (see runtime_model.py). Counts are DERIVED, not browser-verified.
"""
import re
from collections import Counter, defaultdict

from _common import REF_JS, find_line, load_campus, read_ref, write_result
from runtime_model import derive_labels, effective_data, nrm, search_items


def landmark_pushes():
    """labels.push({name:'...'}) calls in js/landmarks/* (not evaluated, only located)."""
    out = []
    for p in sorted((REF_JS / "landmarks").glob("*.js")):
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            for m in re.finditer(r"labels\.push\(\{name:'([^']+)'(?:.*?cat:'(\w+)')?", line):
                out.append({"file": "js/landmarks/" + p.name, "line": i, "name": m.group(1), "cat": m.group(2)})
    return out


def main():
    data = load_campus()
    eff = effective_data(data)
    labels, dropped_places = derive_labels(data, eff)
    items, dup = search_items(labels)
    lm = landmark_pushes()

    def kind_of(l):
        return l.get("kind") or "place"

    all_counts = Counter((kind_of(i["l"]), i["l"].get("cat") or "<none>") for i in items)
    dest = [i for i in items if i["l"].get("kind") != "lane"]  # directions.js:154 excludes lanes
    dest_counts = Counter((kind_of(i["l"]), i["l"].get("cat") or "<none>") for i in dest)

    def table(c):
        return [{"kind": k, "category": cat, "count": n} for (k, cat), n in sorted(c.items())]

    # alias / acronym collisions
    key_owner, acr_owner = defaultdict(set), defaultdict(set)
    for i in dest:
        for k in i["keys"]:
            key_owner[k].add(i["l"]["name"])
        if len(i["acr"]) >= 2:
            acr_owner[i["acr"]].add(i["l"]["name"])
    key_coll = {k: sorted(v) for k, v in key_owner.items() if len(v) > 1}
    acr_coll = {k: sorted(v) for k, v in acr_owner.items() if len(v) > 1}

    # building names that yield no label
    named = [b for b in eff["buildings"] if b.get("n")]
    label_src_names = {l["name"].lower() for l in labels}
    hidden = []
    from runtime_model import SKIP, clean_name
    for b in named:
        n = b["n"]
        if SKIP.search(n) and not re.search(r"^Hall ?\d", n, re.I):
            hidden.append(n)
    hall_only = [clean_name(b["n"]) for b in named
                 if re.fullmatch(r"Hall ?\d+", b["n"], re.I)]
    dup_names = Counter(l["name"].lower() for l in labels if not l.get("kind") or l["kind"] in ("feat", "blk", "lane"))
    dup_names = {k: v for k, v in dup_names.items() if v > 1}

    out = {
        "method": "static emulation of data.js, buildings.js, places.js, power-entrances.js:52, labels.js:4, search.js",
        "caveat": "derived counts; landmark-pushed labels not evaluated; not browser-verified",
        "effective_data": {
            "places_raw": len(data["places"]), "places_after_runtime_filter": len(eff["places"]),
            "places_removed_by_data_js": eff["removed_places"],
            "buildings_raw": len(data["buildings"]), "buildings_effective": len(eff["buildings"]),
            "buildings_named_raw": sum(1 for b in data["buildings"] if b.get("n")),
            "buildings_named_effective": len(named),
            "hall12_source_buildings_kept_for_mirror": eff["keep_found"],
        },
        "labels_before_dedupe": {"total": len(labels), "by_source": dict(sorted(Counter(l["src"] for l in labels).items()))},
        "search_items": {"total": len(items), "table": table(all_counts)},
        "direction_destinations_excluding_lanes": {"total": len(dest), "table": table(dest_counts),
                                                   "by_source": dict(sorted(Counter(i["l"]["src"] for i in dest).items()))},
        "dedupe": {"labels_dropped_by_lowercase_name": len(dup),
                   "dropped_names": sorted({l["name"] for l in dup}),
                   "places_not_labelled_because_name_equals_existing_label": sorted(dropped_places)},
        "duplicate_lowercase_names_among_searchable_labels": dict(sorted(dup_names.items())),
        "named_buildings_without_a_search_label": {
            "skip_regex_names": sorted(hidden), "bare_hall_names_only_feed_hall_group": sorted(hall_only)},
        "alias_key_collisions": {"count": len(key_coll), "sample": dict(sorted(key_coll.items())[:40])},
        "acronym_collisions": {"count": len(acr_coll), "sample": dict(sorted(acr_coll.items())[:40])},
        "landmark_labels_not_derived": {
            "count": len(lm), "labels": lm,
            "name_already_present_in_derived_set": sorted(
                x["name"] for x in lm if x["name"].lower() in {i["l"]["name"].lower() for i in items})},
        "runtime_rules": {
            "searchable_kinds": ["(none)=place/building", "feat", "blk", "lane"],
            "directions_exclude": ["lane", "special", "person without building"],
            "default_tier_rule_line": find_line(read_ref("world/places.js"), "l.tier===undefined"),
            "label_sort_line": find_line(read_ref("ui/labels.js"), "labels.sort"),
            "search_dedupe_line": find_line(read_ref("ui/search.js"), "const seen=new Set()"),
            "directions_suggest_line": find_line(read_ref("ui/directions.js"), "function suggest"),
        },
    }
    write_result("destinations.json", out)
    print("destinations.json: labels=%d search_items=%d direction_destinations=%d dedupe_dropped=%d" % (
        len(labels), len(items), len(dest), len(dup)))


if __name__ == "__main__":
    main()

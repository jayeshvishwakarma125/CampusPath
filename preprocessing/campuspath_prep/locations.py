"""Locations: the reference runtime destination assembly (docs/analysis_notes.md section 4) with
stable IDs, aliases, info details, entrances and snaps.

Runtime-added buildings (data.js Hall 13 / Hall 12) get index len(campus buildings) + k, k from 0 in
data.js insertion order; campus.json indices are preserved.
"""
import copy
import json
import math
import re
from collections import defaultdict

import runtime_model as rm  # noqa: E402  (Step B static emulation helpers)
from _common import REF_JS  # noqa: E402
from .io_utils import r3

GATES = {"girls hall 6": [("AB Gate", -134.0, 869.0), ("CD Gate", -20.0, 972.0)]}  # directions.js:20


def effective_buildings(data):
    """data.js building changes, each building tagged with a stable record reference."""
    h13d, SRC, NM, TX, TZ, _ = rm._parse_data_js()
    base = len(data["buildings"])
    out = []
    for i, b in enumerate(data["buildings"]):
        nb = copy.deepcopy(b)
        nb["_ref"] = ("campus_json", i)
        nb["_raw_alt"] = list(b.get("alt", []))
        out.append(nb)
    for b in out:
        if b.get("n") == "Counselling Service":
            b["n"] = "CMHW"
            b["fn"] = "Center for Mental Health and Wellbeing"
            b["_raw_alt"] = ["Center for Mental Health and Wellbeing", "Counselling Service",
                             "Mental health centre", "Wellbeing centre"]
    counter = [0]

    def add(nb):
        nb["_ref"] = ("runtime_added", base + counter[0])
        nb.setdefault("_raw_alt", [])
        counter[0] += 1
        out.append(nb)

    for name, v in h13d["b"].items():
        nb = {"r": [v["r"]], "t": "residential" if "Block" in name else "yes", "l": v["l"]}
        if not name.startswith("_"):
            nb["n"] = nb["fn"] = name
        add(nb)

    def canteen_part(b):
        if b.get("n"):
            return False
        x, z = rm.centroid(rm.to_pts(b["r"][0]))
        return -756 < x < -734 and 286 < z < 302

    keep = {}
    for k in range(len(out) - 1, -1, -1):
        b = out[k]
        if b.get("fn") in SRC or canteen_part(b):
            if b.get("fn"):
                keep[b["fn"]] = b
            del out[k]

    def mir(r):
        o = []
        for k in range(len(r) - 2, -1, -2):
            o += [rm.tofixed1(TX - r[k]), rm.tofixed1(r[k + 1] + TZ)]
        return o

    for name, v in h13d["b"].items():
        nm = NM.get(name)
        ob = keep.get(nm) if nm else None
        if name == "_mess_kitchen":
            continue
        if name == "Hall 13 Mess" and ob:
            nb = copy.deepcopy(ob)
            nb.pop("_ref", None)
            add(nb)
            continue
        rr = [-728.4, 207.4, -714.9, 207.4, -714.9, 216.2, -728.4, 216.2] if name == "_mess_annex" else mir(v["r"])
        nb = copy.deepcopy(ob) if ob else {}
        nb.pop("_ref", None)
        nb.update({"r": [rr], "t": "residential" if "Block" in name else "yes", "l": v["l"]})
        if nm:
            nb["n"] = nb["fn"] = nm
        add(nb)
    styles = json.loads((REF_JS.parent / "data" / "styles.json").read_text(encoding="utf-8"))
    for b in out:
        b["_styles_alt"] = list(styles.get("alt", {}).get(b.get("n", ""), []))
    return out


def _floors(b, t, area):
    if b.get("l"):
        f = b["l"]
    else:
        f = {"university": 3, "dormitory": 4, "residential": 3, "house": 2, "school": 2, "kindergarten": 1,
             "construction": 2}.get(t, 3 if area > 900 else 2 if area > 250 else 1)
        if t == "university" and area > 2500:
            f = 4
        if t == "yes" and area < 60:
            f = 1
    return max(1, min(f, 14))


def derive_labels(data, blds):
    """Same rules as runtime_model.derive_labels, keeping source records and alias provenance."""
    labels, hall_groups = [], {}
    for b in blds:
        outer = rm.to_pts(b["r"][0])
        if len(outer) < 3:
            continue
        area = abs(rm.signed_area(outer))
        t = b.get("t") if b.get("t") in rm.PAL_KEYS else "yes"
        cx, cz = rm.centroid(outer)
        n = b.get("n")
        rec = ("building",) + b["_ref"]
        if n and rm.SVC.search(n):
            labels.append({"name": rm.clean_name(n), "x": cx, "z": cz, "kind": "blk", "cat": "civic", "tier": 3.5,
                           "rank": math.sqrt(area), "src": "building_service", "rec": rec, "alias": [], "bld": b})
        elif n and (not rm.SKIP.search(n) or (re.search(r"^Hall ?\d", n, re.I) and not re.search("gym", n, re.I))):
            name = rm.clean_name(n)
            if b.get("ab") and b["ab"] not in name:
                name += " (" + b["ab"] + ")"
            if re.match(r"^Hall\d", name, re.I):
                name = re.sub(r"^Hall(\d)", r"Hall \1", name, flags=re.I)
            hm = re.match(r"^Hall (\d+)\b", name, re.I)
            if hm:
                k = "Hall " + hm.group(1)
                g = hall_groups.setdefault(k, [0.0, 0.0, 0, 0.0])
                g[0] += cx; g[1] += cz; g[2] += 1; g[3] += area
                sub = re.sub(r"^Hall \d+\s*", "", name, flags=re.I).strip()
                if sub:
                    sa = re.sub(r"^block\s*", "", sub, flags=re.I)
                    labels.append({"name": k + " " + sub, "x": cx, "z": cz, "kind": "blk",
                                   "cat": "food" if re.search(r"mess|canteen", sub, re.I) else "hostel",
                                   "tier": 3.5, "rank": math.sqrt(area), "src": "building_hall_block", "rec": rec,
                                   "alias": [(k + " " + sa, "alt"), (sub + " " + k, "alt")], "bld": b})
            else:
                alias = ([(b["fn"], "fn")] if b.get("fn") else []) + [(a, "styles_alt") for a in b["_styles_alt"]] + \
                        [(a, "alt") for a in b["_raw_alt"]]
                lab = {"name": name, "x": cx, "z": cz, "rank": math.sqrt(area) * (1 + _floors(b, t, area) * 0.1),
                       "cat": rm.bcat(name, t), "src": "building", "rec": rec, "alias": alias, "bld": b}
                if b.get("feat"):
                    lab["kind"], lab["cat"] = "feat", "health"
                labels.append(lab)
    info = data["info"]
    places = [(i, p) for i, p in enumerate(data["places"]) if p["n"] not in ("Wazwan Foods", "Chocolate Room")]
    place_names = {p["n"] for _, p in places}
    ex = {l["name"].lower() for l in labels}
    for i, r in enumerate(info):
        if re.fullmatch(r"Lecture Hall (8|9)", r.get("n", "")) and r.get("sh", "").lower() not in ex:
            labels.append({"name": r["sh"], "x": r["x"] - 7, "z": r["z"] + 4, "cat": "academic", "rank": 20, "tier": 3,
                           "src": "info_lecture_hall", "rec": ("info", "campus_json", i), "alias": [(r["n"], "alt")]})
    for i, r in enumerate(info):
        if re.fullmatch(r"[12]\d\d", r.get("n", "")) and -260 < r["x"] < -210 and 245 < r["z"] < 295:
            labels.append({"name": "TB " + r["n"], "x": r["x"], "z": r["z"], "kind": "blk", "cat": "academic", "tier": 4.5,
                           "rank": 0, "src": "info_tutorial_room", "rec": ("info", "campus_json", i),
                           "alias": [(a, "alt") for a in ("TB" + r["n"], "Tutorial Block " + r["n"], "Room " + r["n"], r["n"])]})
    for i, r in enumerate(info):
        if re.fullmatch(r"C[1-6]", r.get("n", "")) and r.get("k") == "pitch":
            labels.append({"name": "Tennis Court " + r["n"], "x": r["x"], "z": r["z"], "kind": "blk", "cat": "sports",
                           "tier": 3.5, "rank": 0, "src": "info_tennis_court", "rec": ("info", "campus_json", i),
                           "alias": [(a, "alt") for a in (r["n"] + " tennis court", "Tennis " + r["n"], r["n"])]})
    kg = next(((i, r) for i, r in enumerate(info) if r.get("n") == "Kargil circle"), None)
    if kg and "kargil circle" not in ex:
        i, r = kg
        labels.append({"name": "Kargil Circle", "x": r["x"], "z": r["z"], "cat": "civic", "rank": 15, "tier": 3,
                       "src": "info_kargil", "rec": ("info", "campus_json", i),
                       "alias": [(a, "alt") for a in ("Kargil Chowk", "Kargil Heights", "Kargil circle")]})
    for k in hall_groups:
        if k not in place_names:
            raise SystemExit("hall group label without a source record: " + k)
    have = {l["name"].lower() for l in labels}
    dropped = []
    for i, p in places:
        lab = {"name": rm.clean_name(p["n"]), "x": p["x"], "z": p["z"], "rank": math.sqrt(p["a"]) * 0.8 if p.get("a") else 6,
               "cat": p.get("c"), "src": "place", "rec": ("place", "campus_json", i),
               "alias": [(a, "alt") for a in p.get("alt", [])]}
        if lab["name"].lower() in have:
            dropped.append(lab)
            continue
        have.add(lab["name"].lower())
        labels.append(lab)
    for l in labels:
        if "tier" not in l:
            l["tier"] = 1 if rm.TIER1.search(l["name"]) else \
                3 if (l.get("cat") in ("food", "shop") or rm.TIER3.search(l["name"])) else 2
    # labels.js:4 stable sort, search.js:6 de-duplication by lower-case name (lanes excluded here)
    kept, seen = [], set()
    for l in sorted(labels, key=lambda l: (l["tier"], -l["rank"])):
        if l["name"].lower() in seen:
            dropped.append(l)
            continue
        seen.add(l["name"].lower())
        kept.append(l)
    return kept, dropped


def _pip(x, z, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        (ax, az), (bx, bz) = ring[i], ring[j]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
            inside = not inside
        j = i
    return inside


def _ring_distance(x, z, ring):
    best = math.inf
    for i in range(len(ring)):
        (ax, az), (bx, bz) = ring[i], ring[(i + 1) % len(ring)]
        dx, dz = bx - ax, bz - az
        L = dx * dx + dz * dz or 1
        t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / L))
        best = min(best, math.hypot(x - ax - dx * t, z - az - dz * t))
    return best


def _snap_obj(raw, method, provisional, warnings=()):
    if raw.get("edge_id") is None:
        return {"method": method, "provisional": provisional, "edge_id": None, "t": None, "point": None,
                "distance_m": None, "routable_component_id": None, "status": raw["status"], "warnings": list(warnings)}
    return {"method": method, "provisional": provisional, "edge_id": raw["edge_id"], "t": raw["t"], "point": raw["point"],
            "distance_m": raw["distance_m"], "routable_component_id": raw["routable_component_id"],
            "status": raw["status"], "warnings": list(warnings)}


def build(data, cfg, index):
    blds = effective_buildings(data)
    kept, dropped = derive_labels(data, blds)
    rec_id = lambda rec: "loc_%s_%d" % (rec[0], rec[2])
    locs, merges, by_name = {}, [], defaultdict(list)
    for l in kept:
        lid = rec_id(l["rec"])
        if lid in locs:
            raise SystemExit("location id collision: " + lid)
        locs[lid] = l
        by_name[l["name"].lower()].append(lid)
    flags = defaultdict(set)
    merged_from = defaultdict(list)
    for l in dropped:
        lid = rec_id(l["rec"])
        target = next((t for t in by_name[l["name"].lower()]
                       if math.hypot(locs[t]["x"] - l["x"], locs[t]["z"] - l["z"]) <= cfg["merge_name_distance_m"]), None)
        if target:
            merged_from[target].append(lid)
            locs[target]["alias"] = locs[target]["alias"] + l["alias"]
            continue
        if lid in locs:
            raise SystemExit("location id collision: " + lid)
        locs[lid] = l
        for other in by_name[l["name"].lower()]:
            flags[other].add("duplicate_name")
        flags[lid].add("duplicate_name")
        by_name[l["name"].lower()].append(lid)
    for t, src in merged_from.items():
        merges.append({"primary_id": t, "merged_from": sorted(src)})

    # info details: normalised-name equality, nearest location wins
    norm = {lid: rm.nrm(l["name"]) for lid, l in locs.items()}
    by_norm = defaultdict(list)
    for lid, k in norm.items():
        by_norm[k].append(lid)
    details, unmatched = {}, []
    for i, r in enumerate(data["info"]):
        keys = {rm.nrm(rm.clean_name(r["n"]))} | ({rm.nrm(r["sh"])} if r.get("sh") else set())
        cands = sorted({lid for k in keys for lid in by_norm.get(k, [])},
                       key=lambda lid: (math.hypot(locs[lid]["x"] - r["x"], locs[lid]["z"] - r["z"]), lid))
        own = [lid for lid, l in locs.items() if l["rec"] == ("info", "campus_json", i)]
        target = (own or cands or [None])[0]
        if target is None:
            unmatched.append({"record_index": i, "name": r["n"]})
            continue
        d = details.setdefault(target, {})
        for src, dst in (("h", "hours"), ("web", "website"), ("op", "operator"), ("osm", "osm_ref"), ("ph", "phone"),
                         ("lv", "level"), ("cu", "cuisine"), ("ds", "note")):
            if r.get(src) not in (None, "") and dst not in d:
                d[dst] = r[src]

    # entrances: dpts entrance / entrance_main inside a footprint or within tolerance of its boundary
    foot = {lid: rm.to_pts(l["bld"]["r"][0]) for lid, l in locs.items() if l.get("bld")}
    ents = defaultdict(list)
    tol = cfg["entrance_building_tolerance_m"]
    for d in data["dpts"]:
        if d["t"] not in ("entrance", "entrance_main"):
            continue
        hits = []
        for lid, ring in foot.items():
            inside = _pip(d["x"], d["z"], ring)
            dist = 0.0 if inside else _ring_distance(d["x"], d["z"], ring)
            if dist <= tol:
                hits.append((dist, lid))
        if hits:
            ents[min(hits)[1]].append({"point": [r3(d["x"]), r3(d["z"])], "name": d.get("n"), "source": "dpts",
                                       "dpts_type": d["t"]})
    for lid, l in locs.items():
        k = l["name"].lower()
        k = "girls hall 6" if re.fullmatch(r"gh ?6", k) else k
        for n, x, z in GATES.get(k, []):
            ents[lid].append({"point": [x, z], "name": n, "source": "reference_gate", "dpts_type": None})

    th = cfg["snap_review_threshold_m"]
    out = []
    for lid in sorted(locs):
        l = locs[lid]
        entrances = sorted(ents.get(lid, []), key=lambda e: (e["point"], e["name"] or ""))
        if entrances:
            esn = [_snap_obj(index.snap(*e["point"]), "entrance_nearest_edge", False) for e in entrances]
            valid = [s for s in esn if s["edge_id"]]
            prim = dict(min(valid, key=lambda s: (s["distance_m"], s["edge_id"])) if valid else esn[0])
            prim["warnings"] = ["multiple_entrances"] if len(entrances) > 1 else []
        else:
            esn = []
            prim = _snap_obj(index.snap(l["x"], l["z"]), "anchor_nearest_edge", True)
        for s in [prim] + esn:
            if s["distance_m"] is not None and s["distance_m"] > th:
                s["warnings"] = s["warnings"] + ["far_from_network"]
        aliases, seen_alias = [], {rm.nrm(l["name"])}
        for text, origin in l["alias"] + [(rm.acronym(l["name"]), "acronym")]:
            k = rm.nrm(text)
            if text and k and k not in seen_alias and not (origin == "acronym" and len(text) < 2):
                seen_alias.add(k)
                aliases.append({"text": text, "origin": origin})
        rtype, origin, idx = l["rec"]
        det = {k: None for k in ("hours", "website", "operator", "osm_ref", "phone", "level", "cuisine", "note")}
        det.update(details.get(lid, {}))
        out.append({
            "id": lid, "name": l["name"], "name_normalized": rm.nrm(l["name"]), "kind": l.get("kind") or "place",
            "category": l.get("cat") or "uncategorised",
            "category_source": None if not l.get("cat") else ("data" if l["src"] == "place" else "rule"),
            "aliases": aliases, "anchor": [r3(l["x"]), r3(l["z"])],
            "footprint_ref": ({"record_type": "building", "record_index": l["bld"]["_ref"][1],
                               "record_origin": l["bld"]["_ref"][0]} if l.get("bld") else None),
            "entrances": entrances, "details": det, "snap": prim, "entrance_snaps": esn,
            "source": {"label_source": l["src"], "record": {"record_type": rtype, "record_index": idx, "record_origin": origin}},
            "merged_from": merged_from.get(lid, []), "flags": sorted(flags.get(lid, []))})
    synonyms = dict(sorted(_syn().items()))
    return {"locations": out, "search_synonyms": synonyms, "merges": merges, "unmatched_info": unmatched,
            "buildings": blds}


def _syn():
    line = next(l for l in rm.read_ref("ui/search.js") if l.startswith("const SYN="))
    return dict(re.findall(r"(\w+):'([^']*)'", line))

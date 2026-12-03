"""Static emulation of the reference runtime data fixes and label assembly.

Emulates, WITHOUT running a browser or Node:
  * js/world/data.js         (place filter, CMHW rename, Hall 13 additions, Hall 12 mirror)
  * js/world/buildings.js    (building -> label rules: lines 19-25, 71-156)
  * js/world/places.js       (info-derived labels, hall groups, places -> labels, default tier)
  * js/world/power-entrances.js:52  (lanes -> labels)
  * js/ui/labels.js:4        (stable sort by tier asc, rank desc)
  * js/ui/search.js:3-9      (nrm, searchItems filter and de-duplication)

NOT derived: labels pushed by js/landmarks/* (listed separately by the caller) and
anything that depends on rendering. All results are a Python re-implementation and
must be confirmed against the real runtime later.
"""
import json
import math
import re
from decimal import Decimal, ROUND_HALF_UP

from _common import REF_JS, read_ref

PAL_KEYS = {"university", "dormitory", "residential", "house", "school", "kindergarten", "construction", "yes"}
SKIP = re.compile(r"substation|laundry|tv room|reading room|security control|central store|maintenance|"
                  r"monitoring station|^iit kanpur$|semi-urban|multipurpose|gym|^workshop$|^sbi$|central ac|"
                  r"^subway$|^house \d+$|^building \d+$|^\d+$", re.I)
SVC = re.compile(r"^(central store|security control room|electrical maintenance office|central ac plant|"
                 r"atmospheric monitoring station)", re.I)
TIER1 = re.compile(r"kelkar|main auditorium|computer cent|outreach auditorium|lecture hall complex|faculty building|"
                   r"rajeev motwani|gurdwara|indoor sports|^flight lab$|director|technopark|health cent|shopping cent|"
                   r"wind tunnel|kadim diwan|^hall \d+$|girls hall|sports stadium|swimming pool|activity centre|"
                   r"open air theatre|airstrip|mt market|old shopping|pronite|hanuman temple|silver jubilee|"
                   r"metro station|^visitor hostel|kendriya|football field|events ground|aces ground|"
                   r"old sports complex", re.I)
TIER3 = re.compile(r"^L\d+$|gate \d|lounge|^c\d$|office|association|motorsports|tailor|salon", re.I)


def clean_name(n):
    s = re.sub(r",?\s*(@\s*)?(IIT Kanpur|IITK)\b", "", n, flags=re.I)
    s = re.sub(r"^P K ", "PK ", s)
    s = re.sub(r"^Dept\.? Of ", "Dept of ", s, flags=re.I)
    s = re.sub(r"^H\.R\. ", "HR ", s)
    s = re.sub(r"^Hall(\d)", r"Hall \1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s or n


def bcat(n, t):
    if re.search(r"lecture|tutorial|^L\d+$", n, re.I):
        return "academic"
    if re.search(r"hall|hostel|mess|residence|apartment|quarters", n, re.I):
        return "hostel"
    if re.search("canteen|cafe|café|nescaf|coffee|restaurant|food|juice|shake", n, re.I):
        return "food"
    if re.search(r"gurdwara|temple|mandir|mosque|church", n, re.I):
        return "worship"
    if re.search(r"health|hospital|counsel|cmhw", n, re.I):
        return "health"
    if re.search(r"sports|stadium|gym", n, re.I):
        return "sports"
    if re.search(r"shop|market|store|bank", n, re.I):
        return "shop"
    return "hostel" if t in ("dormitory", "residential", "house") else "academic"


def nrm(s):
    s = (s or "").lower()
    s = re.sub(r"\b(iit ?k(anpur)?|dept\.?( of)?|department( of)?|the|of|and)\b", " ", s)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def acronym(name):
    words = [w for w in nrm(name).split(" ") if w and (len(w) > 1 or re.search(r"\d", w))]
    return "".join(w if re.fullmatch(r"\d+", w) else w[0] for w in words)


def signed_area(r):
    a = 0.0
    for i in range(len(r)):
        p, q = r[i], r[(i + 1) % len(r)]
        a += p[0] * q[1] - q[0] * p[1]
    return a / 2


def to_pts(flat):
    return [[flat[i], flat[i + 1]] for i in range(0, len(flat), 2)]


def centroid(r):
    return sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r)


def tofixed1(v):
    return float(Decimal(v).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def _parse_data_js():
    lines = read_ref("world/data.js")
    src = "\n".join(lines)
    m = re.search(r"const H13D=(\{.*?\});", src, re.S)
    h13d = json.loads(m.group(1))
    srcm = re.search(r"SRC=\{(.*?)\}", lines[8])
    SRC = {k: int(v) for k, v in re.findall(r"'([^']+)':(\d)", srcm.group(1))}
    nmm = re.search(r"NM=\{(.*?)\}", lines[17])
    NM = dict(re.findall(r"'([^']+)':'([^']+)'", nmm.group(1)))
    TX = float(re.search(r"TX=(-?[\d.]+)", lines[17]).group(1))
    TZ = float(re.search(r"TZ=(-?[\d.]+)", lines[17]).group(1))
    removed_places = re.findall(r"p\.n!=='([^']+)'", lines[3])
    return h13d, SRC, NM, TX, TZ, removed_places


def effective_data(data):
    """Apply data.js runtime fixes to copies of places and buildings."""
    h13d, SRC, NM, TX, TZ, removed_places = _parse_data_js()
    places = [dict(p) for p in data["places"] if p["n"] not in removed_places]
    buildings = [json.loads(json.dumps(b)) for b in data["buildings"]]
    for b in buildings:
        if b.get("n") == "Counselling Service":
            b["n"] = "CMHW"
            b["fn"] = "Center for Mental Health and Wellbeing"
            b["alt"] = ["Center for Mental Health and Wellbeing", "Counselling Service",
                        "Mental health centre", "Wellbeing centre"]
    for name, v in h13d["b"].items():
        named = not name.startswith("_")
        nb = {"r": [v["r"]], "t": "residential" if "Block" in name else "yes", "l": v["l"]}
        if named:
            nb["n"] = name
            nb["fn"] = name
        buildings.append(nb)

    def canteen_part(b):
        if b.get("n"):
            return False
        x, z = centroid(to_pts(b["r"][0]))
        return -756 < x < -734 and 286 < z < 302

    keep = {}
    for k in range(len(buildings) - 1, -1, -1):
        b = buildings[k]
        if b.get("fn") in SRC or canteen_part(b):
            if b.get("fn"):
                keep[b["fn"]] = b
            del buildings[k]

    def mir(r):
        o = []
        for k in range(len(r) - 2, -1, -2):
            o += [tofixed1(TX - r[k]), tofixed1(r[k + 1] + TZ)]
        return o

    for name, v in h13d["b"].items():
        nm = NM.get(name)
        ob = keep.get(nm) if nm else None
        if name == "_mess_kitchen":
            continue
        if name == "Hall 13 Mess" and ob:
            buildings.append(dict(ob))
            continue
        rr = [-728.4, 207.4, -714.9, 207.4, -714.9, 216.2, -728.4, 216.2] if name == "_mess_annex" else mir(v["r"])
        nb = dict(ob or {})
        nb.update({"r": [rr], "t": "residential" if "Block" in name else "yes", "l": v["l"]})
        if nm:
            nb["n"] = nm
            nb["fn"] = nm
        buildings.append(nb)

    styles = json.loads((REF_JS.parent / "data" / "styles.json").read_text(encoding="utf-8"))
    for b in buildings:
        n = b.get("n", "")
        if n in styles.get("alt", {}):
            b["alt"] = list(styles["alt"][n]) + list(b.get("alt", []))
    return {"places": places, "buildings": buildings, "info": data["info"],
            "removed_places": removed_places, "keep_found": sorted(keep)}


def derive_labels(data, eff):
    """Return labels in runtime order BEFORE sorting, per buildings.js / places.js / power-entrances.js."""
    labels = []
    hall_groups = {}
    floor_table = {"university": 3, "dormitory": 4, "residential": 3, "house": 2, "school": 2,
                   "kindergarten": 1, "construction": 2}
    for b in eff["buildings"]:
        rings = [to_pts(r) for r in b["r"]]
        outer = rings[0]
        if len(outer) < 3:
            continue
        area = abs(signed_area(outer))
        t = b.get("t") if b.get("t") in PAL_KEYS else "yes"
        if b.get("l"):
            floors = b["l"]
        else:
            floors = floor_table.get(t, 3 if area > 900 else 2 if area > 250 else 1)
            if t == "university" and area > 2500:
                floors = 4
            if t == "yes" and area < 60:
                floors = 1
        floors = max(1, min(floors, 14))
        cx, cz = centroid(outer)
        n = b.get("n")
        if n and SVC.search(n):
            nm = clean_name(n)
            labels.append({"name": nm, "x": cx, "z": cz, "kind": "blk", "cat": "civic", "tier": 3.5,
                           "rank": math.sqrt(area), "src": "building_service"})
        elif n and (not SKIP.search(n) or (re.search(r"^Hall ?\d", n, re.I) and not re.search("gym", n, re.I))):
            name = clean_name(n)
            if b.get("ab") and b["ab"] not in name:
                name += " (" + b["ab"] + ")"
            if re.match(r"^Hall\d", name, re.I):
                name = re.sub(r"^Hall(\d)", r"Hall \1", name, flags=re.I)
            hm = re.match(r"^Hall (\d+)\b", name, re.I)
            if hm:
                k = "Hall " + hm.group(1)
                g = hall_groups.setdefault(k, {"x": 0.0, "z": 0.0, "n": 0, "area": 0.0})
                g["x"] += cx
                g["z"] += cz
                g["n"] += 1
                g["area"] += area
                sub = re.sub(r"^Hall \d+\s*", "", name, flags=re.I).strip()
                if sub:
                    sub_alt = re.sub(r"^block\s*", "", sub, flags=re.I)
                    labels.append({"name": k + " " + sub, "x": cx, "z": cz, "kind": "blk",
                                   "cat": "food" if re.search(r"mess|canteen", sub, re.I) else "hostel",
                                   "tier": 3.5, "rank": math.sqrt(area), "alt": [k + " " + sub_alt, sub + " " + k],
                                   "src": "building_hall_block"})
            else:
                lab = {"name": name, "x": cx, "z": cz, "rank": math.sqrt(area) * (1 + floors * 0.1),
                       "cat": bcat(name, t), "alt": [a for a in [b.get("fn")] + list(b.get("alt", [])) if a],
                       "src": "building"}
                if b.get("feat"):
                    lab["kind"], lab["cat"] = "feat", "health"
                labels.append(lab)
        # b.hn labels (kind 'hn') are never searchable: ignored here
    # places.js
    info = eff["info"]
    place_names = {p["n"] for p in eff["places"]}
    ex = {l["name"].lower() for l in labels}
    for r in info:
        if re.fullmatch(r"Lecture Hall (8|9)", r.get("n", "")) and r.get("sh", "").lower() not in ex:
            labels.append({"name": r["sh"], "x": r["x"] - 7, "z": r["z"] + 4, "cat": "academic", "rank": 20,
                           "tier": 3, "alt": [r["n"]], "src": "info_lecture_hall"})
    for r in info:
        if re.fullmatch(r"[12]\d\d", r.get("n", "")) and -260 < r["x"] < -210 and 245 < r["z"] < 295:
            labels.append({"name": "TB " + r["n"], "x": r["x"], "z": r["z"], "kind": "blk", "cat": "academic",
                           "tier": 4.5, "rank": 0, "alt": ["TB" + r["n"], "Tutorial Block " + r["n"],
                                                           "Room " + r["n"], r["n"]], "src": "info_tutorial_room"})
    for r in info:
        if re.fullmatch(r"C[1-6]", r.get("n", "")) and r.get("k") == "pitch":
            labels.append({"name": "Tennis Court " + r["n"], "x": r["x"], "z": r["z"], "kind": "blk",
                           "cat": "sports", "tier": 3.5, "rank": 0,
                           "alt": [r["n"] + " tennis court", "Tennis " + r["n"], r["n"]], "src": "info_tennis_court"})
    kg = next((r for r in info if r.get("n") == "Kargil circle"), None)
    if kg and "kargil circle" not in ex:
        labels.append({"name": "Kargil Circle", "x": kg["x"], "z": kg["z"], "cat": "civic", "rank": 15, "tier": 3,
                       "alt": ["Kargil Chowk", "Kargil Heights", "Kargil circle"], "src": "info_kargil"})
    for k, g in hall_groups.items():
        if k not in place_names:
            labels.append({"name": k, "x": g["x"] / g["n"], "z": g["z"] / g["n"], "cat": "hostel",
                           "rank": math.sqrt(g["area"]) * 1.2, "src": "hall_group"})
    have = {l["name"].lower() for l in labels}
    dropped_places = []
    for p in eff["places"]:
        pn = clean_name(p["n"])
        if pn.lower() in have:
            dropped_places.append(pn)
            continue
        have.add(pn.lower())
        lab = {"name": pn, "x": p["x"], "z": p["z"], "rank": math.sqrt(p["a"]) * 0.8 if p.get("a") else 6,
               "cat": p.get("c"), "src": "place"}
        if p.get("alt"):
            lab["alt"] = list(p["alt"])
        labels.append(lab)
    for l in labels:
        if "tier" not in l:
            l["tier"] = 1 if TIER1.search(l["name"]) else \
                3 if (l.get("cat") in ("food", "shop") or TIER3.search(l["name"])) else 2
    # power-entrances.js:52 lanes
    for ln in data.get("lanes", []):
        labels.append({"name": ln["n"], "x": ln["x"], "z": ln["z"], "kind": "lane", "tier": 2.5, "rank": 0,
                       "src": "lane"})
    return labels, dropped_places


def search_items(labels):
    """labels.sort (stable; tier asc, rank desc) then search.js:5-9 filter + de-duplication."""
    ordered = sorted(labels, key=lambda l: (l["tier"], -l["rank"]))
    seen, items, dup = set(), [], []
    for l in ordered:
        if l.get("kind") and l["kind"] not in ("feat", "lane", "blk"):
            continue
        k = l["name"].lower()
        if k in seen:
            dup.append(l)
            continue
        seen.add(k)
        keys = [nrm(x) for x in [l["name"]] + list(l.get("alt", []))]
        items.append({"l": l, "keys": [k2 for k2 in keys if k2], "acr": acronym(l["name"])})
    return items, dup

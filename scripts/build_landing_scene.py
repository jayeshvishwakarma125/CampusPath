#!/usr/bin/env python3
"""Build frontend/public/landing_scene.json for the 3D landing scene (stdlib only, deterministic).

    python scripts/build_landing_scene.py [--check]

Inputs (read-only): data/original/campus.json, data/processed/map_geometry.json.
For every building in map_geometry the floor count is taken ONLY from campus.json buildings[index].l, and only
when the building's origin is "campus_json" and its rings equal the campus.json rings (coordinates compared
after rounding to 0.001 m). Every other building is heightKnown=false (rendered as a neutral approximate block).
No type-based height guesses. Footprints are simplified with Douglas-Peucker (fixed tolerance), no randomness,
no timestamps, sorted keys: two runs give byte-identical output. --check exits 1 if the file on disk differs.
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAMPUS = ROOT / "data" / "original" / "campus.json"
MAP = ROOT / "data" / "processed" / "map_geometry.json"
OUT = ROOT / "frontend" / "public" / "landing_scene.json"
TOLERANCE_M = 0.6   # Douglas-Peucker tolerance for footprints
ROUND = 1           # output decimals (0.1 m)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pairs(flat):
    return [(flat[i], flat[i + 1]) for i in range(0, len(flat) - 1, 2)]


def seg_dist(p, a, b):
    (px, pz), (ax, az), (bx, bz) = p, a, b
    dx, dz = bx - ax, bz - az
    l2 = dx * dx + dz * dz
    t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / l2))
    qx, qz = ax + t * dx - px, az + t * dz - pz
    return (qx * qx + qz * qz) ** 0.5


def douglas_peucker(pts, tol):
    if len(pts) < 3:
        return list(pts)
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, idx = -1.0, -1
        for k in range(i + 1, j):
            d = seg_dist(pts[k], pts[i], pts[j])
            if d > best:
                best, idx = d, k
        if best > tol:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(flat):
    pts = pairs(flat)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 3:
        return None
    # split the closed ring at the vertex farthest from the first one, simplify both halves
    far = max(range(len(pts)), key=lambda k: ((pts[k][0] - pts[0][0]) ** 2 + (pts[k][1] - pts[0][1]) ** 2, -k))
    a = douglas_peucker(pts[: far + 1], TOLERANCE_M)
    b = douglas_peucker(pts[far:] + [pts[0]], TOLERANCE_M)
    out = a[:-1] + b[:-1]
    if len(out) < 3:
        out = pts
    flat_out = []
    for x, z in out:
        flat_out += [round(x, ROUND), round(z, ROUND)]
    return flat_out


def norm_rings(rings):
    return [[round(v, 3) for v in r] for r in rings]


def build():
    campus = json.loads(CAMPUS.read_text(encoding="utf-8"))
    geo = json.loads(MAP.read_text(encoding="utf-8"))
    cb = campus["buildings"]
    out, known, unknown, mismatch, runtime = [], 0, 0, 0, 0
    floors_hist = {}
    for b in geo["buildings"]:
        floors = None
        if b["origin"] == "campus_json" and 0 <= b["index"] < len(cb):
            src = cb[b["index"]]
            if norm_rings(src.get("r", [])) == norm_rings(b["rings"]):
                lv = src.get("l")
                if isinstance(lv, (int, float)) and not isinstance(lv, bool) and lv > 0 and float(lv).is_integer():
                    floors = int(lv)
            else:
                mismatch += 1
        else:
            runtime += 1
        rings = [r for r in (simplify_ring(r) for r in b["rings"]) if r]
        if not rings:
            continue
        if floors is None:
            unknown += 1
        else:
            known += 1
            floors_hist[str(floors)] = floors_hist.get(str(floors), 0) + 1
        out.append({"i": b["index"], "origin": b["origin"], "name": b["name"], "loc": b["location_id"],
                    "floors": floors, "heightKnown": floors is not None, "rings": rings})
    return {
        "version": 1,
        "generator": "scripts/build_landing_scene.py",
        "inputs": {"campus_json_sha256": sha256(CAMPUS), "map_geometry_sha256": sha256(MAP)},
        "note": "floors only from campus.json buildings[].l with matching rings; other buildings heightKnown=false",
        "bounds": geo["bounds"],
        "tolerance_m": TOLERANCE_M,
        "stats": {"buildings": len(out), "height_known": known, "height_unknown": unknown,
                  "ring_mismatch": mismatch, "not_from_campus_json": runtime, "floors_histogram": floors_hist},
        "buildings": out,
    }


def main():
    text = json.dumps(build(), sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n"
    if "--check" in sys.argv:
        same = OUT.is_file() and OUT.read_text(encoding="utf-8") == text
        print("landing_scene.json up to date" if same else "landing_scene.json differs")
        return 0 if same else 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    s = json.loads(text)["stats"]
    print("wrote %s (%d bytes): %s" % (OUT.relative_to(ROOT), len(text.encode()), json.dumps(s, sort_keys=True)))
    return 0


if __name__ == "__main__":
    sys.exit(main())

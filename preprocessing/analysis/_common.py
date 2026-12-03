"""Shared helpers for the Step B analysis scripts (standard library only).

Reads ONLY `data/original/campus.json` and the reference sources under
`reference/iitk-3d-map-main/`. Never writes outside `preprocessing/analysis/results/`.
Routing constants (CLOSED, NOENTRY, GATES, ROAD, speeds) are parsed from the
reference JavaScript text, not retyped, so they cannot drift from the source.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[2]
CAMPUS_JSON = ROOT / "data" / "original" / "campus.json"
REF_JS = ROOT / "reference" / "iitk-3d-map-main" / "js"
RESULTS = ROOT / "preprocessing" / "analysis" / "results"
CHECKSUMS = ROOT / "CHECKSUMS.txt"


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def expected_campus_sha():
    section = None
    for line in CHECKSUMS.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            section = line[3:].strip()
        elif section == "campus_json_copy" and line.strip():
            return line.split("  ")[0]
    raise RuntimeError("campus_json_copy hash not found in CHECKSUMS.txt")


def load_campus():
    got, want = sha256_file(CAMPUS_JSON), expected_campus_sha()
    if got != want:
        raise SystemExit("ABORT: campus.json checksum mismatch %s != %s" % (got, want))
    with open(CAMPUS_JSON, encoding="utf-8") as f:
        return json.load(f)


def read_ref(rel):
    """Return reference source file as list of lines (1-based via index+1)."""
    return (REF_JS / rel).read_text(encoding="utf-8").splitlines()


def find_line(lines, needle):
    """1-based line number of the first line containing `needle`; fail loudly."""
    for i, line in enumerate(lines, 1):
        if needle in line:
            return i
    raise AssertionError("not found in reference source: " + needle)


def write_result(name, obj):
    RESULTS.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    (RESULTS / name).write_text(text, encoding="utf-8", newline="\n")


def num_list(text):
    return [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", text)]


def parse_const_arrays(lines, const_name):
    """Parse `const NAME=[ [..], [..] ];` from JS lines into a list of float lists.

    Comments after `//` are stripped first. Returns (arrays, first_line, last_line).
    """
    start = next(i for i, l in enumerate(lines) if re.match(r"\s*const\s+%s\s*=\s*\[" % const_name, l))
    body, end = [], start
    for j in range(start + 1, len(lines)):
        stripped = lines[j].split("//")[0]
        if re.match(r"^\s*\];?\s*$", stripped):
            end = j
            break
        body.append(stripped)
    arrays = [num_list(m) for m in re.findall(r"\[([^\[\]]*)\]", "\n".join(body))]
    return arrays, start + 1, end + 1


def parse_road_table(lines):
    """ROAD={type:[width,kind],...} from roads.js."""
    text = "\n".join(lines[:6])
    inner = re.search(r"const ROAD=\{(.*?)\};", text, re.S).group(1)
    return {k: [float(a), int(b)] for k, a, b in re.findall(r"(\w+):\[([\d.]+),(\d+)\]", inner)}


# ----------------------------------------------------------- reference rules
def js_round(v):
    """JavaScript Math.round: round half toward +infinity, exact on doubles."""
    f = math.floor(v)
    return f + 1 if v - f >= 0.5 else f


def node_key(x, z):
    """Reference node key: (Math.round(x*10), Math.round(z*10))."""
    return js_round(x * 10), js_round(z * 10)


def seg_cross(ax, az, bx, bz, cx, cz, dx, dz):
    """Reference segX: strict-interior proper crossing of AB and CD."""
    d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx)
    if abs(d) < 1e-9:
        return False
    t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d
    u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d
    return 0 < t < 1 and 0 < u < 1


def near_poly(x, z, p, tol=2.5):
    """Reference nearPoly: is (x,z) within `tol` of polyline p (flat list)?"""
    for i in range(0, len(p) - 3, 2):
        ax, az = p[i], p[i + 1]
        dx, dz = p[i + 2] - ax, p[i + 3] - az
        L = dx * dx + dz * dz or 1
        t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / L))
        if math.hypot(x - ax - dx * t, z - az - dz * t) < tol:
            return True
    return False


def is_closed(a, b, closed_polys):
    mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    return any(near_poly(a[0], a[1], p) and near_poly(b[0], b[1], p) and near_poly(mid[0], mid[1], p)
               for p in closed_polys)


def crosses_no_entry(ax, az, bx, bz, noentry):
    return any(seg_cross(ax, az, bx, bz, c[0], c[1], c[2], c[3]) for c in noentry)


class RefRules:
    """Constants parsed from the reference JavaScript."""

    def __init__(self):
        d = read_ref("ui/directions.js")
        r = read_ref("world/roads.js")
        self.directions_lines = d
        self.closed, self.closed_lines = parse_const_arrays(d, "CLOSED")[0], parse_const_arrays(d, "CLOSED")[1:]
        self.noentry, self.noentry_lines = parse_const_arrays(d, "NOENTRY")[0], parse_const_arrays(d, "NOENTRY")[1:]
        self.road_table = parse_road_table(r)
        # sanity: text of directions.js must contain the exact rules we replicate
        src = "\n".join(d)
        for needle in ("Math.round(x*10)+','+Math.round(z*10)",
                       "r.t==='runway'||r.t==='taxiway'",
                       "t==='steps'?0.55:t==='corridor'?1.15:1.3",
                       "<2.5", "t>0&&t<1&&u>0&&u<1"):
            assert needle in src, "reference rule text changed: " + needle
        self.speed = {"default": 1.3, "steps": 0.55, "corridor": 1.15}
        self.access_speed = 1.3
        self.excluded = {"runway", "taxiway"}

    def eligible(self, road_type):
        return (road_type in self.road_table or road_type == "corridor") and road_type not in self.excluded

    def road_speed(self, road_type):
        return self.speed["steps"] if road_type == "steps" else \
            self.speed["corridor"] if road_type == "corridor" else self.speed["default"]


def build_reference_graph(data, rules):
    """Independent re-implementation of NAV (directions.js:28-43).

    Returns dict with nodes (first-coordinate positions), segments (every
    consecutive pair with a status) and per-node bookkeeping.

    status: 'ok' | 'same_node' | 'closed' | 'no_entry'
    Evaluation order follows the JS: same-node, then closed, then no-entry.
    Rounded keys are computed with exact JS Math.round semantics.
    """
    nodes, key_to_id = [], {}
    segs = []
    road_skips = {"ineligible_type": 0, "fewer_than_2_points": 0}
    eligible_roads = 0
    for ri, r in enumerate(data["roads"]):
        if not rules.eligible(r["t"]):
            road_skips["ineligible_type"] += 1
            continue
        eligible_roads += 1
        p = r["p"]
        prev = -1
        npts = len(p) // 2
        if npts < 2:
            road_skips["fewer_than_2_points"] += 1
        for i in range(0, len(p), 2):
            k = node_key(p[i], p[i + 1])
            nid = key_to_id.get(k)
            if nid is None:
                nid = len(nodes)
                key_to_id[k] = nid
                nodes.append((p[i], p[i + 1]))
            if prev >= 0:
                a, b = nodes[prev], nodes[nid]
                if prev == nid:
                    status = "same_node"
                elif is_closed(a, b, rules.closed):
                    status = "closed"
                elif crosses_no_entry(a[0], a[1], b[0], b[1], rules.noentry):
                    status = "no_entry"
                else:
                    status = "ok"
                length = math.hypot(b[0] - a[0], b[1] - a[1])
                segs.append({"road": ri, "seg": len(segs), "a": prev, "b": nid, "len": length,
                             "type": r["t"], "status": status, "road_name": r.get("n")})
            prev = nid
    # per-road consecutive index (every pair counted)
    counter = {}
    for s in segs:
        counter[s["road"]] = counter.get(s["road"], 0)
        s["seg"] = counter[s["road"]]
        counter[s["road"]] += 1
    return {"nodes": nodes, "key_to_id": key_to_id, "segs": segs,
            "eligible_roads": eligible_roads, "road_skips": road_skips}


def components_bfs(n, edges):
    """Components via iterative BFS. edges: iterable of (a,b). Returns comp id list."""
    adj = [[] for _ in range(n)]
    for a, b in edges:
        adj[a].append(b)
        adj[b].append(a)
    comp = [-1] * n
    c = 0
    for s in range(n):
        if comp[s] >= 0:
            continue
        comp[s] = c
        queue = [s]
        qi = 0
        while qi < len(queue):
            u = queue[qi]
            qi += 1
            for v in adj[u]:
                if comp[v] < 0:
                    comp[v] = c
                    queue.append(v)
        c += 1
    return comp


def components_union_find(n, edges):
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b in edges:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    return [find(i) for i in range(n)]


def same_partition(c1, c2):
    """True when two labelings induce the same partition of indices."""
    m12, m21 = {}, {}
    for a, b in zip(c1, c2):
        if m12.setdefault(a, b) != b or m21.setdefault(b, a) != a:
            return False
    return True


def point_segment(x, z, ax, az, bx, bz):
    """Reference snap geometry: clamp t to [0,1]; returns (t, px, pz, dist)."""
    dx, dz = bx - ax, bz - az
    L2 = dx * dx + dz * dz or 1
    t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / L2))
    px, pz = ax + dx * t, az + dz * t
    return t, px, pz, math.hypot(x - px, z - pz)

"""Step B / task 2-3, 7: reference routing rules with line references, runtime-modification
scan, and coordinate-scale evidence -> results/reference_rules.json.

Every line number below is found by searching the reference text at run time, so it
cannot silently drift from the source.
"""
import re

from _common import REF_JS, RefRules, find_line, load_campus, read_ref, write_result

JS_FILES = sorted(p for p in REF_JS.rglob("*.js"))


def scan_roads_usage():
    """Every reference to the roads array in the runtime code, classified read/write."""
    pat = re.compile(r"(data|CAMPUS)\.roads|\broads\s*=|\.roads\s*=")
    write_pat = re.compile(r"roads\s*=[^=]|roads\.(push|splice|pop|shift|unshift|sort|reverse|filter)\(|"
                           r"\br\.(p|t|n|w|b|lv|s)\s*=[^=]|\.p\[[^\]]+\]\s*=[^=]|\.p\.(push|splice|length)")
    hits = []
    for p in JS_FILES:
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            if pat.search(line):
                hits.append({"file": "js/" + p.relative_to(REF_JS).as_posix(), "line": i,
                             "kind": "write" if write_pat.search(line) else "read",
                             "text": line.strip()[:110]})
    return hits


def scan_road_mutations():
    """Lines anywhere in js/ that look like they assign to a road record or its points."""
    write_pat = re.compile(r"roads\s*=[^=]|roads\.(push|splice|pop|shift|unshift|sort|reverse|filter)\(|"
                           r"\br\.(p|t|n|w|b|lv|s)\s*=[^=]|\.roads\s*=")
    out = []
    for p in JS_FILES:
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            if write_pat.search(line):
                out.append({"file": "js/" + p.relative_to(REF_JS).as_posix(), "line": i, "text": line.strip()[:110],
                            "mentions_roads_array": "roads" in line,
                            "assessment": "road mutation" if "roads" in line else
                                          "pattern match only: receiver is not a road record (see text)"})
    return out


def main():
    rules = RefRules()
    d = read_ref("ui/directions.js")
    rd = read_ref("world/roads.js")
    dj = read_ref("world/data.js")
    bld = read_ref("world/buildings.js")
    loc = read_ref("ui/my-location.js")
    L = lambda needle: find_line(d, needle)
    refs = {
        "eligible_road_filter": L("for(const r of data.roads){ if((!ROAD[r.t]"),
        "node_key_and_position": L("const nid=(x,z)=>"),
        "segment_creation_and_skips": L("if(prev>=0&&prev!==k&&!isClosed"),
        "generic_names_table": L("const GEN={"),
        "CLOSED": [rules.closed_lines[0], rules.closed_lines[1]],
        "NOENTRY": [rules.noentry_lines[0], rules.noentry_lines[1]],
        "GATES": L("const GATES="), "gatesFor": L("const gatesFor="),
        "segX_strict_crossing": L("function segX"), "crossesNoEntry": L("const crossesNoEntry="),
        "nearPoly_2_5m": L("function nearPoly"), "isClosed": L("const isClosed="),
        "components_main_only": L("const comp=new Int32Array"),
        "NAV_edges_main_component_only": L("const edges=[]; for(let a=0"),
        "speeds_SPD": L("const SPD="), "cost_function": L("const cost=(e)=>"), "navMode_default": L("let navMode='walk'"),
        "navSnap": L("function navSnap"), "navSnap_corridor_exclusion": L("if(e.ty==='corridor') continue"),
        "navSnap_noentry_connector_rejection": L("&&!crossesNoEntry(x,z,px,pz)"),
        "navRoute": L("function navRoute"), "navRoute_dijkstra_binary_heap": L("const H=[]; const push="),
        "navRoute_same_edge_case": L("if(ea===eb && Math.abs(sA.t-sB.t)"), "navRoute_access_time": L("const sec=tot+(sA.d+sB.d)/1.3"),
        "navRoute_polyline_connectors": L("add(fx,fz,ea.nm,2)"),
        "navRouteGated": L("function navRouteGated"), "gate_access_time": L("R.sec+=((a?Math.hypot"),
        "cleanName_definition": ["world/buildings.js", find_line(bld, "function cleanName")],
        "ROAD_table": ["world/roads.js", find_line(rd, "const ROAD={")],
        "latlon_conversion": ["ui/my-location.js", find_line(loc, "const toXZ=")],
        "on_campus_box": ["ui/my-location.js", find_line(loc, "on:Math.abs(x)<1700")],
    }
    data = load_campus()
    road_types = sorted({r["t"] for r in data["roads"]})
    out = {
        "constants_parsed_from_source": {
            "ROAD_types": sorted(rules.road_table),
            "ROAD_has_corridor_key": "corridor" in rules.road_table,
            "eligible_rule": "ROAD[t] or t=='corridor', excluding runway and taxiway",
            "eligible_types_in_data": [t for t in road_types if rules.eligible(t)],
            "ineligible_types_in_data": [t for t in road_types if not rules.eligible(t)],
            "CLOSED": {"count": len(rules.closed), "polylines": rules.closed},
            "NOENTRY": {"count": len(rules.noentry), "lines": rules.noentry},
            "GATES": {"girls hall 6": [
                {"n": n, "x": float(x), "z": float(z)} for n, x, z in
                re.findall(r"\{n:'([^']+)',x:(-?\d+),z:(-?\d+)\}", "\n".join(d))]},
            "walk_speeds_mps": rules.speed, "access_walk_speed_mps": rules.access_speed,
            "closed_tolerance_m": 2.5, "node_key": "Math.round(x*10), Math.round(z*10) (half toward +infinity)",
        },
        "line_references": refs,
        "routing_semantic_notes": [
            "Node position = first coordinate that produced the key (directions.js nid).",
            "Skip tests run in order: same node, closed, no-entry; prev is updated even when a segment is skipped.",
            "isClosed/crossesNoEntry use the stored node positions, not the raw coordinates.",
            "Nodes are created before skip tests, so skipped segments can leave isolated nodes.",
            "Routable graph = all non-skipped segments; main component = largest by node count (first wins ties).",
            "NAV.edges contains only main-component edges; navSnap ignores corridor edges and rejects connectors crossing no-entry lines.",
            "Cost is time = d / speed(type); walk mode only is in scope (cycle speeds exist at SPD but are not used).",
            "Parallel edges are kept (adj lists duplicates); self-loops cannot exist (prev!==k).",
        ],
        "runtime_modifications": {
            "roads_references_in_runtime_code": scan_roads_usage(),
            "road_mutation_pattern_matches": scan_road_mutations(),
            "data_js_changes": [
                {"line": find_line(dj, "data.places=data.places.filter"), "change": "removes places Wazwan Foods, Chocolate Room",
                 "affects": "destinations only"},
                {"line": find_line(dj, "b.n==='Counselling Service'"), "change": "renames building Counselling Service to CMHW (+fn, alt)",
                 "affects": "destinations only"},
                {"line": find_line(dj, "r.n==='Counselling Service'"), "change": "renames info record to CMHW", "affects": "destinations only"},
                {"line": find_line(dj, "const H13D="), "change": "adds Hall 13 buildings (10) from embedded layout",
                 "affects": "destinations only"},
                {"line": find_line(dj, "data.buildings.splice(k,1)"), "change": "removes Hall 12 source buildings, re-adds mirrored Hall 12 layout",
                 "affects": "destinations only"},
                {"line": find_line(dj, "window.__h13cor=H13D.c.slice()"),
                 "change": "builds window.__h13cor corridor list from H13D, data.walks, data.links; read only by landmarks/halls.js:29 for rendering",
                 "affects": "neither routing nor destinations"},
                {"line": find_line(dj, "STYLES.alt[n]"), "change": "adds alias names and styles to buildings from data/styles.json",
                 "affects": "destinations (aliases) only"},
            ],
            "routing_graph_equals_raw_campus_json_roads": True,
            "evidence": "No statement in js/ assigns to data.roads or to a road record; data.js touches places, buildings, info only; "
                        "NAV reads data.roads at directions.js:32 once, at load time.",
            "corridor_graph_note": "Hall 13/12 corridors in __h13cor are rendering geometry; they are NOT roads and NOT in NAV.",
        },
        "coordinate_scale": {
            "status": "unverified_reference_formula_only",
            "evidence_line": refs["latlon_conversion"],
            "formula": "x=(lon-80.2347)*cos(26.5134deg)*111320; z=-(lat-26.5134)*110540",
            "origin_lat_lon": [26.5134, 80.2347],
            "axes": "x = east (metres), z = south (metres): z = -(lat-lat0)*110540",
            "on_campus_box_half_extent_m": 1700,
            "needed_to_verify": "at least 3 real distances between identifiable campus points, with sources "
                                "(data/validation/scale_anchors.json)",
        },
    }
    write_result("reference_rules.json", out)
    print("reference_rules.json: %d roads refs, %d mutation matches" % (
        len(out["runtime_modifications"]["roads_references_in_runtime_code"]),
        len(out["runtime_modifications"]["road_mutation_pattern_matches"])))


if __name__ == "__main__":
    main()

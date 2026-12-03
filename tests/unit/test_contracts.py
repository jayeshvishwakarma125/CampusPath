"""Step C contract tests (standard library only).

Run:  python -m unittest discover -s tests -p "test_*.py" -v
"""
import json
import math
import re
import shutil
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
CONTRACTS = ROOT / "contracts"
SCHEMAS = CONTRACTS / "schemas"
FIX = ROOT / "tests" / "fixtures" / "contracts"
sys.path.insert(0, str(CONTRACTS))

import validator  # noqa: E402
import render_field_tables  # noqa: E402

SPEED = {"steps": 0.55, "corridor": 1.15}
ACCESS_SPEED = 1.3
TOL = 1e-3
REASONS = {  # invalid-fixture reason -> substring the error must contain
    "missing_required": "missing required property",
    "null_routable_component_id": "routable_component_id: expected type string, got null",
    "bad_id_pattern": "does not match pattern",
    "wrong_type": "expected type",
    "single_routable_component_id": "unexpected property 'routable_component_id'",
    "status_too_far": "'too_far' not in enum",
    "extra_property": "unexpected property",
    "bad_enum": "not in enum",
    "old_warning_name": "'closer_edge_in_isolated_component' not in enum",
    "both_endpoint_forms": "no oneOf branch matched",
    "bad_time_basis": "expected constant 'reference_walk_speeds_unmeasured'",
    "wrong_shape": "no oneOf branch matched",
}
REQUIRED_INVALID = {"missing_required", "wrong_type", "bad_id_pattern", "single_routable_component_id",
                    "null_routable_component_id", "status_too_far", "extra_property", "bad_enum"}
SCHEMA_NAMES = ["node", "edge", "location", "default_blocked_edges", "graph_statistics", "preprocessing_report",
                "route_request", "route_response", "algorithm_event", "api_envelope"]


def load(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def schema_for(fixture_stem):
    return "api_envelope" if fixture_stem == "api_envelope_success" else fixture_stem.split("__")[0]


def walk(node, visit):
    """Visit every subschema reachable through the supported keywords."""
    visit(node)
    for key in ("properties", "$defs"):
        for sub in node.get(key, {}).values():
            walk(sub, visit)
    for key in ("items", "additionalProperties"):
        if isinstance(node.get(key), dict):
            walk(node[key], visit)
    for key in ("prefixItems", "oneOf"):
        for sub in node.get(key, []):
            walk(sub, visit)


def resolve(ref, current):
    file_part, _, frag = ref.partition("#")
    doc = load(SCHEMAS / (file_part or current))
    for tok in [t for t in frag.split("/") if t]:
        doc = doc[tok]
    return doc


class SchemaWellFormed(unittest.TestCase):
    def test_all_contract_files_exist(self):
        for n in SCHEMA_NAMES + ["common"]:
            self.assertTrue((SCHEMAS / (n + ".schema.json")).is_file(), n)

    def test_only_supported_keywords_refs_resolve_descriptions_present(self):
        allowed = validator.SUPPORTED | validator.ANNOTATIONS
        for path in sorted(SCHEMAS.glob("*.schema.json")):
            doc = load(path)
            self.assertEqual(doc.get("$schema"), "https://json-schema.org/draft/2020-12/schema", path.name)

            def visit(s, name=path.name):
                self.assertTrue(set(s) <= allowed, (name, set(s) - allowed))
                if "$ref" in s:
                    resolve(s["$ref"], name)  # raises KeyError / FileNotFoundError if unresolved
                for prop, sub in s.get("properties", {}).items():
                    self.assertTrue(sub.get("description"), "%s: property %s lacks description" % (name, prop))
                if s.get("type") == "object" and "properties" in s:
                    self.assertIn("additionalProperties", s, name)

            walk(doc, visit)

    def test_contract_version_const(self):
        cv = load(SCHEMAS / "common.schema.json")["$defs"]["contract_version"]
        self.assertEqual(cv["const"], "1.0.0")

    def test_edge_has_no_single_routable_component_id(self):
        edge = load(SCHEMAS / "edge.schema.json")["$defs"]["edge"]["properties"]
        self.assertNotIn("routable_component_id", edge)
        for f in ("structural_component_id", "from_routable_component_id", "to_routable_component_id",
                  "joins_routable_components"):
            self.assertIn(f, edge)
        node = load(SCHEMAS / "node.schema.json")["$defs"]["node"]
        self.assertEqual(set(node["required"]), set(node["properties"]))

    def test_forbidden_wording_absent(self):
        texts = [p.read_text(encoding="utf-8") for p in SCHEMAS.glob("*.json")]
        texts.append((CONTRACTS / "campuspath.d.ts").read_text(encoding="utf-8"))
        texts += [p.read_text(encoding="utf-8") for p in (FIX / "valid").glob("*.json")]
        for t in texts:
            self.assertNotIn("too_far", t)
            self.assertNotIn("isolated", t.lower())
        raw = (ROOT / "docs" / "contracts.md").read_text(encoding="utf-8")
        self.assertNotIn("isolated component", raw.lower())
        # deprecated identifiers as whole tokens (the error code SNAP_TOO_FAR is a different, current identifier)
        for ident in ("too_far", "unreachable_component"):
            self.assertIsNone(re.search(r"(?<![A-Za-z_])%s(?![A-Za-z_])" % ident, raw), ident)
        self.assertNotIn("isolated_component", raw)


class Validator(unittest.TestCase):
    def test_raises_on_unsupported_keyword(self):
        tmp = Path(tempfile.mkdtemp())
        old = validator.SCHEMA_DIR
        try:
            (tmp / "bad.schema.json").write_text('{"type": "array", "uniqueItems": true}', encoding="utf-8")
            validator.SCHEMA_DIR = tmp
            with self.assertRaises(ValueError):
                validator.validate([1, 2], "bad")
        finally:
            validator.SCHEMA_DIR = old
            shutil.rmtree(tmp)

    def test_basic_behaviour(self):
        self.assertTrue(validator.validate(["level", 2], "algorithm_event"))        # root is a list of events
        self.assertEqual(validator.validate([["level", 2]], "algorithm_event"), [])
        self.assertTrue(validator.validate([["level", True]], "algorithm_event"))   # bool is not an integer
        self.assertTrue(validator.validate([["level", -1]], "algorithm_event"))    # minimum 0


class Fixtures(unittest.TestCase):
    def test_every_schema_has_a_valid_fixture(self):
        stems = {p.stem for p in (FIX / "valid").glob("*.json")}
        self.assertTrue(set(SCHEMA_NAMES) <= stems, set(SCHEMA_NAMES) - stems)

    def test_valid_fixtures_validate(self):
        for p in sorted((FIX / "valid").glob("*.json")):
            self.assertEqual(validator.validate(load(p), schema_for(p.stem)), [], p.name)

    def test_invalid_fixtures_fail_for_intended_reason(self):
        seen = set()
        for p in sorted((FIX / "invalid").glob("*.json")):
            schema, _, reason = p.stem.partition("__")
            self.assertIn(reason, REASONS, p.name)
            errors = validator.validate(load(p), schema)
            self.assertTrue(errors, p.name + " unexpectedly valid")
            self.assertTrue(any(REASONS[reason] in e for e in errors), (p.name, errors))
            seen.add(reason)
        self.assertTrue(REQUIRED_INVALID <= seen, REQUIRED_INVALID - seen)


class TypeScriptTypes(unittest.TestCase):
    def test_interfaces_match_schemas(self):
        text = (CONTRACTS / "campuspath.d.ts").read_text(encoding="utf-8")
        blocks = re.findall(r"/\*\* @schema (\S+) \*/\nexport interface (\w+) \{\n(.*?)\n\}", text, re.S)
        self.assertTrue(blocks)
        covered = set()
        for pointer, name, body in blocks:
            file_name, _, frag = pointer.partition("#")
            schema = resolve("#" + frag if frag else "#", file_name) if frag else load(SCHEMAS / file_name)
            props = dict(re.findall(r"^  (\w+)(\??): ", body, re.M))
            self.assertEqual(set(props), set(schema["properties"]), name)
            req = set(schema.get("required", []))
            for p, q in props.items():
                self.assertEqual(q == "?", p not in req, "%s.%s optionality" % (name, p))
            covered.add(pointer)
        for path in SCHEMAS.glob("*.schema.json"):
            doc = load(path)
            for d, body in doc.get("$defs", {}).items():
                if body.get("type") == "object" and "properties" in body:
                    self.assertIn("%s#/$defs/%s" % (path.name, d), covered)
        self.assertNotIn("routable_component_id: ", re.search(r"export interface Edge \{(.*?)\n\}", text, re.S).group(1)
                         .replace("from_routable_component_id: ", "").replace("to_routable_component_id: ", ""))


class Docs(unittest.TestCase):
    def test_field_tables_current(self):
        text = (ROOT / "docs" / "contracts.md").read_text(encoding="utf-8")
        self.assertEqual(render_field_tables.updated_doc(text), text, "run python contracts/render_field_tables.py")

    def test_required_sections(self):
        text = (ROOT / "docs" / "contracts.md").read_text(encoding="utf-8")
        for needle in ("provisional until Step E + F acceptance", "Deviations from the plan", "| `INTERNAL` | 500 |",
                       "| `UNKNOWN_LOCATION` | 404 |", "A snap never proves a valid entrance connection"):
            self.assertIn(needle, text)


class MiniGraphConsistency(unittest.TestCase):
    """Rules 6a-6h on the valid fixtures."""

    @classmethod
    def setUpClass(cls):
        v = FIX / "valid"
        cls.nodes = load(v / "node.json")["nodes"]
        cls.edges = load(v / "edge.json")["edges"]
        cls.locs = load(v / "location.json")["locations"]
        cls.blocked = load(v / "default_blocked_edges.json")
        cls.stats = load(v / "graph_statistics.json")
        cls.report = load(v / "preprocessing_report.json")
        cls.req = load(v / "route_request.json")
        cls.resp = load(v / "route_response.json")
        cls.events = load(v / "algorithm_event.json")
        cls.err = load(v / "api_envelope.json")
        cls.N = {n["id"]: n for n in cls.nodes}
        cls.E = {e["id"]: e for e in cls.edges}

    def speed(self, t):
        return SPEED.get(t, 1.3)

    # 6a
    def test_ids_lengths_times(self):
        for n in self.nodes:
            self.assertEqual(n["id"], "n_%d_%d" % (math.floor(n["x"] * 10 + 0.5), math.floor(n["z"] * 10 + 0.5)))
        for e in self.edges:
            self.assertRegex(e["id"], r"^e_\d+_\d+$")
            self.assertEqual(e["id"], "e_%d_%d" % (e["source"]["road_index"], e["source"]["seg_index"]))
            a, b = self.N[e["from"]], self.N[e["to"]]
            self.assertAlmostEqual(e["length_m"], round(math.hypot(b["x"] - a["x"], b["z"] - a["z"]), 3), delta=TOL)
            self.assertAlmostEqual(e["walk_time_s"], round(e["length_m"] / self.speed(e["road_type"]), 3), delta=TOL)
            self.assertEqual(e["is_steps"], e["road_type"] == "steps")
            self.assertEqual(e["is_corridor"], e["road_type"] == "corridor")
            self.assertEqual(e["snappable"], e["road_type"] != "corridor")

    # 6b
    def test_degrees(self):
        ds, dr = Counter(), Counter()
        for e in self.edges:
            for n in (e["from"], e["to"]):
                ds[n] += 1
                if not e["default_blocked"]:
                    dr[n] += 1
        for n in self.nodes:
            self.assertEqual(n["degree_structural"], ds[n["id"]], n["id"])
            self.assertEqual(n["degree_routable"], dr[n["id"]], n["id"])

    # 6c
    def test_routable_singleton(self):
        rc_count = Counter(n["routable_component_id"] for n in self.nodes)
        singles = [n for n in self.nodes if n["degree_routable"] == 0 and n["degree_structural"] > 0]
        self.assertTrue(singles)
        for n in singles:
            self.assertEqual(rc_count[n["routable_component_id"]], 1)
            inc = [e for e in self.edges if n["id"] in (e["from"], e["to"])]
            self.assertTrue(inc and all(e["default_blocked"] for e in inc))

    # 6d
    def test_edge_component_fields_and_blocking(self):
        joins = 0
        for e in self.edges:
            a, b = self.N[e["from"]], self.N[e["to"]]
            self.assertEqual(e["structural_component_id"], a["structural_component_id"])
            self.assertEqual(e["structural_component_id"], b["structural_component_id"])
            self.assertEqual(e["from_routable_component_id"], a["routable_component_id"])
            self.assertEqual(e["to_routable_component_id"], b["routable_component_id"])
            self.assertEqual(e["joins_routable_components"], a["routable_component_id"] != b["routable_component_id"])
            if not e["default_blocked"]:
                self.assertEqual(e["from_routable_component_id"], e["to_routable_component_id"])
                self.assertFalse(e["joins_routable_components"])
                self.assertIsNone(e["blocked_reason"])
            else:
                self.assertIsNotNone(e["blocked_reason"])
                joins += e["joins_routable_components"]
        self.assertGreaterEqual(joins, 1)
        rules = {r["id"]: r for r in self.blocked["rules"]}
        for r in rules.values():
            self.assertEqual(r["id"], "%s_%d" % (r["type"], r["index"]))
        listed = {b["edge_id"]: b for b in self.blocked["blocked_edges"]}
        self.assertEqual(set(listed), {e["id"] for e in self.edges if e["default_blocked"]})
        for eid, b in listed.items():
            self.assertEqual(b["blocked_reason"], self.E[eid]["blocked_reason"])
            self.assertIn(b["blocked_reason"]["rule"], rules)
        per_rule = Counter(b["blocked_reason"]["rule"] for b in listed.values())
        for rid, r in rules.items():
            self.assertEqual(r["edge_count"], per_rule[rid], rid)

    def test_rules_copied_verbatim_from_reference(self):
        ref = ROOT / "reference" / "iitk-3d-map-main" / "js" / "ui" / "directions.js"
        if not ref.is_file():
            self.skipTest("reference/ copy not present")
        lines = ref.read_text(encoding="utf-8").splitlines()
        entries = {}
        for const, prefix in (("CLOSED", "closed"), ("NOENTRY", "noentry")):
            start = next(i for i, l in enumerate(lines) if l.startswith("const %s=[" % const))
            k = 0
            for l in lines[start + 1:]:
                if l.strip().startswith("];"):
                    break
                code, _, comment = l.partition("//")
                nums = [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", code)]
                entries["%s_%d" % (prefix, k)] = (nums, comment.strip())
                k += 1
        for r in self.blocked["rules"]:
            nums, comment = entries[r["id"]]
            self.assertEqual([float(v) for v in r["polyline"]], nums, r["id"])
            self.assertEqual(r["description"], comment, r["id"])

    @staticmethod
    def components(nodes, edges, prefix):
        adj = {n["id"]: [] for n in nodes}
        for e in edges:
            adj[e["from"]].append(e["to"])
            adj[e["to"]].append(e["from"])
        seen, groups = set(), []
        for n in sorted(adj):
            if n in seen:
                continue
            seen.add(n)
            queue, g = [n], []
            while queue:
                u = queue.pop()
                g.append(u)
                for v in adj[u]:
                    if v not in seen:
                        seen.add(v)
                        queue.append(v)
            groups.append(g)
        groups.sort(key=lambda g: (-len(g), min(g)))
        return {u: "%s%d" % (prefix, i) for i, g in enumerate(groups) for u in g}, groups

    # 6e
    def test_graph_statistics_describe_the_mini_graph(self):
        unb = [e for e in self.edges if not e["default_blocked"]]
        for prefix, use, table, field in (("sc", self.edges, "structural_components", "structural_component_id"),
                                          ("rc", unb, "routable_components", "routable_component_id")):
            comp, groups = self.components(self.nodes, use, prefix)
            for n in self.nodes:
                self.assertEqual(n[field], comp[n["id"]], (field, n["id"]))
            rows = self.stats[table]["rows"]
            self.assertEqual(self.stats[table]["count"], len(groups))
            for i, g in enumerate(groups):
                cid = "%s%d" % (prefix, i)
                es = [e for e in use if comp[e["from"]] == cid]
                xs = [self.N[u]["x"] for u in g]
                zs = [self.N[u]["z"] for u in g]
                self.assertEqual(rows[i], {"id": cid, "node_count": len(g), "edge_count": len(es),
                                           "total_length_m": round(sum(e["length_m"] for e in es), 3),
                                           "bbox": [min(xs), min(zs), max(xs), max(zs)], "is_main": i == 0})
        rc_rows = self.stats["routable_components"]["rows"]
        self.assertEqual(rc_rows[0]["node_count"], max(r["node_count"] for r in rc_rows))
        c = self.stats["counts"]
        self.assertEqual((c["nodes"], c["edges"], c["edges_routable"], c["edges_default_blocked"], c["locations"]),
                         (len(self.nodes), len(self.edges), len(unb), len(self.edges) - len(unb), len(self.locs)))
        dbe = self.stats["default_block_effect"]
        blocked = [e for e in self.edges if e["default_blocked"]]
        self.assertEqual(dbe["structural_component_count"], self.stats["structural_components"]["count"])
        self.assertEqual(dbe["routable_component_count"], self.stats["routable_components"]["count"])
        self.assertEqual(dbe["blocked_edges_total"], len(blocked))
        self.assertEqual(dbe["blocked_edges_joining_routable_components"], sum(e["joins_routable_components"] for e in blocked))
        self.assertAlmostEqual(dbe["blocked_length_in_main_structural_m"],
                               sum(e["length_m"] for e in blocked if e["structural_component_id"] == "sc0"), delta=TOL)
        sc0 = self.stats["structural_components"]["rows"][0]["total_length_m"]
        self.assertAlmostEqual(dbe["main_structural_minus_routable_length_m"], sc0 - rc_rows[0]["total_length_m"], delta=TOL)
        for kind, field in (("structural", "degree_structural"), ("routable", "degree_routable")):
            self.assertEqual(self.stats["degree_distribution"][kind],
                             {str(k): v for k, v in Counter(n[field] for n in self.nodes).items()})
        L = self.stats["locations"]
        self.assertEqual(L["by_kind"], dict(Counter(l["kind"] for l in self.locs)))
        self.assertEqual(L["by_category"], dict(Counter(l["category"] for l in self.locs)))
        self.assertEqual(L["by_snap_status"], dict(Counter(l["snap"]["status"] for l in self.locs)))
        lens = sorted(e["length_m"] for e in unb)
        self.assertAlmostEqual(self.stats["lengths_m"]["total_routable"], sum(lens), delta=TOL)
        self.assertAlmostEqual(self.stats["lengths_m"]["total_structural"], sum(e["length_m"] for e in self.edges), delta=TOL)
        self.assertEqual(self.stats["lengths_m"]["longest_routable_edge"], lens[-1])

    def check_snap(self, s, query):
        e = self.E[s["edge_id"]]
        a, b = self.N[e["from"]], self.N[e["to"]]
        self.assertTrue(0 <= s["t"] <= 1)
        self.assertAlmostEqual(s["point"][0], a["x"] + (b["x"] - a["x"]) * s["t"], delta=TOL)
        self.assertAlmostEqual(s["point"][1], a["z"] + (b["z"] - a["z"]) * s["t"], delta=TOL)
        self.assertAlmostEqual(s["distance_m"], math.dist(query, s["point"]), delta=TOL)
        self.assertFalse(e["default_blocked"])
        self.assertTrue(e["snappable"])
        self.assertEqual(s["routable_component_id"], e["from_routable_component_id"])
        self.assertEqual(s["status"] == "non_main_routable_component", s["routable_component_id"] != "rc0")
        threshold = self.report["config"]["snap_review_threshold_m"]
        self.assertEqual("far_from_network" in s["warnings"], s["distance_m"] > threshold)

    # 6f
    def test_location_snaps(self):
        self.assertTrue(any("far_from_network" in l["snap"]["warnings"] for l in self.locs))
        self.assertTrue(any(l["snap"]["status"] == "non_main_routable_component" for l in self.locs))
        for l in self.locs:
            self.assertEqual(len(l["entrance_snaps"]), len(l["entrances"]))
            if l["entrances"]:
                for ent, s in zip(l["entrances"], l["entrance_snaps"]):
                    self.assertEqual(s["method"], "entrance_nearest_edge")
                    self.check_snap(s, ent["point"])
                best = min(l["entrance_snaps"], key=lambda s: s["distance_m"])
                for k in ("edge_id", "t", "point", "distance_m"):
                    self.assertEqual(l["snap"][k], best[k])
                self.assertFalse(l["snap"]["provisional"])
                self.assertEqual("multiple_entrances" in l["snap"]["warnings"], len(l["entrances"]) > 1)
                self.check_snap(l["snap"], l["entrances"][l["entrance_snaps"].index(best)]["point"])
            else:
                self.assertEqual(l["snap"]["method"], "anchor_nearest_edge")
                self.assertTrue(l["snap"]["provisional"])
                self.check_snap(l["snap"], l["anchor"])
        far = {f["location_id"] for f in self.report["locations_far_from_network"]}
        self.assertEqual(far, {l["id"] for l in self.locs if "far_from_network" in l["snap"]["warnings"]})
        self.assertEqual(set(self.report["locations_non_main_routable_component"]),
                         {l["id"] for l in self.locs if l["snap"]["status"] == "non_main_routable_component"})
        self.assertEqual(set(self.report["blocked_rules_matching_nothing"]),
                         {r["id"] for r in self.blocked["rules"] if r["edge_count"] == 0})

    # 6g
    def test_route_response(self):
        self.assertEqual(self.resp["request_echo"], self.req)
        r = self.resp["route"]
        self.assertEqual([s["edge_id"] for s in r["segments"]], r["edge_ids"])
        for eid in r["edge_ids"]:
            e = self.E[eid]
            self.assertFalse(e["default_blocked"])
            self.assertEqual(e["from_routable_component_id"], "rc0")
        locs = {l["id"]: l for l in self.locs}
        for side, seg in (("from", r["segments"][0]), ("to", r["segments"][-1])):
            ep, loc_id = r[side], self.req[side]["location_id"]
            snap = locs[loc_id]["snap"]
            self.assertEqual(ep["location_id"], loc_id)
            self.assertEqual((ep["edge_id"], ep["t"], ep["snap_point"], ep["access_distance_m"]),
                             (snap["edge_id"], snap["t"], snap["point"], snap["distance_m"]))
            self.assertEqual(seg["edge_id"], ep["edge_id"])
            self.assertAlmostEqual(seg["t_start" if side == "from" else "t_end"], ep["t"], delta=1e-9)
        self.assertEqual(r["geometry"][0], r["from"]["snap_point"])
        self.assertEqual(r["geometry"][-1], r["to"]["snap_point"])
        for i, nid in enumerate(r["node_ids"]):  # node between consecutive segments
            e1, e2 = self.E[r["segments"][i]["edge_id"]], self.E[r["segments"][i + 1]["edge_id"]]
            self.assertIn(nid, {e1["from"], e1["to"]} & {e2["from"], e2["to"]})
            self.assertEqual(r["geometry"][i + 1], [self.N[nid]["x"], self.N[nid]["z"]])
        self.assertEqual(len(r["geometry"]), len(r["node_ids"]) + 2)
        for s in r["segments"]:
            e = self.E[s["edge_id"]]
            self.assertAlmostEqual(s["length_m"], abs(s["t_end"] - s["t_start"]) * e["length_m"], delta=TOL)
            self.assertAlmostEqual(s["walk_time_s"], s["length_m"] / self.speed(e["road_type"]), delta=TOL)
        self.assertAlmostEqual(r["network_distance_m"], sum(s["length_m"] for s in r["segments"]), delta=TOL)
        self.assertAlmostEqual(r["network_time_s"], sum(s["walk_time_s"] for s in r["segments"]), delta=TOL)
        self.assertAlmostEqual(r["access_distance_m"], r["from"]["access_distance_m"] + r["to"]["access_distance_m"], delta=TOL)
        self.assertAlmostEqual(r["access_time_s"], r["access_distance_m"] / ACCESS_SPEED, delta=TOL)
        self.assertAlmostEqual(r["total_distance_m"], r["network_distance_m"] + r["access_distance_m"], delta=TOL)
        self.assertAlmostEqual(r["total_time_s"], r["network_time_s"] + r["access_time_s"], delta=TOL)
        self.assertEqual(r["cost_model"], self.req["cost_model"])
        self.assertEqual(r["cost_value"], r["network_time_s"] if r["cost_model"] == "time" else r["network_distance_m"])
        ev, st = self.resp["events"], self.resp["stats"]
        mx = self.req["options"]["trace"]["max_events"]
        self.assertLessEqual(len(ev), mx)
        if st["events_truncated"]:
            self.assertEqual(len(ev), mx)
        self.assertLessEqual(sum(1 for x in ev if x[0] == "push"), st["heap_pushes"])
        for x in ev:
            for v in x[1:]:
                if isinstance(v, str) and v.startswith("n_"):
                    self.assertIn(v, self.N)
                if isinstance(v, str) and v.startswith("e_"):
                    self.assertIn(v, self.E)

    # 6h
    def test_error_envelope_and_event_samples(self):
        self.assertFalse(self.err["ok"])
        self.assertIn("code", self.err["error"])
        codes = {"push", "pop", "examine", "relax", "settle", "reach", "path", "level", "comp", "bridge"}
        self.assertEqual({e[0] for e in self.events}, codes)
        for e in self.events:
            for v in e[1:]:
                if isinstance(v, str) and v.startswith("n_"):
                    self.assertIn(v, self.N)
                if isinstance(v, str) and v.startswith("e_"):
                    self.assertIn(v, self.E)


if __name__ == "__main__":
    unittest.main()

"""Session 1 / M1: oracle and geographical preprocessing.

Run:  python -m unittest discover -s tests -p "test_*.py" -v
"""
import hashlib
import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "preprocessing"))
sys.path.insert(0, str(ROOT / "contracts"))
from campuspath_prep import graph as G  # noqa: E402
from campuspath_prep.io_utils import load_config  # noqa: E402
from campuspath_prep.snapping import SnapIndex  # noqa: E402
from _common import RefRules, js_round  # noqa: E402
import validator  # noqa: E402

ORACLE = ROOT / "tests" / "oracle" / "reference_oracle.cjs"
PROCESSED = ROOT / "data" / "processed"
REF = ROOT / "reference" / "iitk-3d-map-main"
NODE = shutil.which("node")
ENV = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")


def load(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def tree_hash(base):
    h = hashlib.sha256()
    for p in sorted(base.rglob("*")):
        if p.is_file():
            h.update(p.relative_to(base).as_posix().encode())
            h.update(hashlib.sha256(p.read_bytes()).digest())
    return h.hexdigest()


def node_cmd(*args):
    return subprocess.run([NODE, str(ORACLE), *args], capture_output=True, text=True, cwd=str(ROOT))


@unittest.skipUnless(NODE and REF.is_dir(), "Node.js or reference/ copy not available")
class Oracle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.before = tree_hash(REF)
        cls.g1 = node_cmd("graph")
        cls.g2 = node_cmd("graph")
        cls.graph = json.loads(cls.g1.stdout)

    def test_graph_runs_and_is_deterministic(self):
        self.assertEqual(self.g1.returncode, 0, self.g1.stderr)
        self.assertEqual(self.g1.stdout, self.g2.stdout)

    def test_fixture_file_reproducible(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            r = node_cmd("fixtures", "--out", str(tmp / "f.json"))
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual((tmp / "f.json").read_bytes(),
                             (ROOT / "tests" / "fixtures" / "oracle_expected_routes.json").read_bytes())
        finally:
            shutil.rmtree(tmp)

    def test_fixture_counts(self):
        f = load(ROOT / "tests" / "fixtures" / "oracle_expected_routes.json")
        kinds = Counter(q["kind"] for q in f["queries"])
        self.assertEqual(kinds, {"node_pair": 200, "point_pair": 30})
        self.assertFalse([r for r in f["results"] if "error" in r])

    def test_guard_rejects_modified_source(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            for rel in ("js/ui/directions.js", "js/world/roads.js", "js/world/buildings.js"):
                (tmp / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(REF / rel, tmp / rel)
            p = tmp / "js/ui/directions.js"
            p.write_text(p.read_text(encoding="utf-8").replace("<2.5", "<3.5"), encoding="utf-8")
            code = ("const o=require(%s);try{o.extractSources(%s);process.exit(0)}catch(e){console.log(e.message);process.exit(3)}"
                    % (json.dumps(str(ORACLE)), json.dumps(str(tmp))))
            r = subprocess.run([NODE, "-e", code], capture_output=True, text=True)
            self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
            self.assertIn("hash guard failed for routing", r.stdout)
        finally:
            shutil.rmtree(tmp)

    def test_reference_unchanged(self):
        self.assertEqual(tree_hash(REF), self.before)

    def test_key_rounding_matches_node(self):
        vals = [0.05, -0.05, 0.15, -0.15, 2.25, -2.25, 12.34, -24.45, 99.95, -99.95, 1234.5678, -0.0, 0.0]
        r = subprocess.run([NODE, "-e", "console.log(JSON.stringify(%s.map(v=>String(Math.round(v*10)))))" % json.dumps(vals)],
                           capture_output=True, text=True)
        self.assertEqual(json.loads(r.stdout), [str(js_round(v * 10)) for v in vals])

    def test_unblocked_rc0_equals_oracle_graph(self):
        nodes = {n["id"]: n for n in load(PROCESSED / "nodes.json")["nodes"]}
        edges = [e for e in load(PROCESSED / "edges.json")["edges"]
                 if not e["default_blocked"] and e["from_routable_component_id"] == "rc0"]
        rc0 = {i for i, n in nodes.items() if n["routable_component_id"] == "rc0"}
        self.assertEqual(rc0, set(self.graph["nodes"]))
        self.assertEqual(len(edges), self.graph["edge_count"])
        ours = Counter((min(e["from"], e["to"]), max(e["from"], e["to"]), e["road_type"]) for e in edges)
        ref = Counter((a, b, t) for a, b, _, t in self.graph["edges"])
        self.assertEqual(ours, ref)
        total = sum(math.hypot(nodes[e["to"]]["x"] - nodes[e["from"]]["x"], nodes[e["to"]]["z"] - nodes[e["from"]]["z"])
                    for e in edges)
        self.assertAlmostEqual(total / self.graph["total_length_m"], 1.0, delta=1e-6)

    def test_blocked_counts_equal_oracle_skips(self):
        edges = load(PROCESSED / "edges.json")["edges"]
        rules = Counter(e["blocked_reason"]["rule"].split("_")[0] for e in edges if e["default_blocked"])
        rep = load(PROCESSED / "preprocessing_report.json")
        self.assertEqual(rules["closed"], self.graph["skipped"]["closed"])
        self.assertEqual(rules["noentry"], self.graph["skipped"]["no_entry"])
        self.assertEqual(len(rep["skipped_segments"]), self.graph["skipped"]["same_node"])
        self.assertEqual(len(load(PROCESSED / "nodes.json")["nodes"]), self.graph["total_nodes_all_components"])


def synthetic(*roads):
    return {"roads": [{"t": t, "p": p, "s": "n"} for t, p in roads]}


class GraphRules(unittest.TestCase):
    cfg = load_config()

    def test_shared_vertex_makes_degree_4_junction(self):
        g = G.build(synthetic(("footway", [0, 0, 10, 0, 20, 0]), ("footway", [10, -10, 10, 0, 10, 10])), self.cfg)
        deg = {n["id"]: n["degree_structural"] for n in g["nodes"]}
        self.assertEqual(deg["n_100_0"], 4)

    def test_crossing_without_shared_vertex_is_not_a_junction(self):
        g = G.build(synthetic(("footway", [0, 0, 20, 0]), ("footway", [10, -10, 10, 10])), self.cfg)
        self.assertEqual(len(g["nodes"]), 4)
        self.assertNotIn("n_100_0", {n["id"] for n in g["nodes"]})

    def test_close_vertices_with_different_keys_not_merged(self):
        g = G.build(synthetic(("footway", [0, 0, 10, 0]), ("footway", [10.2, 0, 20, 0])), self.cfg)
        self.assertEqual(len(g["nodes"]), 4)
        self.assertEqual(len({n["structural_component_id"] for n in g["nodes"]}), 2)

    def test_parallel_edges_kept(self):
        g = G.build(synthetic(("footway", [0, 0, 10, 0]), ("path", [0, 0, 10, 0])), self.cfg)
        self.assertEqual(sorted(e["id"] for e in g["edges"]), ["e_0_0", "e_1_0"])
        self.assertEqual({n["degree_routable"] for n in g["nodes"]}, {2})

    def test_structural_vs_routable_with_blocked_joiner(self):
        # middle road lies on reference closed_1 ([-910,675,-744,673]) -> blocked; the first road is
        # horizontal so it stays off closed_0 (which runs north-south through x=-910)
        g = G.build(synthetic(("footway", [-990, 675, -910, 675]), ("service", [-910, 675, -827, 674, -744, 673]),
                              ("footway", [-744, 673, -744, 733])), self.cfg)
        nodes = {n["id"]: n for n in g["nodes"]}
        self.assertEqual({n["structural_component_id"] for n in nodes.values()}, {"sc0"})
        self.assertEqual(len({n["routable_component_id"] for n in nodes.values()}), 3)
        mid = nodes["n_-8270_6740"]
        self.assertEqual((mid["degree_routable"], mid["degree_structural"]), (0, 2))
        blocked = [e for e in g["edges"] if e["default_blocked"]]
        self.assertEqual({e["blocked_reason"]["rule"] for e in blocked}, {"closed_1"})
        self.assertTrue(all(e["joins_routable_components"] for e in blocked))
        for e in g["edges"]:
            if not e["default_blocked"]:
                self.assertEqual(e["from_routable_component_id"], e["to_routable_component_id"])

    def test_skipped_same_node_pair(self):
        g = G.build(synthetic(("footway", [0, 0, 0.01, 0, 10, 0])), self.cfg)
        self.assertEqual(g["skipped"], [{"edge_id": "e_0_0", "reason": "same_node"}])
        self.assertEqual([e["id"] for e in g["edges"]], ["e_0_1"])

    def test_config_matches_reference(self):
        G.check_reference_agreement(self.cfg, RefRules())   # raises SystemExit on disagreement


class ProcessedData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nodes = load(PROCESSED / "nodes.json")["nodes"]
        cls.edges = load(PROCESSED / "edges.json")["edges"]
        cls.locs = load(PROCESSED / "locations.json")["locations"]
        cls.N = {n["id"]: n for n in cls.nodes}
        cls.cfg = load_config()

    def test_all_outputs_validate(self):
        for name, schema in (("nodes", "node"), ("edges", "edge"), ("locations", "location"),
                             ("default_blocked_edges", "default_blocked_edges"),
                             ("graph_statistics", "graph_statistics"), ("preprocessing_report", "preprocessing_report")):
            self.assertEqual(validator.validate(load(PROCESSED / (name + ".json")), schema), [], name)

    def test_node_ids_and_edge_lengths(self):
        for n in self.nodes:
            self.assertEqual(n["id"], "n_%d_%d" % (js_round(n["x"] * 10), js_round(n["z"] * 10)))
        for e in self.edges:
            a, b = self.N[e["from"]], self.N[e["to"]]
            self.assertAlmostEqual(e["length_m"], math.hypot(b["x"] - a["x"], b["z"] - a["z"]), delta=6e-4)
            self.assertGreater(e["length_m"], 0)

    def test_no_text_artifacts(self):
        for p in PROCESSED.glob("*.json"):
            text = p.read_text(encoding="utf-8")
            self.assertNotIn("NaN", text)
            self.assertNotIn(str(ROOT), text)
            self.assertNotIn("\r", text)

    def test_location_ids_and_runtime_added(self):
        ids = [l["id"] for l in self.locs]
        self.assertEqual(len(ids), len(set(ids)))
        for l in self.locs:
            rec = l["source"]["record"]
            if rec["record_origin"] == "runtime_added":
                self.assertGreaterEqual(rec["record_index"], 613)
            elif rec["record_type"] == "building":
                self.assertLess(rec["record_index"], 613)

    def test_two_locations_share_a_non_main_component(self):
        rcs = Counter(l["snap"]["routable_component_id"] for l in self.locs
                      if l["snap"]["status"] == "non_main_routable_component")
        self.assertTrue(any(c >= 2 for c in rcs.values()), rcs)
        for l in self.locs:
            self.assertEqual(l["snap"]["status"] == "non_main_routable_component",
                             l["snap"]["routable_component_id"] not in ("rc0", None))

    def test_second_pipeline_run_byte_identical(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            r = subprocess.run([sys.executable, str(ROOT / "preprocessing" / "run_preprocessing.py"), "--out", str(tmp)],
                               capture_output=True, text=True, env=ENV)
            self.assertEqual(r.returncode, 0, r.stderr)
            for p in sorted(tmp.glob("*.json")):
                self.assertEqual(p.read_bytes(), (PROCESSED / p.name).read_bytes(), p.name)
            self.assertEqual(len(list(tmp.glob("*.json"))), 7)
        finally:
            shutil.rmtree(tmp)


class Snapping(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        nodes = load(PROCESSED / "nodes.json")["nodes"]
        edges = load(PROCESSED / "edges.json")["edges"]
        cls.index = SnapIndex(nodes, edges, RefRules().noentry, load_config()["snap_grid_cell_m"])
        cls.E = {e["id"]: e for e in edges}
        cls.N = {n["id"]: n for n in nodes}

    def test_grid_equals_brute_force_on_600_points(self):
        rnd = random.Random(7)
        for _ in range(600):
            x, z = rnd.uniform(-1800, 1800), rnd.uniform(-1800, 1800)
            self.assertEqual(self.index.snap(x, z), self.index.snap_brute_force(x, z), (x, z))

    def test_snap_geometry(self):
        rnd = random.Random(11)
        for _ in range(200):
            x, z = rnd.uniform(-1500, 1500), rnd.uniform(-1500, 1500)
            s = self.index.snap(x, z)
            e = self.E[s["edge_id"]]
            a, b = self.N[e["from"]], self.N[e["to"]]
            self.assertTrue(0 <= s["t"] <= 1)
            self.assertAlmostEqual(s["point"][0], a["x"] + (b["x"] - a["x"]) * s["t"], delta=2e-3)
            self.assertAlmostEqual(s["point"][1], a["z"] + (b["z"] - a["z"]) * s["t"], delta=2e-3)
            self.assertAlmostEqual(s["distance_m"], math.dist((x, z), s["point"]), delta=2e-3)
            self.assertFalse(e["default_blocked"])
            self.assertTrue(e["snappable"])

    def test_clamps_to_endpoint(self):
        e = next(e for e in self.E.values() if e["snappable"] and not e["default_blocked"])
        a, b = self.N[e["from"]], self.N[e["to"]]
        # far beyond the from-end along the edge direction
        x, z = a["x"] - (b["x"] - a["x"]) * 0.0001, a["z"] - (b["z"] - a["z"]) * 0.0001
        s = self.index.snap(x, z)
        self.assertTrue(0 <= s["t"] <= 1)

    def test_nearest_non_main_edge_is_selected_and_classified(self):
        nodes = [{"id": "n_0_0", "x": 0.0, "z": 0.0}, {"id": "n_1000_0", "x": 100.0, "z": 0.0},
                 {"id": "n_0_200", "x": 0.0, "z": 20.0}, {"id": "n_100_200", "x": 10.0, "z": 20.0}]
        mk = lambda i, a, b, rc: {"id": i, "from": a, "to": b, "snappable": True, "default_blocked": False,
                                   "from_routable_component_id": rc}
        idx = SnapIndex(nodes, [mk("e_0_0", "n_0_0", "n_1000_0", "rc0"), mk("e_1_0", "n_0_200", "n_100_200", "rc1")], [])
        s = idx.snap(5.0, 17.0)
        self.assertEqual((s["edge_id"], s["routable_component_id"], s["status"]), ("e_1_0", "rc1", "non_main_routable_component"))
        s = idx.snap(50.0, 3.0)
        self.assertEqual((s["edge_id"], s["status"]), ("e_0_0", "snapped"))

    def test_no_entry_connector_rejected(self):
        nodes = [{"id": "a", "x": 0.0, "z": 0.0}, {"id": "b", "x": 100.0, "z": 0.0},
                 {"id": "c", "x": 0.0, "z": 30.0}, {"id": "d", "x": 100.0, "z": 30.0}]
        mk = lambda i, a, b: {"id": i, "from": a, "to": b, "snappable": True, "default_blocked": False,
                              "from_routable_component_id": "rc0"}
        idx = SnapIndex(nodes, [mk("e_0_0", "a", "b"), mk("e_1_0", "c", "d")], [[0, 5, 100, 5]])
        s = idx.snap(50.0, 8.0)   # nearest is e_0_0 (8 m) but the connector crosses the no-entry line at z=5
        self.assertEqual(s["edge_id"], "e_1_0")
        self.assertEqual(idx.snap_brute_force(50.0, 8.0), s)
        blocked = SnapIndex(nodes[:2], [mk("e_0_0", "a", "b")], [[0, 5, 100, 5]])
        self.assertEqual(blocked.snap(50.0, 8.0), {"status": "blocked_by_no_entry"})


if __name__ == "__main__":
    unittest.main()

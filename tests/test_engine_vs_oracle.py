"""Session 1 / M2: C++ engine vs the reference oracle fixtures (tests/fixtures/oracle_expected_routes.json).

Comparison: engine total_time_s vs oracle sec, relative 1e-6 plus 5e-4 s for the engine's 3-decimal output.
Expected divergence: the reference snaps to main-component edges only, while CampusPath snaps globally; a
query whose engine snap lands outside rc0 at either end is excluded and counted.
"""
import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "contracts"))
from engine_bridge import DEFAULT_EXE, EngineBridge  # noqa: E402
import validator  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures" / "oracle_expected_routes.json"


@unittest.skipUnless(DEFAULT_EXE.is_file(), "engine not built (engine/build/campuspath_engine)")
class EngineVsOracle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bridge = EngineBridge()
        cls.fx = json.loads(FIXTURES.read_text(encoding="utf-8"))
        edges = json.loads((ROOT / "data" / "processed" / "edges.json").read_text(encoding="utf-8"))["edges"]
        cls.rc = {e["id"]: e["from_routable_component_id"] for e in edges}

    @classmethod
    def tearDownClass(cls):
        cls.bridge.close()

    def route(self, q, algorithm="dijkstra"):
        return self.bridge.request("route", {"from": {"point": [q["fx"], q["fz"]]}, "to": {"point": [q["tx"], q["tz"]]},
                                             "algorithm": algorithm, "cost_model": "time"})

    def test_total_time_matches_oracle(self):
        compared, excluded, mismatches, worst = 0, [], [], 0.0
        for q, ref in zip(self.fx["queries"], self.fx["results"]):
            resp = self.route(q)
            self.assertTrue(resp["ok"], (q["id"], resp))
            route = resp["data"]["route"]
            if self.rc[route["from"]["edge_id"]] != "rc0" or self.rc[route["to"]["edge_id"]] != "rc0":
                excluded.append(q["id"])
                continue
            compared += 1
            diff = abs(route["total_time_s"] - ref["sec"])
            worst = max(worst, diff / max(1.0, ref["sec"]))
            if diff > 1e-6 * max(1.0, ref["sec"]) + 5e-4:
                mismatches.append((q["id"], route["total_time_s"], ref["sec"]))
        print("\n  oracle comparison: compared %d, excluded %d %s, mismatches %d, worst relative diff %.2e"
              % (compared, len(excluded), excluded, len(mismatches), worst))
        self.assertEqual(mismatches, [])
        self.assertGreaterEqual(compared, 220)

    def test_astar_equals_dijkstra_on_fixtures(self):
        for q in self.fx["queries"][:120]:
            d, a = self.route(q, "dijkstra"), self.route(q, "astar")
            self.assertEqual(d["ok"], a["ok"])
            if d["ok"]:
                self.assertAlmostEqual(d["data"]["route"]["total_time_s"], a["data"]["route"]["total_time_s"], delta=1e-3)
                self.assertLessEqual(a["data"]["stats"]["nodes_expanded"], d["data"]["stats"]["nodes_expanded"])

    def test_response_validates_against_contract(self):
        q = self.fx["queries"][0]
        params = {"from": {"point": [q["fx"], q["fz"]]}, "to": {"point": [q["tx"], q["tz"]]}, "algorithm": "astar",
                  "cost_model": "distance", "options": {"trace": {"enabled": True, "max_events": 40}}}
        resp = self.bridge.request("route", params)
        self.assertTrue(resp["ok"], resp)
        self.assertEqual(validator.validate(resp["data"], "route_response"), [])
        self.assertTrue(resp["data"]["stats"]["events_truncated"])
        self.assertEqual(len(resp["data"]["events"]), 40)


if __name__ == "__main__":
    unittest.main()

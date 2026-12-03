"""Hand-checkable tests for the Step B analysis logic (standard library only).

Run:  python -m unittest discover -s tests -p "test_*.py" -v
"""
import json
import math
import sys
import unittest
from decimal import Decimal, ROUND_FLOOR
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
ANALYSIS = ROOT / "preprocessing" / "analysis"
sys.path.insert(0, str(ANALYSIS))

from _common import (components_bfs, components_union_find, js_round, near_poly,  # noqa: E402
                     node_key, same_partition, seg_cross, is_closed, point_segment)


class NodeKeyRounding(unittest.TestCase):
    """JS Math.round rounds half toward +infinity: round(-0.5) is -0, round(-1.5) is -1."""

    def test_positive_values(self):
        self.assertEqual(js_round(0.4), 0)
        self.assertEqual(js_round(0.5), 1)
        self.assertEqual(js_round(2.5), 3)
        self.assertEqual(js_round(2.4999), 2)

    def test_negative_values_half_goes_up(self):
        self.assertEqual(js_round(-0.5), 0)
        self.assertEqual(js_round(-1.5), -1)
        self.assertEqual(js_round(-2.5), -2)
        self.assertEqual(js_round(-2.6), -3)
        self.assertEqual(js_round(-0.4), 0)

    def test_node_key_scales_by_ten(self):
        self.assertEqual(node_key(-24.4, 263.1), (-244, 2631))
        self.assertEqual(node_key(0.05, -0.05), (1, 0))      # 0.5 -> 1 ; -0.5 -> 0
        self.assertEqual(node_key(12.34, 5.0), (123, 50))

    def test_close_but_different_keys_stay_separate(self):
        self.assertNotEqual(node_key(10.0, 10.0), node_key(10.2, 10.0))   # 0.2 m apart: 100 vs 102
        self.assertEqual(node_key(10.01, 10.0), node_key(10.04, 10.0))    # both round to 100

    def test_matches_exact_decimal_arithmetic_on_samples(self):
        for v in (-24.4, 263.1, 0.05, -0.05, 99.95, -99.95, 1234.5678, -0.45, 0.45):
            # exact decimal text arithmetic, half toward +infinity: floor(10v + 0.5)
            exact = int((Decimal(repr(v)) * 10 + Decimal("0.5")).to_integral_value(rounding=ROUND_FLOOR))
            self.assertEqual(js_round(v * 10), exact, v)


class Geometry(unittest.TestCase):
    def test_three_four_five(self):
        self.assertAlmostEqual(math.hypot(3.0, 4.0), 5.0)
        t, px, pz, d = point_segment(0, 0, 3, 4, 3, 4)       # degenerate segment (zero length)
        self.assertAlmostEqual(d, 5.0)

    def test_point_segment_clamps(self):
        t, px, pz, d = point_segment(-5, 3, 0, 0, 10, 0)     # beyond start
        self.assertEqual((t, px, pz), (0.0, 0.0, 0.0))
        self.assertAlmostEqual(d, math.hypot(5, 3))
        t, px, pz, d = point_segment(15, 0, 0, 0, 10, 0)     # beyond end
        self.assertEqual(t, 1.0)
        self.assertAlmostEqual(d, 5.0)
        t, px, pz, d = point_segment(4, 3, 0, 0, 10, 0)      # interior
        self.assertAlmostEqual(t, 0.4)
        self.assertAlmostEqual(d, 3.0)

    def test_strict_crossing(self):
        self.assertTrue(seg_cross(0, 0, 10, 10, 0, 10, 10, 0))       # proper X
        self.assertFalse(seg_cross(0, 0, 10, 0, 5, 0, 5, 10))        # T: touches at t in (0,1) but u == 0
        self.assertFalse(seg_cross(0, 0, 10, 0, 10, 0, 10, 10))      # shared endpoint
        self.assertFalse(seg_cross(0, 0, 10, 0, 0, 1, 10, 1))        # parallel
        self.assertFalse(seg_cross(0, 0, 4, 0, 5, -1, 5, 1))         # lines cross outside AB

    def test_near_poly_tolerance(self):
        poly = [0, 0, 100, 0]
        self.assertTrue(near_poly(50, 2.4, poly))
        self.assertFalse(near_poly(50, 2.5, poly))                   # strict '<' 2.5
        self.assertTrue(near_poly(-2.0, 0, poly))                    # beyond end, 2 m from endpoint
        self.assertFalse(near_poly(-3.0, 0, poly))

    def test_is_closed_needs_both_ends_and_midpoint(self):
        poly = [[0, 0, 100, 0]]
        self.assertTrue(is_closed((10, 1), (40, -1), poly))
        self.assertFalse(is_closed((10, 1), (40, 5), poly))          # one end 5 m away
        # both endpoints near the line but midpoint not: V-shaped polyline
        v = [[0, 0, 50, 0, 100, 0]]
        self.assertTrue(is_closed((0, 0), (100, 0), v))
        bent = [[0, 0, 0, 40, 40, 40]]
        self.assertFalse(is_closed((0, 0), (40, 40), bent))          # midpoint (20,20) is far from both legs


class Components(unittest.TestCase):
    """Two triangles-worth of structure joined only by one blocked segment."""

    def setUp(self):
        # nodes 0-1-2 chain, 3-4 chain, 5 isolated; segment (2,3) is the blocked joiner
        self.ok = [(0, 1), (1, 2), (3, 4)]
        self.blocked = [(2, 3)]
        self.n = 6

    def test_structural_vs_routable_counts(self):
        structural = self.ok + self.blocked
        for fn in (components_bfs, components_union_find):
            self.assertEqual(len(set(fn(self.n, structural))), 2)    # {0..4} and {5}
            self.assertEqual(len(set(fn(self.n, self.ok))), 3)       # {0,1,2} {3,4} {5}

    def test_algorithms_agree(self):
        a = components_bfs(self.n, self.ok)
        b = components_union_find(self.n, self.ok)
        self.assertTrue(same_partition(a, b))

    def test_blocked_segment_joins_distinct_routable_components(self):
        comp = components_bfs(self.n, self.ok)
        for a, b in self.blocked:
            self.assertNotEqual(comp[a], comp[b])
        sc = components_bfs(self.n, self.ok + self.blocked)
        for a, b in self.blocked:
            self.assertEqual(sc[a], sc[b])

    def test_isolated_node_is_singleton(self):
        comp = components_bfs(self.n, self.ok)
        self.assertEqual(sum(1 for c in comp if c == comp[5]), 1)

    def test_same_partition_detects_difference(self):
        self.assertFalse(same_partition([0, 0, 1], [0, 1, 1]))
        self.assertTrue(same_partition([0, 0, 1], [5, 5, 2]))


class ResultsCrossCheck(unittest.TestCase):
    """Independent re-count of headline numbers (different code path) against saved results."""

    @classmethod
    def setUpClass(cls):
        res = ANALYSIS / "results" / "graph_stats.json"
        if not res.is_file():
            raise unittest.SkipTest("results missing: run preprocessing/analysis/run_all.py first")
        cls.stats = json.loads(res.read_text(encoding="utf-8"))
        cls.data = json.loads((ROOT / "data" / "original" / "campus.json").read_text(encoding="utf-8"))

    def test_node_count_by_exact_decimal_keys(self):
        keys = set()
        for r in self.data["roads"]:
            if r["t"] in ("runway", "taxiway"):
                continue
            p = r["p"]
            for i in range(0, len(p), 2):
                keys.add(tuple(int((Decimal(repr(v)) * 10 + Decimal("0.5")).to_integral_value(rounding=ROUND_FLOOR))
                               for v in (p[i], p[i + 1])))
        self.assertEqual(len(keys), self.stats["nodes"]["count"])

    def test_consecutive_pair_count(self):
        pairs = sum(len(r["p"]) // 2 - 1 for r in self.data["roads"] if r["t"] not in ("runway", "taxiway"))
        self.assertEqual(pairs, self.stats["segments"]["total_consecutive_pairs"])

    def test_component_node_counts_sum_to_node_count(self):
        n = self.stats["nodes"]["count"]
        for table in ("structural_components", "routable_components"):
            self.assertEqual(sum(r["node_count"] for r in self.stats[table]["rows"]), n)

    def test_main_is_largest(self):
        for table in ("structural_components", "routable_components"):
            rows = self.stats[table]["rows"]
            self.assertTrue(rows[0]["is_main"])
            self.assertEqual(rows[0]["node_count"], max(r["node_count"] for r in rows))

    def test_routable_count_not_less_than_structural(self):
        self.assertGreaterEqual(self.stats["routable_components"]["count"],
                                self.stats["structural_components"]["count"])

    def test_status_counts_add_up(self):
        s = self.stats["segments"]
        self.assertEqual(sum(s["by_status"].values()), s["total_consecutive_pairs"])


if __name__ == "__main__":
    unittest.main()

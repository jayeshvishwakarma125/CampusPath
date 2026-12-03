"""Session 1 / M3: HTTP API integration tests against the real server and C++ engine."""
import gzip
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "contracts"))
sys.path.insert(0, str(ROOT / "backend"))
import validator  # noqa: E402
from engine_bridge import DEFAULT_EXE  # noqa: E402


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@unittest.skipUnless(DEFAULT_EXE.is_file(), "engine not built")
class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port = free_port()
        cls.base = "http://127.0.0.1:%d" % cls.port
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
        cls.proc = subprocess.Popen([sys.executable, str(ROOT / "backend" / "server.py"), "--port", str(cls.port)],
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        deadline = time.time() + 30
        while time.time() < deadline:
            try:
                urllib.request.urlopen(cls.base + "/api/health", timeout=2)
                break
            except Exception:
                time.sleep(0.2)
        else:
            cls.proc.kill()
            raise RuntimeError("server did not start")
        cls.locs = {l["id"]: l for l in cls.get("/api/locations")[1]["data"]["locations"]}

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        cls.proc.stdout.close()
        cls.proc.stderr.close()

    @classmethod
    def call(cls, method, path, body=None, raw=None, headers=None):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        req = urllib.request.Request(cls.base + path, data=data, method=method,
                                     headers=dict({"Content-Type": "application/json"}, **(headers or {})))
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                payload = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    payload = gzip.decompress(payload)
                return r.status, json.loads(payload)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    @classmethod
    def get(cls, path):
        return cls.call("GET", path)

    def route(self, a, b, **extra):
        return self.call("POST", "/api/route", dict({"from": {"location_id": a}, "to": {"location_id": b},
                                                    "algorithm": "dijkstra", "cost_model": "time"}, **extra))

    def main_pair(self):
        ids = sorted(i for i, l in self.locs.items() if l["snap"]["status"] == "snapped")
        return ids[0], ids[len(ids) // 2]

    # ------------------------------------------------------------------ tests
    def test_health(self):
        s, b = self.get("/api/health")
        self.assertEqual(s, 200)
        self.assertTrue(b["ok"])
        self.assertEqual(b["data"]["status"], "ok")
        self.assertEqual(b["meta"]["contract_version"], "1.0.0")

    def test_locations(self):
        s, b = self.get("/api/locations")
        self.assertEqual(s, 200)
        self.assertGreater(b["data"]["count"], 300)
        self.assertEqual(b["data"]["count"], len(b["data"]["locations"]))

    def test_search_real_query(self):
        s, b = self.get("/api/search?q=lecture%20hall&limit=5")
        self.assertEqual(s, 200)
        res = b["data"]["results"]
        self.assertTrue(1 <= len(res) <= 5)
        self.assertTrue(all("lecture" in r["name"].lower() or r["match"] != "exact" for r in res))
        s, b = self.get("/api/search?q=")
        self.assertEqual(b["data"]["results"], [])

    def test_route_between_real_locations_validates(self):
        a, z = self.main_pair()
        s, b = self.route(a, z)
        self.assertEqual(s, 200, b)
        r = b["data"]["route"]
        self.assertGreater(r["total_distance_m"], 0)
        self.assertGreater(r["total_time_s"], 0)
        self.assertEqual(validator.validate(b["data"], "route_response"), [])
        self.assertEqual(validator.validate(b, "api_envelope"), [])

    def test_same_non_main_component_routes(self):
        by_rc = {}
        for i, l in sorted(self.locs.items()):
            if l["snap"]["status"] == "non_main_routable_component":
                by_rc.setdefault(l["snap"]["routable_component_id"], []).append(i)
        point = lambda i: (self.locs[i]["snap"]["edge_id"], self.locs[i]["snap"]["point"])
        distinct = [(a, b) for v in by_rc.values() for a in v for b in v if a < b and point(a) != point(b)]
        same = [(a, b) for v in by_rc.values() for a in v for b in v if a < b and point(a) == point(b)]
        self.assertTrue(distinct)
        s, b = self.route(*distinct[0])
        self.assertEqual(s, 200, b)
        self.assertGreater(b["data"]["route"]["network_distance_m"], 0)
        for pair in same:   # both snap to the identical point: valid route, zero network part
            s, b = self.route(*pair)
            self.assertEqual(s, 200, b)
            self.assertEqual(b["data"]["route"]["network_distance_m"], 0)
            self.assertGreater(b["data"]["route"]["total_distance_m"], 0)
            self.assertEqual(validator.validate(b["data"], "route_response"), [])

    def test_different_components_unreachable(self):
        nm = next(i for i, l in sorted(self.locs.items()) if l["snap"]["status"] == "non_main_routable_component")
        main = self.main_pair()[0]
        s, b = self.route(nm, main)
        self.assertEqual((s, b["error"]["code"]), (422, "UNREACHABLE"))

    def test_error_statuses(self):
        a = self.main_pair()[0]
        self.assertEqual(self.route(a, a)[0], 422)
        s, b = self.route(a, "loc_place_99999")
        self.assertEqual((s, b["error"]["code"]), (404, "UNKNOWN_LOCATION"))
        s, b = self.call("POST", "/api/route", raw=b"{not json")
        self.assertEqual((s, b["error"]["code"]), (400, "INVALID_JSON"))
        s, b = self.call("POST", "/api/route", {"from": {"location_id": a}})
        self.assertEqual((s, b["error"]["code"]), (400, "INVALID_REQUEST"))
        s, b = self.route(a, self.main_pair()[1], blocked_edge_ids=["e_999999_0"])
        self.assertEqual((s, b["error"]["code"]), (422, "UNKNOWN_EDGE"))
        s, b = self.get("/api/nope")
        self.assertEqual(s, 404)
        self.assertNotIn("Traceback", json.dumps(b))

    def test_blocking_a_pathway_changes_route(self):
        a, z = self.main_pair()
        s, b = self.route(a, z)
        edges = b["data"]["route"]["edge_ids"]
        pathways = self.get("/api/map")[1]["data"]["pathways"]
        mid = edges[len(edges) // 2]
        pw = next(p for p in pathways if mid in p["edge_ids"])
        s2, b2 = self.route(a, z, blocked_edge_ids=pw["edge_ids"])
        if s2 == 200:
            self.assertFalse(set(pw["edge_ids"]) & set(b2["data"]["route"]["edge_ids"]))
            self.assertGreaterEqual(b2["data"]["route"]["network_time_s"], b["data"]["route"]["network_time_s"] - 1e-6)
        else:
            self.assertEqual(b2["error"]["code"], "NO_ROUTE_AFTER_BLOCKING")

    def test_blocked_stored_snap_edge_resnaps_location(self):
        # A location whose stored snap edge is request-blocked is re-snapped from its anchor to another edge.
        _, z = self.main_pair()
        loc = next(l for i, l in sorted(self.locs.items())
                   if l["snap"]["status"] == "snapped" and i != z
                   and self.route(i, z)[1]["data"]["route"]["from"]["query_point"] == l["anchor"])
        stored = loc["snap"]["edge_id"]
        s, b = self.route(loc["id"], z, blocked_edge_ids=[stored])
        self.assertEqual(s, 200, b)
        r = b["data"]["route"]
        self.assertNotEqual(r["from"]["edge_id"], stored)
        self.assertEqual(r["from"]["query_point"], loc["anchor"])
        self.assertNotIn(stored, r["edge_ids"])
        self.assertNotIn(stored, [seg["edge_id"] for seg in r["segments"]])

    def test_trace_dijkstra(self):
        a, z = self.main_pair()
        s, b = self.call("POST", "/api/algorithm/trace", {"algorithm": "dijkstra", "from": {"location_id": a},
                                                         "to": {"location_id": z}, "max_events": 500})
        self.assertEqual(s, 200, b)
        d = b["data"]
        self.assertTrue(d["events"])
        self.assertLessEqual(len(d["events"]), 500)
        self.assertEqual(validator.validate(d["events"], "algorithm_event"), [])
        self.assertGreater(d["stats"]["nodes_expanded"], 0)
        self.assertIn("route", d["result"])

    def test_large_trace_is_complete_and_consistent(self):
        ids = sorted(i for i, l in self.locs.items() if l["snap"]["status"] == "snapped")
        a, z = ids[0], ids[-1]
        s, b = self.call("POST", "/api/algorithm/trace", {"algorithm": "dijkstra", "from": {"location_id": a},
                                                         "to": {"location_id": z}, "max_events": 200000})
        self.assertEqual(s, 200, b)
        d = b["data"]
        self.assertFalse(d["events_truncated"])
        counts = {}
        for e in d["events"]:
            counts[e[0]] = counts.get(e[0], 0) + 1
        self.assertEqual(counts.get("push", 0), d["stats"]["heap_pushes"])
        self.assertEqual(counts.get("settle", 0), d["stats"]["nodes_expanded"])
        self.assertEqual(counts.get("examine", 0), d["stats"]["edges_examined"])
        self.assertEqual(counts.get("path"), 1)
        self.assertEqual(d["events"][-1][1], d["result"]["route"]["node_ids"])

    def test_trace_other_algorithms(self):
        a = self.main_pair()[0]
        for algo in ("bfs", "dfs"):
            s, b = self.call("POST", "/api/algorithm/trace", {"algorithm": algo, "from": {"location_id": a}, "max_events": 300})
            self.assertEqual(s, 200, b)
            self.assertEqual(validator.validate(b["data"]["events"], "algorithm_event"), [])
            self.assertGreater(b["data"]["result"]["visited"], 1)
        s, b = self.call("POST", "/api/algorithm/trace", {"algorithm": "components", "max_events": 10})
        self.assertEqual(s, 200, b)
        stats = self.get("/api/graph/stats")[1]["data"]
        self.assertEqual(b["data"]["result"]["component_count"], stats["routable_components"]["count"])
        self.assertTrue(b["data"]["events_truncated"])
        s, b = self.call("POST", "/api/algorithm/trace", {"algorithm": "bfs", "from": {"location_id": a}, "max_events": 10 ** 7})
        self.assertEqual((s, b["error"]["code"]), (422, "TRACE_TOO_LARGE"))

    def test_map_and_stats(self):
        s, b = self.call("GET", "/api/map", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(s, 200)
        m = b["data"]
        self.assertEqual(len(m["bounds"]), 4)
        self.assertTrue(m["buildings"] and m["areas"] and m["edges"] and m["pathways"])
        s, b = self.get("/api/graph/stats")
        self.assertEqual(validator.validate(b["data"], "graph_statistics"), [])

    def test_concurrent_requests(self):
        a, z = self.main_pair()
        results = []

        def worker(i):
            if i % 2:
                results.append(self.route(a, z)[0])
            else:
                results.append(self.get("/api/search?q=hall")[0])

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(16)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(results, [200] * 16)

    def test_zz_engine_restart_recovery(self):
        pid = self.get("/api/health")[1]["data"]["engine_pid"]
        os.kill(pid, signal.SIGTERM)
        time.sleep(0.5)
        a, z = self.main_pair()
        s, b = self.route(a, z)
        self.assertEqual(s, 200, b)
        h = self.get("/api/health")[1]["data"]
        self.assertNotEqual(h["engine_pid"], pid)
        self.assertGreaterEqual(h["engine_restarts"], 1)


if __name__ == "__main__":
    unittest.main()

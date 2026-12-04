"""CampusPath HTTP API (Python standard library only).

    python backend/server.py --port 8000

All graph work (routing, snapping, search, algorithm traces) runs in ONE persistent C++ engine process
(engine/build/campuspath_engine) over JSON Lines; this server validates requests against the contracts,
serialises engine access, restarts the engine if it dies and serves static data and frontend/dist.
Every API response uses the contract envelope: {ok: true, data, meta} or {ok: false, error: {code, message}}.
"""
import argparse
import fnmatch
import gzip
import json
import mimetypes
import os
import signal
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "contracts"))
from engine_bridge import DEFAULT_DATA, DEFAULT_EXE, EngineBridge, EngineError  # noqa: E402
import validator  # noqa: E402

CONTRACT_VERSION = "1.0.0"
HTTP_STATUS = {"INVALID_JSON": 400, "INVALID_REQUEST": 400, "UNKNOWN_LOCATION": 404, "INTERNAL": 500}
MAX_BODY = 1 << 20
DIST = ROOT / "frontend" / "dist"

# Deployment (environment, all optional; defaults keep local behaviour unchanged):
#   HOST / PORT          bind address and port (Render sets PORT; the Docker image sets HOST=0.0.0.0)
#   CORS_ALLOW_ORIGINS   comma-separated allowed browser origins, shell-style wildcards allowed
#                        (e.g. "https://campuspath.vercel.app,https://campuspath-*.vercel.app"); unset or "*" = any
CORS_ORIGINS = [o.strip().rstrip("/") for o in os.environ.get("CORS_ALLOW_ORIGINS", "*").split(",") if o.strip()]


def cors_origin(origin):
    """Value for Access-Control-Allow-Origin, or None when the request origin is not allowed."""
    if not CORS_ORIGINS or "*" in CORS_ORIGINS:
        return "*"
    if origin and any(fnmatch.fnmatchcase(origin.rstrip("/"), pat) for pat in CORS_ORIGINS):
        return origin
    return None


def status_for(code):
    return HTTP_STATUS.get(code, 422)


class App:
    """Shared state: engine bridge and cached static data files."""

    def __init__(self, data_dir=DEFAULT_DATA, engine_exe=DEFAULT_EXE, timeout_s=20.0):
        self.data_dir = Path(data_dir)
        self.engine = EngineBridge(engine_exe, self.data_dir, timeout_s)
        self._cache = {}
        self._lock = threading.Lock()

    def raw(self, name):
        with self._lock:
            if name not in self._cache:
                self._cache[name] = (self.data_dir / name).read_text(encoding="utf-8").strip()
            return self._cache[name]

    def locations_payload(self):
        with self._lock:
            if "locations_payload" not in self._cache:
                doc = json.loads((self.data_dir / "locations.json").read_text(encoding="utf-8"))
                items = []
                for l in doc["locations"]:
                    s = l["snap"]
                    items.append({"id": l["id"], "name": l["name"], "category": l["category"], "kind": l["kind"],
                                  "anchor": l["anchor"], "aliases": [a["text"] for a in l["aliases"]],
                                  "details": l["details"], "flags": l["flags"],
                                  "snap": {"status": s["status"], "warnings": s["warnings"],
                                           "routable_component_id": s["routable_component_id"],
                                           "distance_m": s["distance_m"], "edge_id": s["edge_id"], "point": s["point"]}})
                cats = sorted({i["category"] for i in items})
                self._cache["locations_payload"] = json.dumps(
                    {"count": len(items), "categories": cats, "locations": items}, ensure_ascii=False)
            return self._cache["locations_payload"]


def make_handler(app):
    class Handler(BaseHTTPRequestHandler):
        server_version = "CampusPath/1.0"
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):   # quiet by default
            pass

        # ------------------------------------------------------------ response helpers
        def _send(self, status, body, content_type="application/json; charset=utf-8"):
            data = body.encode("utf-8") if isinstance(body, str) else body
            gz = len(data) > 2048 and "gzip" in (self.headers.get("Accept-Encoding") or "")
            if gz:
                data = gzip.compress(data, compresslevel=5)
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self._cors()
            self.send_header("Cache-Control", "no-store")
            if gz:
                self.send_header("Content-Encoding", "gzip")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def ok_raw(self, data_json):
            self._send(200, '{"ok":true,"data":%s,"meta":{"contract_version":"%s"}}' % (data_json, CONTRACT_VERSION))

        def ok(self, data):
            self.ok_raw(json.dumps(data, ensure_ascii=False))

        def error(self, code, message, details=None, status=None):
            err = {"code": code, "message": message}
            if details is not None:
                err["details"] = details
            self._send(status or status_for(code), json.dumps({"ok": False, "error": err}, ensure_ascii=False))

        def engine(self, op, params):
            try:
                resp = app.engine.request(op, params)
            except EngineError as exc:
                return self.error("INTERNAL", "Routing engine unavailable: %s" % exc)
            if resp.get("ok"):
                return self.ok(resp["data"])
            e = resp.get("error") or {}
            return self.error(e.get("code", "INTERNAL"), e.get("message", "Engine error."))

        def read_json(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_BODY:
                self.error("INVALID_REQUEST", "Request body too large.")
                return None
            raw = self.rfile.read(n) if n else b""
            try:
                body = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self.error("INVALID_JSON", "Request body is not valid JSON.")
                return None
            if not isinstance(body, dict):
                self.error("INVALID_REQUEST", "Request body must be a JSON object.")
                return None
            return body

        def _cors(self):
            allow = cors_origin(self.headers.get("Origin"))
            if allow:
                self.send_header("Access-Control-Allow-Origin", allow)
            if allow != "*":
                self.send_header("Vary", "Origin")

        # ------------------------------------------------------------ routes
        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            try:
                url = urlparse(self.path)
                p = url.path.rstrip("/") or "/"
                if p == "/api/health":
                    try:
                        h = app.engine.request("health")
                    except EngineError as exc:
                        return self.error("INTERNAL", "Routing engine unavailable: %s" % exc)
                    data = dict(h.get("data", {}), engine_pid=app.engine.pid(), engine_restarts=app.engine.restarts)
                    return self.ok(data)
                if p == "/api/locations":
                    return self.ok_raw(app.locations_payload())
                if p == "/api/search":
                    qs = parse_qs(url.query)
                    try:
                        limit = int(qs.get("limit", ["10"])[0])
                    except ValueError:
                        return self.error("INVALID_REQUEST", "limit must be an integer.")
                    return self.engine("search", {"q": qs.get("q", [""])[0], "limit": limit})
                if p == "/api/graph/stats":
                    return self.ok_raw(app.raw("graph_statistics.json"))
                if p == "/api/map":
                    return self.ok_raw(app.raw("map_geometry.json"))
                if p.startswith("/api/"):
                    return self.error("INVALID_REQUEST", "Unknown endpoint %s." % p, status=404)
                return self.static(url.path)
            except Exception:   # never leak a stack trace
                return self.error("INTERNAL", "Unexpected server error.")

        do_HEAD = do_GET

        def do_POST(self):
            try:
                p = urlparse(self.path).path.rstrip("/")
                if p not in ("/api/route", "/api/algorithm/trace"):
                    return self.error("INVALID_REQUEST", "Unknown endpoint %s." % p, status=404)
                body = self.read_json()
                if body is None:
                    return None
                if p == "/api/route":
                    errors = validator.validate(body, "route_request")
                    if errors:
                        return self.error("INVALID_REQUEST", "Request does not match route_request.", {"errors": errors[:5]})
                    return self.engine("route", body)
                if body.get("algorithm") not in ("dijkstra", "astar", "bfs", "dfs", "components"):
                    return self.error("INVALID_REQUEST", "algorithm must be one of dijkstra, astar, bfs, dfs, components.")
                for k in ("from", "to"):
                    if k in body and validator.validate({"from": body[k], "to": body[k], "algorithm": "dijkstra",
                                                         "cost_model": "time"}, "route_request"):
                        return self.error("INVALID_REQUEST", "'%s' must be {location_id} or {point: [x, z]}." % k)
                me = body.get("max_events", 50000)
                if not isinstance(me, int) or isinstance(me, bool) or me < 1:
                    return self.error("INVALID_REQUEST", "max_events must be a positive integer.")
                if me > 200000:
                    return self.error("TRACE_TOO_LARGE", "max_events exceeds the server limit of 200000.")
                return self.engine("trace", body)
            except Exception:
                return self.error("INTERNAL", "Unexpected server error.")

        def static(self, path):
            if not DIST.is_dir():
                return self._send(200, "<!doctype html><title>CampusPath API</title><p>CampusPath API is running. "
                                       "The frontend has not been built yet (frontend/dist).</p>", "text/html; charset=utf-8")
            rel = path.lstrip("/") or "index.html"
            target = (DIST / rel).resolve()
            if DIST.resolve() not in target.parents and target != DIST.resolve() or not target.is_file():
                target = DIST / "index.html"   # single-page app fallback
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"
            return self._send(200, target.read_bytes(), ctype)

    return Handler


def serve(port=8000, host="127.0.0.1", data_dir=DEFAULT_DATA, engine_exe=DEFAULT_EXE, ready=None):
    app = App(data_dir, engine_exe)
    app.engine.request("health")   # start the engine and load the graph before accepting requests
    httpd = ThreadingHTTPServer((host, port), make_handler(app))
    httpd.daemon_threads = True
    print("CampusPath API on http://%s:%d  (engine pid %s)" % (host, httpd.server_address[1], app.engine.pid()), flush=True)
    if ready:
        ready(httpd)
    # clean shutdown on SIGTERM (Render / docker stop): stop serving, then close the engine in `finally`
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=httpd.shutdown, daemon=True).start())
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        app.engine.close()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    ap.add_argument("--data", type=Path, default=DEFAULT_DATA)
    ap.add_argument("--engine", type=Path, default=DEFAULT_EXE)
    a = ap.parse_args()
    try:
        serve(a.port, a.host, a.data, a.engine)
    except EngineError as exc:
        print("cannot start: %s" % exc, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()

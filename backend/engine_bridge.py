"""Persistent C++ engine process speaking JSON Lines (one request per line, one response per line).

Thread-safe (requests are serialised with a lock), restarts the engine if it dies, and enforces a
per-request timeout (the engine is killed and restarted when it does not answer in time).
Standard library only.
"""
import itertools
import json
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXE_NAME = "campuspath_engine.exe" if os.name == "nt" else "campuspath_engine"
DEFAULT_EXE = ROOT / "engine" / "build" / EXE_NAME
DEFAULT_DATA = ROOT / "data" / "processed"


class EngineError(RuntimeError):
    pass


class EngineBridge:
    def __init__(self, exe=DEFAULT_EXE, data_dir=DEFAULT_DATA, timeout_s=20.0):
        self.exe = Path(exe)
        self.data_dir = Path(data_dir)
        self.timeout_s = timeout_s
        self._lock = threading.Lock()
        self._proc = None
        self._lines = None
        self._ids = itertools.count(1)
        self.restarts = 0

    # ---------------------------------------------------------------- process management
    def _start(self):
        if not self.exe.is_file():
            raise EngineError("engine executable not found: %s (build it first, see README)" % self.exe)
        self._proc = subprocess.Popen([str(self.exe), "--data", str(self.data_dir), "--serve"],
                                      stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                      text=True, encoding="utf-8", bufsize=1)
        self._lines = queue.Queue()
        proc, lines = self._proc, self._lines

        def pump():
            for line in proc.stdout:
                lines.put(line)
            lines.put(None)   # EOF

        threading.Thread(target=pump, daemon=True).start()

    def _alive(self):
        return self._proc is not None and self._proc.poll() is None

    def _close_streams(self):
        for s in (self._proc.stdin, self._proc.stdout, self._proc.stderr):
            try:
                if s:
                    s.close()
            except Exception:
                pass

    def _kill(self):
        if self._proc is not None:
            try:
                self._proc.kill()
                self._proc.wait(timeout=5)
            except Exception:
                pass
            self._close_streams()
        self._proc = None

    def close(self):
        with self._lock:
            if self._proc is not None:
                try:
                    self._proc.stdin.close()
                    self._proc.wait(timeout=5)
                    self._close_streams()
                except Exception:
                    self._kill()
            self._proc = None

    # ---------------------------------------------------------------- requests
    def request(self, op, params=None):
        """Send one request; return the engine's response dict ({"ok": ..., "data"/"error": ...})."""
        with self._lock:
            for attempt in (1, 2):
                if not self._alive():
                    if self._proc is not None:
                        self.restarts += 1
                    self._start()
                rid = next(self._ids)
                line = json.dumps({"id": rid, "op": op, "params": params or {}}, ensure_ascii=False)
                try:
                    self._proc.stdin.write(line + "\n")
                    self._proc.stdin.flush()
                    raw = self._lines.get(timeout=self.timeout_s)
                except queue.Empty:
                    self._kill()
                    raise EngineError("engine did not answer within %.0f s" % self.timeout_s)
                except (BrokenPipeError, OSError):
                    raw = None
                if raw is None:   # engine died: restart once and retry
                    err = self._proc.stderr.read() if self._proc and self._proc.stderr else ""
                    self._kill()
                    if attempt == 2:
                        raise EngineError("engine exited unexpectedly: %s" % err.strip()[-300:])
                    continue
                resp = json.loads(raw)
                if resp.get("id") != rid:
                    self._kill()
                    raise EngineError("engine response id mismatch")
                return resp
        raise EngineError("unreachable")

    def pid(self):
        return self._proc.pid if self._alive() else None


if __name__ == "__main__":
    b = EngineBridge()
    print(json.dumps(b.request("health"), indent=1))
    b.close()
    sys.exit(0)

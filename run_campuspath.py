"""One command to run CampusPath:   python run_campuspath.py [--port 8000] [--rebuild]

1. Builds the C++ engine with MSYS2 UCRT64 g++ + CMake + Ninja if it is missing (or --rebuild).
2. Runs the preprocessing pipeline if data/processed is incomplete.
3. Starts the HTTP API (and serves frontend/dist when it has been built).
"""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent
UCRT = Path(os.environ.get("CAMPUSPATH_UCRT64", r"C:\msys64\ucrt64\bin"))
EXE = ROOT / "engine" / "build" / ("campuspath_engine.exe" if os.name == "nt" else "campuspath_engine")
PROCESSED = ["nodes.json", "edges.json", "locations.json", "default_blocked_edges.json", "graph_statistics.json",
             "preprocessing_report.json", "map_geometry.json"]


def build_engine():
    env = dict(os.environ)
    cxx = UCRT / "g++.exe" if os.name == "nt" else Path(shutil.which("g++") or "g++")
    if os.name == "nt":
        if not cxx.is_file():
            sys.exit("MSYS2 UCRT64 g++ not found at %s (set CAMPUSPATH_UCRT64)" % cxx)
        env["PATH"] = str(UCRT) + os.pathsep + env["PATH"]   # never pick C:\MinGW
    cmds = [["cmake", "-S", "engine", "-B", "engine/build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release",
             "-DCMAKE_CXX_COMPILER=" + str(cxx).replace("\\", "/")],
            ["cmake", "--build", "engine/build"]]
    for c in cmds:
        print("+ " + " ".join(c), flush=True)
        if subprocess.run(c, cwd=ROOT, env=env).returncode != 0:
            sys.exit("engine build failed; run the commands above manually (see README)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--rebuild", action="store_true")
    a = ap.parse_args()
    if a.rebuild or not EXE.is_file():
        build_engine()
    if not all((ROOT / "data" / "processed" / f).is_file() for f in PROCESSED):
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
        if subprocess.run([sys.executable, str(ROOT / "preprocessing" / "run_preprocessing.py")], env=env).returncode != 0:
            sys.exit("preprocessing failed")
    sys.path.insert(0, str(ROOT / "backend"))
    import server
    server.serve(a.port, a.host)


if __name__ == "__main__":
    main()

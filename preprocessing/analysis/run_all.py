"""Single entry point for the Step B analysis scripts.

    $env:PYTHONDONTWRITEBYTECODE=1
    python preprocessing/analysis/run_all.py

Reads data/original/campus.json and reference/iitk-3d-map-main/js only. Writes
deterministic JSON into preprocessing/analysis/results/. Aborts if campus.json's
SHA-256 differs from CHECKSUMS.txt.
"""
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import inventory, reference_rules, graph_stats, destinations, snap_analysis, data_quality  # noqa: E402

STEPS = [("inventory", inventory), ("reference_rules", reference_rules), ("graph_stats", graph_stats),
         ("destinations", destinations), ("snap_analysis", snap_analysis), ("data_quality", data_quality)]


def main():
    for name, mod in STEPS:
        print("== " + name)
        mod.main()
    print("run_all: done (%d scripts)" % len(STEPS))


if __name__ == "__main__":
    main()

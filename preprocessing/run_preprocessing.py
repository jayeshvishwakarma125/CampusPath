"""Phase 1 Step E pipeline: campus.json -> data/processed/*.json (deterministic).

    $env:PYTHONDONTWRITEBYTECODE=1
    python preprocessing/run_preprocessing.py [--out DIR]
"""
import argparse
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from campuspath_prep import ROOT  # noqa: E402
from campuspath_prep import blocked, graph, locations, map_geometry, report  # noqa: E402
from campuspath_prep.io_utils import PROCESSED, load_config, write_json  # noqa: E402
from campuspath_prep.snapping import SnapIndex  # noqa: E402
from _common import CAMPUS_JSON, load_campus, sha256_file  # noqa: E402

sys.path.insert(0, str(ROOT / "contracts"))
import validator  # noqa: E402


def run(out_dir):
    cfg = load_config()
    data = load_campus()                       # aborts on checksum mismatch
    sha = sha256_file(CAMPUS_JSON)
    g = graph.build(data, cfg)
    index = SnapIndex(g["nodes"], g["edges"], g["rules"].noentry, cfg["snap_grid_cell_m"])
    loc = locations.build(data, cfg, index)
    blk = blocked.build(g["edges"], sha)
    stats = report.statistics(cfg, sha, g["nodes"], g["edges"], loc["locations"])
    rep = report.report(cfg, sha, {"data/original/campus.json": sha}, g, blk, loc)
    outputs = {
        "nodes.json": ({"contract_version": "1.0.0", "nodes": g["nodes"]}, "node"),
        "edges.json": ({"contract_version": "1.0.0", "edges": g["edges"]}, "edge"),
        "locations.json": ({"contract_version": "1.0.0", "search_synonyms": loc["search_synonyms"],
                            "locations": loc["locations"]}, "location"),
        "default_blocked_edges.json": (blk, "default_blocked_edges"),
        "graph_statistics.json": (stats, "graph_statistics"),
        "preprocessing_report.json": (rep, "preprocessing_report"),
    }
    for name, (obj, schema) in outputs.items():
        errors = validator.validate(obj, schema)
        if errors:
            raise SystemExit("%s does not validate: %s" % (name, errors[:3]))
        write_json(out_dir / name, obj)
    write_json(out_dir / "map_geometry.json",
               map_geometry.build(data, g["nodes"], g["edges"], loc["buildings"], loc["locations"]), compact=True)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=PROCESSED)
    out = ap.parse_args().out
    stats = run(out)
    c = stats["counts"]
    print("nodes=%d edges=%d routable=%d blocked=%d locations=%d sc=%d rc=%d snap=%s" % (
        c["nodes"], c["edges"], c["edges_routable"], c["edges_default_blocked"], c["locations"],
        stats["structural_components"]["count"], stats["routable_components"]["count"],
        stats["locations"]["by_snap_status"]))


if __name__ == "__main__":
    main()

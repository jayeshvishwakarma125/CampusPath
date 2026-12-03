"""Deterministic JSON output and loading of inputs."""
import json
import math

from . import ROOT

CONFIG = ROOT / "preprocessing" / "config.json"
PROCESSED = ROOT / "data" / "processed"


def r3(v):
    out = round(float(v), 3)
    if not math.isfinite(out):
        raise ValueError("non-finite value")
    return out + 0.0   # never -0.0


def load_config():
    with open(CONFIG, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, obj, compact=False):
    """UTF-8, LF, trailing newline, no NaN/Infinity, stable layout."""
    text = json.dumps(obj, ensure_ascii=False, allow_nan=False,
                      separators=(",", ":") if compact else (",", ": "), indent=None if compact else 1)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")

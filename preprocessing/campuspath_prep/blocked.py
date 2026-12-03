"""default_blocked_edges.json: reference CLOSED / NOENTRY rules copied verbatim (with comments)."""
import re
from collections import Counter

from _common import read_ref  # noqa: E402


def _num(text):
    return float(text) if "." in text else int(text)


def reference_rules():
    lines = read_ref("ui/directions.js")
    out = []
    for const, prefix in (("CLOSED", "closed"), ("NOENTRY", "noentry")):
        start = next(i for i, l in enumerate(lines) if l.startswith("const %s=[" % const))
        k = 0
        for line in lines[start + 1:]:
            if line.strip().startswith("];"):
                break
            code, _, comment = line.partition("//")
            out.append({"id": "%s_%d" % (prefix, k), "type": prefix, "index": k,
                        "polyline": [_num(x) for x in re.findall(r"-?\d+(?:\.\d+)?", code)],
                        "description": comment.strip(), "edge_count": 0})
            k += 1
    return out


def build(edges, dataset_sha):
    rules = reference_rules()
    counts = Counter(e["blocked_reason"]["rule"] for e in edges if e["default_blocked"])
    for r in rules:
        r["edge_count"] = counts.get(r["id"], 0)
    unknown = set(counts) - {r["id"] for r in rules}
    if unknown:
        raise SystemExit("blocked edge refers to unknown rule: %s" % sorted(unknown))
    return {"contract_version": "1.0.0", "dataset_sha256": dataset_sha, "rules": rules,
            "blocked_edges": [{"edge_id": e["id"], "blocked_reason": e["blocked_reason"]}
                              for e in edges if e["default_blocked"]]}

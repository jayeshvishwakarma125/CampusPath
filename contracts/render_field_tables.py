"""Render per-contract field tables from contracts/schemas into docs/contracts.md.

    python contracts/render_field_tables.py

Each contract has a marked region in docs/contracts.md:
    <!-- BEGIN FIELDS: <schema> --> ... <!-- END FIELDS: <schema> -->
Only the text between the markers is replaced. Output is deterministic.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMA_DIR = HERE / "schemas"
DOC = HERE.parent / "docs" / "contracts.md"
CONTRACTS = ["node", "edge", "location", "default_blocked_edges", "graph_statistics", "preprocessing_report",
             "route_request", "route_response", "algorithm_event", "api_envelope", "common"]


def _ref_name(ref):
    file_part, _, frag = ref.partition("#")
    if frag:
        return frag.rsplit("/", 1)[-1]
    return file_part.replace(".schema.json", "")


def type_label(s):
    """Return (label, nullable) for a property schema."""
    if "$ref" in s:
        return "ref " + _ref_name(s["$ref"]), False
    if "oneOf" in s:
        parts, nullable = [], False
        for b in s["oneOf"]:
            if b.get("type") == "null":
                nullable = True
            else:
                parts.append(type_label(b)[0])
        return " or ".join(parts), nullable
    types = s.get("type", "any")
    types = types if isinstance(types, list) else [types]
    nullable = "null" in types
    base = "|".join(t for t in types if t != "null") or "null"
    if "const" in s:
        return "%s const %s" % (base, json.dumps(s["const"])), nullable
    if "enum" in s:
        vals = [json.dumps(v) for v in s["enum"] if v is not None]
        return "%s enum: %s" % (base, ", ".join(vals)), nullable
    if base == "array":
        if "prefixItems" in s:
            return "[" + ", ".join(type_label(p)[0] for p in s["prefixItems"]) + "]", nullable
        return "array of " + type_label(s.get("items", {}))[0], nullable
    if base == "object" and isinstance(s.get("additionalProperties"), dict) and "properties" not in s:
        return "map of string to " + type_label(s["additionalProperties"])[0], nullable
    return base, nullable


def _table(title, obj):
    lines = ["", "**%s** — %s" % (title, obj.get("description", "")), "",
             "| Field | Type | Required | Nullable | Description |", "|---|---|---|---|---|"]
    req = set(obj.get("required", []))
    for name, sub in obj.get("properties", {}).items():
        label, nullable = type_label(sub)
        lines.append("| `%s` | %s | %s | %s | %s |" % (name, label.replace("|", "\\|"), "yes" if name in req else "no",
                                                    "yes" if nullable else "no", sub.get("description", "")))
    return lines


def render(name):
    schema = json.loads((SCHEMA_DIR / (name + ".schema.json")).read_text(encoding="utf-8"))
    out = []
    if schema.get("type") == "object" and "properties" in schema:
        out += _table(name + " (file root)", schema)
    for def_name, d in schema.get("$defs", {}).items():
        if d.get("type") == "object" and "properties" in d:
            out += _table("%s#/$defs/%s" % (name, def_name), d)
        elif name != "common":
            label, _ = type_label(d)
            out += ["", "**%s#/$defs/%s** — %s Type: %s." % (name, def_name, d.get("description", ""), label)]
    if name == "common":
        out += ["", "| Definition | Type | Description |", "|---|---|---|"]
        for def_name, d in schema["$defs"].items():
            label, _ = type_label(d)
            extra = (" Pattern `%s`." % d["pattern"]) if "pattern" in d else ""
            out.append("| `%s` | %s | %s%s |" % (def_name, label.replace("|", "\\|"), d["description"], extra))
    return "\n".join(out).strip("\n")


def updated_doc(text):
    for name in CONTRACTS:
        begin, end = "<!-- BEGIN FIELDS: %s -->" % name, "<!-- END FIELDS: %s -->" % name
        pat = re.compile(re.escape(begin) + r".*?" + re.escape(end), re.S)
        if not pat.search(text):
            raise SystemExit("marker missing in docs/contracts.md: " + begin)
        text = pat.sub(lambda m: begin + "\n" + render(name) + "\n" + end, text)
    return text


def main():
    text = DOC.read_text(encoding="utf-8")
    new = updated_doc(text)
    DOC.write_text(new, encoding="utf-8", newline="\n")
    print("docs/contracts.md field tables %s (%d contracts)" % ("updated" if new != text else "unchanged", len(CONTRACTS)))


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    main()

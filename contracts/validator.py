"""Minimal JSON Schema validator for the CampusPath contracts (standard library only).

Supported keywords ONLY: type, required, properties, additionalProperties, items,
prefixItems, enum, const, pattern, minimum, maximum, minItems, maxItems, oneOf,
$ref and $defs (local "#/..." and cross-file "file.schema.json#/..."). The annotation
keywords $schema, $id, title and description are ignored. Any other keyword raises
ValueError. No format checking, no CLI.

    from validator import validate
    errors = validate(instance, "edge")      # [] when valid; otherwise error strings
"""
import json
import re
from pathlib import Path

SCHEMA_DIR = Path(__file__).resolve().parent / "schemas"
SUPPORTED = {"type", "required", "properties", "additionalProperties", "items", "prefixItems", "enum",
             "const", "pattern", "minimum", "maximum", "minItems", "maxItems", "oneOf", "$ref", "$defs"}
ANNOTATIONS = {"$schema", "$id", "title", "description"}

_cache = {}


def _load(file_name):
    if file_name not in _cache or _cache[file_name][0] != SCHEMA_DIR:
        path = SCHEMA_DIR / file_name
        with open(path, encoding="utf-8") as f:
            _cache[file_name] = (SCHEMA_DIR, json.load(f))
    return _cache[file_name][1]


def _resolve(ref, current_file):
    file_part, _, fragment = ref.partition("#")
    file_name = file_part or current_file
    node = _load(file_name)
    if fragment:
        for token in fragment.lstrip("/").split("/"):
            token = token.replace("~1", "/").replace("~0", "~")
            if not isinstance(node, dict) or token not in node:
                raise ValueError("unresolved $ref: " + ref)
            node = node[token]
    return node, file_name


def _is_type(value, type_name):
    if type_name == "null":
        return value is None
    if type_name == "boolean":
        return isinstance(value, bool)
    if type_name == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if type_name == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if type_name == "string":
        return isinstance(value, str)
    if type_name == "array":
        return isinstance(value, list)
    if type_name == "object":
        return isinstance(value, dict)
    raise ValueError("unsupported type name: " + str(type_name))


def _kind(value):
    for name in ("null", "boolean", "integer", "number", "string", "array", "object"):
        if _is_type(value, name):
            return name
    return type(value).__name__


def _check(value, schema, file_name, path, errors):
    if not isinstance(schema, dict):
        raise ValueError("schema must be an object at " + path)
    for key in schema:
        if key not in SUPPORTED and key not in ANNOTATIONS:
            raise ValueError("unsupported schema keyword: " + key)
    if "$ref" in schema:
        target, target_file = _resolve(schema["$ref"], file_name)
        _check(value, target, target_file, path, errors)
    if "type" in schema:
        names = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_is_type(value, n) for n in names):
            errors.append("%s: expected type %s, got %s" % (path, "|".join(names), _kind(value)))
            return
    if "const" in schema and (value != schema["const"] or type(value) is not type(schema["const"])):
        errors.append("%s: expected constant %r, got %r" % (path, schema["const"], value))
    if "enum" in schema and value not in schema["enum"]:
        errors.append("%s: value %r not in enum %s" % (path, value, schema["enum"]))
    if "pattern" in schema and isinstance(value, str) and not re.search(schema["pattern"], value):
        errors.append("%s: value %r does not match pattern %s" % (path, value, schema["pattern"]))
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append("%s: %r is below minimum %r" % (path, value, schema["minimum"]))
        if "maximum" in schema and value > schema["maximum"]:
            errors.append("%s: %r is above maximum %r" % (path, value, schema["maximum"]))
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append("%s: expected at least %d items, got %d" % (path, schema["minItems"], len(value)))
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append("%s: expected at most %d items, got %d" % (path, schema["maxItems"], len(value)))
        prefix = schema.get("prefixItems", [])
        for i, sub in enumerate(prefix):
            if i < len(value):
                _check(value[i], sub, file_name, "%s[%d]" % (path, i), errors)
        if "items" in schema:
            for i in range(len(prefix), len(value)):
                _check(value[i], schema["items"], file_name, "%s[%d]" % (path, i), errors)
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for name in schema.get("required", []):
            if name not in value:
                errors.append("%s: missing required property '%s'" % (path, name))
        for name, sub in value.items():
            if name in props:
                _check(sub, props[name], file_name, "%s.%s" % (path, name), errors)
            elif "additionalProperties" in schema:
                extra = schema["additionalProperties"]
                if extra is False:
                    errors.append("%s: unexpected property '%s'" % (path, name))
                elif extra is not True:
                    _check(sub, extra, file_name, "%s.%s" % (path, name), errors)
    if "oneOf" in schema:
        branches = []
        for sub in schema["oneOf"]:
            sub_errors = []
            _check(value, sub, file_name, path, sub_errors)
            branches.append(sub_errors)
        matched = [i for i, e in enumerate(branches) if not e]
        if len(matched) == 0:
            detail = " | ".join("branch %d: %s" % (i, "; ".join(e)) for i, e in enumerate(branches))
            errors.append("%s: no oneOf branch matched (%s)" % (path, detail))
        elif len(matched) > 1:
            errors.append("%s: more than one oneOf branch matched %s" % (path, matched))


def validate(instance, schema_name):
    """Validate `instance` against contracts/schemas/<schema_name>.schema.json; return error strings."""
    file_name = schema_name if schema_name.endswith(".json") else schema_name + ".schema.json"
    errors = []
    _check(instance, _load(file_name), file_name, "$", errors)
    return errors

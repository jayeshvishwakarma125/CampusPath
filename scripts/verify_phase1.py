#!/usr/bin/env python3
"""Phase 1 verification script (currently implements Step A only).

Usage (PowerShell, from the repository root):
    python scripts/verify_phase1.py --step A
    python scripts/verify_phase1.py --write-baseline     # one-time: create checksum files

Only the standard library is used. The original ZIP, the original extracted
folder and the reference copy are only ever opened for reading.
"""
import argparse
import hashlib
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ZIP_PATH = ROOT / "iitk-3d-map-main.zip"
ORIG_DIR = ROOT / "iitk-3d-map-main"
REF_DIR = ROOT / "reference" / "iitk-3d-map-main"
DATA_ORIG = ROOT / "data" / "original" / "campus.json"
CHECKSUMS_TXT = ROOT / "CHECKSUMS.txt"
TREE_MANIFEST = ROOT / "checksums" / "original_tree.sha256"
ZIP_PREFIX = "iitk-3d-map-main/"
KEY_FILES = ["js/ui/directions.js", "js/world/roads.js",
             "js/world/data.js", "js/ui/search.js"]

REQUIRED_DIRS = [
    "reference", "data/original", "data/processed", "data/validation",
    "checksums", "preprocessing/analysis", "preprocessing/campuspath_prep",
    "contracts/schemas", "engine", "frontend",
    "tests/unit", "tests/oracle", "tests/fixtures", "scripts", "docs/figures",
]
# Directories from the earlier, non-plan structure; they must not exist.
FORBIDDEN_DIRS = ["data/raw", "data/reports", "preprocessing/scripts",
                  "preprocessing/tests"]
REQUIRED_FILES = [
    "README.md", ".gitignore", ".gitattributes", "CHECKSUMS.txt",
    "PHASE1_CORRECTED_PLAN.md", "checksums/original_tree.sha256",
    "data/original/campus.json", "engine/README.md", "frontend/README.md",
    "scripts/verify_phase1.py",
]
# Tracked files that later steps are explicitly allowed to modify (uncommitted) while a step is
# being verified. Anything else modified in the working tree is still a failure.
ALLOWED_MODIFIED = {"scripts/verify_phase1.py"}
EXPECTED_NODE_MAJOR = 24
MIN_PYTHON = (3, 11)


# ----------------------------------------------------------------- hashing
def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def folder_files(base):
    """{posix relative path: (sha256, size)} for every file under base."""
    out = {}
    for p in sorted(base.rglob("*")):
        if p.is_file():
            out[p.relative_to(base).as_posix()] = (sha256_file(p), p.stat().st_size)
    return out


def folder_dirs(base):
    return {p.relative_to(base).as_posix() for p in base.rglob("*") if p.is_dir()}


def zip_files_and_dirs():
    """Read the ZIP directly (no extraction). Prefix is stripped."""
    files, dirs = {}, set()
    with zipfile.ZipFile(ZIP_PATH) as z:
        for info in z.infolist():
            name = info.filename
            if not name.startswith(ZIP_PREFIX):
                raise ValueError("ZIP entry outside prefix: " + name)
            rel = name[len(ZIP_PREFIX):]
            if info.is_dir():
                if rel:
                    dirs.add(rel.rstrip("/"))
                continue
            data = z.read(info)
            files[rel] = (sha256_bytes(data), len(data))
    return files, dirs


# ------------------------------------------------------------- tool probes
def run(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        return r.returncode, (r.stdout or r.stderr).strip()
    except (OSError, subprocess.SubprocessError) as exc:
        return -1, str(exc)


def git(*args):
    return run(["git", "-C", str(ROOT)] + list(args))


def detect_versions():
    py = "%d.%d.%d" % sys.version_info[:3]
    _, node = run(["node", "--version"])
    _, git_v = run(["git", "--version"])
    return {"python": py, "python_executable": sys.executable,
            "node": node, "git": git_v}


# ---------------------------------------------------------- baseline files
def write_baseline(force=False):
    """Create checksums/original_tree.sha256 and CHECKSUMS.txt (one-time)."""
    if (TREE_MANIFEST.exists() or CHECKSUMS_TXT.exists()) and not force:
        print("Refusing to overwrite existing checksum files (use --force).")
        return 1
    files = folder_files(ORIG_DIR)
    zfiles, _ = zip_files_and_dirs()
    if files != zfiles:
        print("ABORT: original folder differs from ZIP; baseline not written.")
        return 1
    if DATA_ORIG.read_bytes() != (ORIG_DIR / "campus.json").read_bytes():
        print("ABORT: data/original/campus.json differs from original.")
        return 1
    rc, roots = git("rev-list", "--max-parents=0", "HEAD")
    if rc != 0 or len(roots.split()) != 1:
        print("ABORT: cannot determine a unique initial commit.")
        return 1
    initial = roots.split()[0]
    v = detect_versions()

    TREE_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    tree_lines = ["%s  iitk-3d-map-main/%s" % (files[p][0], p) for p in sorted(files)]
    tree_lines.sort(key=lambda s: s.partition("  ")[2])
    TREE_MANIFEST.write_text("\n".join(tree_lines) + "\n", encoding="utf-8", newline="\n")

    lines = [
        "# CampusPath checksums. Format: '<sha256>  <path>' (sha256sum). Lines starting",
        "# with '#' are metadata. Verify with: python scripts/verify_phase1.py --step A",
        "# initial_commit: " + initial,
        "",
        "## zip",
        "%s  iitk-3d-map-main.zip" % sha256_file(ZIP_PATH),
        "",
        "## campus_json_original",
        "%s  iitk-3d-map-main/campus.json" % files["campus.json"][0],
        "",
        "## campus_json_copy",
        "%s  data/original/campus.json" % sha256_file(DATA_ORIG),
        "",
        "## key_source_files",
    ]
    for k in KEY_FILES:
        lines.append("%s  iitk-3d-map-main/%s" % (files[k][0], k))
    lines += [
        "",
        "## tool_versions",
        "# python_launcher: python  (resolved by PATH on the development machine)",
        "# python: " + v["python"],
        "# node: " + v["node"],
        "# git: " + v["git"],
        "",
        "# Full per-file manifest of the original tree: checksums/original_tree.sha256",
    ]
    CHECKSUMS_TXT.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print("Wrote checksums/original_tree.sha256 (%d files) and CHECKSUMS.txt" % len(files))
    return 0


def parse_checksums():
    """Return (meta, sections) where sections = {name: {path: sha256}}."""
    meta, sections, cur = {}, {}, None
    for line in CHECKSUMS_TXT.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            cur = line[3:].strip()
            sections[cur] = {}
        elif line.startswith("#"):
            if ":" in line:
                k, _, val = line[1:].partition(":")
                meta[k.strip()] = val.strip()
        elif line.strip() and cur is not None:
            h, _, p = line.partition("  ")
            sections[cur][p] = h
    return meta, sections


def parse_tree_manifest():
    out = {}
    for line in TREE_MANIFEST.read_text(encoding="utf-8").splitlines():
        h, _, p = line.partition("  ")
        out[p] = h
    return out


# ------------------------------------------------------------------ checks
class Results:
    def __init__(self):
        self.passed = self.failed = self.skipped = 0

    def check(self, name, ok, detail=""):
        if ok:
            self.passed += 1
        else:
            self.failed += 1
        print("[%s] %s%s" % ("PASS" if ok else "FAIL", name,
                             (" - " + str(detail)) if (detail and not ok) else ""))
        return ok

    def skip(self, name, reason):
        self.skipped += 1
        print("[SKIP] %s - %s" % (name, reason))


def step_a():
    r = Results()
    v = detect_versions()
    print("Python  :", v["python"], v["python_executable"])
    print("Node    :", v["node"])
    print("Git     :", v["git"])
    print("Python launcher used: python (this process)")

    # --- tool versions
    r.check("Python >= %d.%d" % MIN_PYTHON, sys.version_info[:2] >= MIN_PYTHON, v["python"])
    r.check("Node detected, major version %d" % EXPECTED_NODE_MAJOR,
            v["node"].startswith("v%d." % EXPECTED_NODE_MAJOR), v["node"])
    r.check("Git detected", v["git"].startswith("git version"), v["git"])

    # --- skeleton
    for d in REQUIRED_DIRS:
        r.check("directory: " + d, (ROOT / d).is_dir())
    for d in FORBIDDEN_DIRS:
        r.check("non-plan directory absent: " + d, not (ROOT / d).exists())
    for f in REQUIRED_FILES:
        r.check("file: " + f, (ROOT / f).is_file())
    if not (ZIP_PATH.is_file() and ORIG_DIR.is_dir() and CHECKSUMS_TXT.is_file()
            and TREE_MANIFEST.is_file() and REF_DIR.is_dir() and DATA_ORIG.is_file()):
        print("\nCannot continue: required inputs missing.")
        print_summary(r)
        return r

    # --- ZIP vs original folder (ZIP read directly)
    with zipfile.ZipFile(ZIP_PATH) as z:
        r.check("ZIP CRC integrity", z.testzip() is None)
    zfiles, zdirs = zip_files_and_dirs()
    ofiles = folder_files(ORIG_DIR)
    r.check("original folder: file count equals ZIP (%d)" % len(zfiles),
            len(ofiles) == len(zfiles), "%d vs %d" % (len(ofiles), len(zfiles)))
    r.check("original folder: same file set as ZIP",
            set(ofiles) == set(zfiles),
            "extra: %s missing: %s" % (sorted(set(ofiles) - set(zfiles)),
                                       sorted(set(zfiles) - set(ofiles))))
    bad = sorted(k for k in set(ofiles) & set(zfiles) if ofiles[k] != zfiles[k])
    r.check("original folder: every file byte-identical to ZIP entry", not bad, bad)
    r.check("original folder: same directory set as ZIP (no stray dirs/caches)",
            folder_dirs(ORIG_DIR) == zdirs,
            sorted(folder_dirs(ORIG_DIR) ^ zdirs))
    r.check("original folder: no __pycache__ or *.pyc inside",
            not any("__pycache__" in k or k.endswith(".pyc") for k in ofiles))

    # --- CHECKSUMS.txt
    meta, sections = parse_checksums()
    r.check("CHECKSUMS.txt: ZIP hash matches disk",
            sections.get("zip", {}).get("iitk-3d-map-main.zip") == sha256_file(ZIP_PATH))
    r.check("CHECKSUMS.txt: original campus.json hash matches disk",
            sections.get("campus_json_original", {}).get("iitk-3d-map-main/campus.json")
            == sha256_file(ORIG_DIR / "campus.json"))
    r.check("CHECKSUMS.txt: data/original/campus.json hash matches disk",
            sections.get("campus_json_copy", {}).get("data/original/campus.json")
            == sha256_file(DATA_ORIG))
    key = sections.get("key_source_files", {})
    r.check("CHECKSUMS.txt: all 4 labelled key source files listed",
            set(key) == {"iitk-3d-map-main/" + k for k in KEY_FILES}, sorted(key))
    r.check("CHECKSUMS.txt: key file hashes match the original folder",
            all(key.get("iitk-3d-map-main/" + k) == ofiles.get(k, ("",))[0] for k in KEY_FILES))
    r.check("CHECKSUMS.txt: key file hashes match the ZIP entries",
            all(key.get("iitk-3d-map-main/" + k) == zfiles.get(k, ("",))[0] for k in KEY_FILES))
    r.check("CHECKSUMS.txt: tool_versions recorded",
            all(k in meta for k in ("python_launcher", "python", "node", "git")))
    initial = meta.get("initial_commit", "")
    r.check("CHECKSUMS.txt: initial commit hash recorded (40 hex)",
            len(initial) == 40 and all(c in "0123456789abcdef" for c in initial), initial)

    # --- tree manifest
    manifest = parse_tree_manifest()
    expect = {"iitk-3d-map-main/" + p: h for p, (h, _) in ofiles.items()}
    r.check("original_tree.sha256: lists exactly the files on disk (%d)" % len(manifest),
            set(manifest) == set(expect), sorted(set(manifest) ^ set(expect)))
    r.check("original_tree.sha256: every hash matches disk (originals unchanged)",
            all(manifest.get(p) == h for p, h in expect.items()))
    r.check("original_tree.sha256: entries sorted by path",
            list(manifest) == sorted(manifest))

    # --- reference copy
    rfiles = folder_files(REF_DIR)
    r.check("reference: file count equals original and ZIP (%d)" % len(zfiles),
            len(rfiles) == len(ofiles) == len(zfiles),
            "%d / %d / %d" % (len(rfiles), len(ofiles), len(zfiles)))
    r.check("reference: same file set as original", set(rfiles) == set(ofiles),
            sorted(set(rfiles) ^ set(ofiles)))
    r.check("reference: every file identical to original folder",
            all(rfiles.get(k) == ofiles[k] for k in ofiles))
    r.check("reference: every file identical to ZIP entry",
            all(rfiles.get(k) == zfiles[k] for k in zfiles))
    r.check("reference: same directory set as original",
            folder_dirs(REF_DIR) == folder_dirs(ORIG_DIR))

    # --- dataset copy
    r.check("data/original/campus.json: SHA-256 equals original",
            sha256_file(DATA_ORIG) == sha256_file(ORIG_DIR / "campus.json"))
    r.check("data/original/campus.json: bytes equal ZIP entry",
            sha256_file(DATA_ORIG) == zfiles["campus.json"][0])
    r.check("data/original/campus.json: bytes equal reference copy",
            sha256_file(DATA_ORIG) == sha256_file(REF_DIR / "campus.json"))

    # --- Git
    rc, out = git("cat-file", "-t", initial)
    r.check("initial commit exists", rc == 0 and out == "commit", out)
    rc, parents = git("rev-list", "--parents", "-n", "1", initial)
    r.check("initial commit is a root commit", rc == 0 and parents.strip() == initial, parents)
    rc, _ = git("merge-base", "--is-ancestor", initial, "HEAD")
    r.check("initial commit is an ancestor of HEAD", rc == 0)
    rc, roots = git("rev-list", "--max-parents=0", "HEAD")
    r.check("repository still has exactly the one recorded root commit",
            roots.split() == [initial], roots)
    rc, blob = git("rev-parse", initial + ":iitk-3d-map-main.zip")
    rc2, cur = git("hash-object", "--no-filters", str(ZIP_PATH))
    r.check("ZIP bytes equal the ZIP stored in the initial commit",
            rc == 0 and rc2 == 0 and blob == cur, "%s vs %s" % (blob, cur))
    rc, tracked = git("ls-files", "--", "iitk-3d-map-main.zip")
    r.check("ZIP is tracked", tracked == "iitk-3d-map-main.zip", tracked)
    rc, tracked = git("ls-files", "--", "iitk-3d-map-main/")
    r.check("extracted original folder is untracked", tracked == "", tracked)
    rc, tracked = git("ls-files", "--", "reference/")
    r.check("reference/ is untracked", tracked == "", tracked)
    rc, mod = git("diff", "--name-only")
    unexpected = sorted(set(mod.splitlines()) - ALLOWED_MODIFIED)
    r.check("no tracked file modified in working tree (except allowed: %s)" % sorted(ALLOWED_MODIFIED),
            not unexpected, unexpected)
    rc, staged = git("diff", "--cached", "--name-only")
    r.check("nothing staged", staged == "", staged)

    # --- .gitignore / .gitattributes behaviour (asked of Git itself)
    for path, want in [("reference/iitk-3d-map-main/campus.json", True),
                       ("tests/unit/__pycache__/x.pyc", True),
                       ("frontend/node_modules/x/index.js", True),
                       ("build/x.o", True),
                       ("data/original/campus.json", False),
                       ("data/processed/nodes.json", False),
                       ("iitk-3d-map-main/campus.json", False),
                       ("iitk-3d-map-main.zip", False)]:
        rc, _ = git("check-ignore", "-q", path)
        r.check("gitignore %s: %s" % ("ignores" if want else "keeps", path), (rc == 0) == want)

    def attr(path, name):
        _, out = git("check-attr", name, "--", path)
        return out.rsplit(":", 1)[-1].strip()

    for path in ("iitk-3d-map-main/campus.json", "iitk-3d-map-main/js/ui/directions.js",
                 "iitk-3d-map-main/people.json", "data/original/campus.json"):
        r.check("gitattributes: text unset (protected) for " + path,
                attr(path, "text") == "unset", attr(path, "text"))
    for path in ("scripts/verify_phase1.py", "README.md", "CHECKSUMS.txt",
                 "checksums/original_tree.sha256", "data/processed/nodes.json"):
        r.check("gitattributes: LF text for owned path " + path,
                attr(path, "text") == "set" and attr(path, "eol") == "lf",
                attr(path, "text") + "/" + attr(path, "eol"))
    r.check("gitattributes: ZIP is binary", attr("iitk-3d-map-main.zip", "binary") == "set")

    # --- repo status limited to expected paths (informational guard)
    rc, status = git("status", "--short")
    changed_tracked = [l for l in status.splitlines()
                       if not l.startswith("??") and l.split(None, 1)[-1] not in ALLOWED_MODIFIED]
    r.check("git status shows no changes to tracked files (except allowed)", not changed_tracked, changed_tracked)

    print_summary(r)
    return r


STEP_A_COMMIT = "5e3123f36642aa5f30e1048b77b4a4433b9730aa"
ANALYSIS_DIR = ROOT / "preprocessing" / "analysis"
RESULTS_DIR = ANALYSIS_DIR / "results"
NOTES = ROOT / "docs" / "analysis_notes.md"
RESULT_FILES = {
    "inventory.json": ["keys", "top_level_keys", "roads_facets"],
    "reference_rules.json": ["line_references", "runtime_modifications", "coordinate_scale"],
    "graph_stats.json": ["nodes", "segments", "structural_components", "routable_components",
                         "default_block_effect"],
    "destinations.json": ["search_items", "direction_destinations_excluding_lanes"],
    "snap_analysis.json": ["sets"],
    "data_quality.json": ["missing", "duplicate_names", "scale_plausibility"],
}
PLACEHOLDER_WORDS = ["TODO", "TBD", "FIXME", "XXX", "lorem ipsum", "<placeholder>", "PLACEHOLDER", "to be filled"]
PROTECTED_DIRS = [ORIG_DIR, REF_DIR]
# Step C/D/E locations that must still contain only their Step A placeholders
STEP_CDE_DIRS = ["contracts/schemas", "tests/oracle", "tests/fixtures", "data/processed",
                 "preprocessing/campuspath_prep"]
# Accepted deliverables (Step C, Session 1 / M1-M2) that may exist in those directories.
# Everything else is still rejected.
PROCESSED_FILES = {"nodes.json", "edges.json", "locations.json", "default_blocked_edges.json",
                   "graph_statistics.json", "preprocessing_report.json", "map_geometry.json"}
STEP_C_ALLOWED = {
    "contracts/schemas": lambda p: p.is_file() and p.name.endswith(".schema.json"),
    "tests/fixtures": lambda p: (p.is_dir() and p.name == "contracts") or p.name == "oracle_expected_routes.json",
    "tests/oracle": lambda p: p.is_file() and p.name in ("reference_oracle.cjs", "oracle_source.sha256"),
    "data/processed": lambda p: p.is_file() and p.name in PROCESSED_FILES,
    "preprocessing/campuspath_prep": lambda p: p.is_file() and p.suffix == ".py",
}
ACCEPTED_CJS = {"tests/oracle/reference_oracle.cjs"}
ACCEPTED_TOP = {"engine": {"README.md", "CMakeLists.txt", "src", "include", "tests", "third_party", "build"},
                "frontend": {"README.md"}}


def results_hash():
    import json
    out = {}
    for name in RESULT_FILES:
        p = RESULTS_DIR / name
        out[name] = sha256_file(p) if p.is_file() else None
    return out


def step_b():
    import json
    import os
    import re
    r = Results()
    print("Python  :", sys.version.split()[0])
    # ---- protected data unchanged (hash-based, against the Step A baseline files)
    meta, sections = parse_checksums()
    manifest = parse_tree_manifest()
    ofiles = folder_files(ORIG_DIR)
    r.check("protected: ZIP SHA-256 equals CHECKSUMS.txt",
            sections["zip"]["iitk-3d-map-main.zip"] == sha256_file(ZIP_PATH))
    r.check("protected: original tree equals checksums/original_tree.sha256 (%d files)" % len(manifest),
            {"iitk-3d-map-main/" + k: v[0] for k, v in ofiles.items()} == manifest)
    r.check("protected: reference copy identical to original tree", folder_files(REF_DIR) == ofiles)
    r.check("protected: data/original/campus.json equals CHECKSUMS.txt",
            sha256_file(DATA_ORIG) == sections["campus_json_copy"]["data/original/campus.json"])
    r.check("protected: data/original/campus.json equals original campus.json",
            sha256_file(DATA_ORIG) == sha256_file(ORIG_DIR / "campus.json"))
    stray = [str(p.relative_to(ROOT)) for base in PROTECTED_DIRS for p in base.rglob("*")
             if "__pycache__" in p.parts or p.suffix == ".pyc"]
    r.check("protected: no cache or bytecode files inside protected folders", not stray, stray)

    # ---- result files exist and parse
    loaded = {}
    for name, keys in RESULT_FILES.items():
        p = RESULTS_DIR / name
        ok = p.is_file()
        r.check("results file exists: " + name, ok)
        if ok:
            try:
                loaded[name] = json.loads(p.read_text(encoding="utf-8"))
                r.check("results file parses and has required keys: " + name,
                        all(k in loaded[name] for k in keys), [k for k in keys if k not in loaded[name]])
                text = p.read_bytes()
                r.check("results file is LF, no BOM, ends with newline: " + name,
                        b"\r" not in text and not text.startswith(b"\xef\xbb\xbf") and text.endswith(b"\n"))
                r.check("results file has no absolute paths or timestamps: " + name,
                        # drive-letter paths (not preceded by a letter, so https:// is not a match)
                        not re.search(rb"(?<![A-Za-z0-9])[A-Za-z]:(?:\\\\?|/(?!/))|/Users/|"
                                      rb"\b20\d\d-\d\d-\d\dT\d\d:\d\d", text))
            except ValueError as exc:
                r.check("results file parses: " + name, False, str(exc))

    # ---- two consecutive runs are byte-identical (really executes run_all.py twice)
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    hashes = []
    for i in (1, 2):
        proc = subprocess.run([sys.executable, str(ANALYSIS_DIR / "run_all.py")], capture_output=True,
                              text=True, env=env, cwd=str(ROOT))
        r.check("run_all.py run %d exits 0" % i, proc.returncode == 0, proc.stderr[-300:])
        hashes.append(results_hash())
    r.check("two consecutive run_all.py runs give byte-identical results",
            hashes[0] == hashes[1] and all(hashes[0].values()),
            [k for k in hashes[0] if hashes[0][k] != hashes[1][k]])

    # ---- analysis scripts do not touch protected paths
    forbidden = re.compile(r"open\([^)]*(iitk-3d-map-main[/\\]|reference[^)]*['\"]\s*,\s*['\"]w)|"
                           r"write_(text|bytes)\([^)]*reference")
    bad = [p.name for p in ANALYSIS_DIR.glob("*.py") if forbidden.search(p.read_text(encoding="utf-8"))]
    r.check("analysis scripts contain no writes into reference/ or originals", not bad, bad)
    r.check("analysis scripts only write via write_result() under results/",
            all("write_result(" in p.read_text(encoding="utf-8") or p.name in ("_common.py", "run_all.py",
                                                                              "runtime_model.py")
                for p in ANALYSIS_DIR.glob("*.py")))

    # ---- notes file
    r.check("docs/analysis_notes.md exists", NOTES.is_file())
    if NOTES.is_file():
        text = NOTES.read_text(encoding="utf-8")
        lines = text.splitlines()
        r.check("notes: at most 400 lines (%d)" % len(lines), len(lines) <= 400)
        low = text.lower()
        found = [w for w in PLACEHOLDER_WORDS if w.lower() in low]
        r.check("notes: no placeholder text", not found, found)
        refd = set(re.findall(r"results/([A-Za-z_]+\.json)", text))
        r.check("notes: every referenced results file exists",
                bool(refd) and all((RESULTS_DIR / f).is_file() for f in refd), sorted(refd))
        r.check("notes: reference all six results files", refd >= set(RESULT_FILES), sorted(set(RESULT_FILES) - refd))
        r.check("notes: state scale status unverified_reference_formula_only",
                "unverified_reference_formula_only" in text)
        for h in ("Inputs for Step C", "iscrepanc"):
            r.check("notes: has section containing '%s'" % h, h in text)
        gs = loaded.get("graph_stats.json")
        if gs:
            sc0, rc0 = gs["structural_components"]["rows"][0], gs["routable_components"]["rows"][0]
            for label, val in (("node count", gs["nodes"]["count"]), ("ok segments", gs["segments"]["ok_count"]),
                               ("structural main nodes", sc0["node_count"]),
                               ("routable main nodes", rc0["node_count"]),
                               ("routable component count", gs["routable_components"]["count"]),
                               ("structural component count", gs["structural_components"]["count"])):
                r.check("notes contain current %s (%s)" % (label, val),
                        re.search(r"(?<![\d.])%s(?![\d])" % re.escape(format(val, ",")), text) is not None or
                        re.search(r"(?<![\d.])%d(?![\d])" % val, text) is not None)
        sn = loaded.get("snap_analysis.json")
        if sn:
            first = next(iter(sn["sets"].values()))
            r.check("notes contain current snap max distance (%s)" % first["max_m"],
                    ("%.1f" % first["max_m"]) in text or str(first["max_m"]) in text)

    # ---- no Step C/D/E work leaked in
    for d in STEP_CDE_DIRS:
        allowed = STEP_C_ALLOWED.get(d, lambda p: False)
        extra = ([p.name for p in (ROOT / d).iterdir() if p.name != ".gitkeep" and not allowed(p)]
                 if (ROOT / d).is_dir() else ["<missing dir>"])
        label = "accepted deliverables allowed" if d in STEP_C_ALLOWED else "nothing allowed"
        r.check("no unexpected files in %s (%s)" % (d, label), not extra, extra)
    cjs = [p.relative_to(ROOT).as_posix() for p in ROOT.rglob("*.cjs")
           if "reference" not in p.parts and "iitk-3d-map-main" not in p.parts and "node_modules" not in p.parts]
    cjs = [c for c in cjs if c not in ACCEPTED_CJS]
    r.check("no unexpected Node scripts (*.cjs, root package.json)", not cjs and not (ROOT / "package.json").exists(), cjs)
    for d, ok in ACCEPTED_TOP.items():
        names = sorted(p.name for p in (ROOT / d).iterdir())
        r.check("%s/ contains only accepted entries" % d, set(names) <= ok and "README.md" in names, names)

    # ---- git safety
    initial = meta.get("initial_commit", "")
    rc, _ = git("merge-base", "--is-ancestor", initial, "HEAD")
    r.check("initial commit is an ancestor of HEAD", rc == 0)
    rc, _ = git("merge-base", "--is-ancestor", STEP_A_COMMIT, "HEAD")
    r.check("Step A commit is an ancestor of HEAD", rc == 0)
    rc, staged = git("diff", "--cached", "--name-only")
    r.check("nothing staged", staged == "", staged)
    rc, mod = git("diff", "--name-only")
    unexpected = sorted(set(mod.splitlines()) - ALLOWED_MODIFIED)
    r.check("no tracked file modified (except allowed: %s)" % sorted(ALLOWED_MODIFIED), not unexpected, unexpected)
    rc, tracked = git("ls-files", "--", "iitk-3d-map-main/", "reference/")
    r.check("original folder and reference remain untracked", tracked == "", tracked)

    print_summary(r)
    return r


CONTRACTS_DIR = ROOT / "contracts"
CONTRACT_SCHEMAS = ["common", "node", "edge", "location", "default_blocked_edges", "graph_statistics",
                    "preprocessing_report", "route_request", "route_response", "algorithm_event", "api_envelope"]
CONTRACT_FIXTURES = ROOT / "tests" / "fixtures" / "contracts"


def step_c():
    """Cheap Step C checks: protected data, schemas parse, fixtures validate, docs tables current."""
    import json
    r = Results()
    print("Python  :", sys.version.split()[0])
    meta, sections = parse_checksums()
    manifest = parse_tree_manifest()
    ofiles = folder_files(ORIG_DIR)
    r.check("protected: ZIP SHA-256 equals CHECKSUMS.txt",
            sections["zip"]["iitk-3d-map-main.zip"] == sha256_file(ZIP_PATH))
    r.check("protected: original tree equals checksums/original_tree.sha256",
            {"iitk-3d-map-main/" + k: v[0] for k, v in ofiles.items()} == manifest)
    r.check("protected: reference copy identical to original tree", folder_files(REF_DIR) == ofiles)
    r.check("protected: data/original/campus.json equals CHECKSUMS.txt",
            sha256_file(DATA_ORIG) == sections["campus_json_copy"]["data/original/campus.json"])

    # schemas parse
    for name in CONTRACT_SCHEMAS:
        p = CONTRACTS_DIR / "schemas" / (name + ".schema.json")
        try:
            doc = json.loads(p.read_text(encoding="utf-8"))
            r.check("schema parses (draft 2020-12): " + name,
                    doc.get("$schema") == "https://json-schema.org/draft/2020-12/schema")
        except (OSError, ValueError) as exc:
            r.check("schema parses: " + name, False, str(exc))
    sys.path.insert(0, str(CONTRACTS_DIR))
    try:
        import validator
        import render_field_tables
    finally:
        sys.path.pop(0)

    # fixtures
    valid = sorted((CONTRACT_FIXTURES / "valid").glob("*.json"))
    r.check("valid fixtures present for every file contract",
            {p.stem for p in valid} >= set(CONTRACT_SCHEMAS) - {"common"})
    for p in valid:
        schema = "api_envelope" if p.stem == "api_envelope_success" else p.stem
        errs = validator.validate(json.loads(p.read_text(encoding="utf-8")), schema)
        r.check("valid fixture validates: " + p.name, not errs, errs[:2])
    invalid = sorted((CONTRACT_FIXTURES / "invalid").glob("*.json"))
    r.check("invalid fixtures present (>= 8)", len(invalid) >= 8, len(invalid))
    for p in invalid:
        errs = validator.validate(json.loads(p.read_text(encoding="utf-8")), p.stem.split("__")[0])
        r.check("invalid fixture rejected: " + p.name, bool(errs))

    # docs and types
    doc = ROOT / "docs" / "contracts.md"
    text = doc.read_text(encoding="utf-8") if doc.is_file() else ""
    r.check("docs/contracts.md field tables are current", bool(text) and render_field_tables.updated_doc(text) == text)
    r.check("contracts/campuspath.d.ts exists", (CONTRACTS_DIR / "campuspath.d.ts").is_file())

    # scope and git
    for d in ("tests/oracle", "data/processed", "preprocessing/campuspath_prep"):
        extra = [p.name for p in (ROOT / d).iterdir() if p.name != ".gitkeep" and not STEP_C_ALLOWED[d](p)]
        r.check("no unexpected files in %s (accepted deliverables allowed)" % d, not extra, extra)
    for d, ok in ACCEPTED_TOP.items():
        names = sorted(p.name for p in (ROOT / d).iterdir())
        r.check("%s/ contains only accepted entries" % d, set(names) <= ok and "README.md" in names, names)
    rc, staged = git("diff", "--cached", "--name-only")
    r.check("nothing staged", staged == "", staged)
    rc, mod = git("diff", "--name-only")
    unexpected = sorted(set(mod.splitlines()) - ALLOWED_MODIFIED)
    r.check("no tracked file modified (except allowed: %s)" % sorted(ALLOWED_MODIFIED), not unexpected, unexpected)
    rc, _ = git("merge-base", "--is-ancestor", meta.get("initial_commit", ""), "HEAD")
    r.check("initial commit is an ancestor of HEAD", rc == 0)
    print_summary(r)
    return r


def print_summary(r):
    print("\nSummary: %d passed, %d failed, %d skipped (total %d)"
          % (r.passed, r.failed, r.skipped, r.passed + r.failed + r.skipped))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--step", choices=list("ABC"), help="run verification for a step")
    ap.add_argument("--write-baseline", action="store_true",
                    help="create checksums/original_tree.sha256 and CHECKSUMS.txt once")
    ap.add_argument("--force", action="store_true", help="allow --write-baseline to overwrite")
    args = ap.parse_args()
    if args.write_baseline:
        return write_baseline(args.force)
    if args.step == "A":
        return 1 if step_a().failed else 0
    if args.step == "B":
        return 1 if step_b().failed else 0
    if args.step == "C":
        return 1 if step_c().failed else 0
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())

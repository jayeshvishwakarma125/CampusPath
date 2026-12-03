"""Protected inputs are byte-identical to the Step A baseline (CHECKSUMS.txt, checksums/original_tree.sha256)."""
import hashlib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def checksums():
    section, out = None, {}
    for line in (ROOT / "CHECKSUMS.txt").read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            section = line[3:].strip()
        elif line and not line.startswith("#"):
            h, _, p = line.partition("  ")
            out[(section, p)] = h
    return out


class ProtectedData(unittest.TestCase):
    def test_dataset_copy_and_zip(self):
        c = checksums()
        self.assertEqual(sha(ROOT / "data" / "original" / "campus.json"), c[("campus_json_copy", "data/original/campus.json")])
        self.assertEqual(sha(ROOT / "iitk-3d-map-main.zip"), c[("zip", "iitk-3d-map-main.zip")])

    def test_original_and_reference_trees(self):
        manifest = {}
        for line in (ROOT / "checksums" / "original_tree.sha256").read_text(encoding="utf-8").splitlines():
            h, _, p = line.partition("  ")
            manifest[p] = h
        for base in (ROOT / "iitk-3d-map-main", ROOT / "reference" / "iitk-3d-map-main"):
            if not base.is_dir():
                self.skipTest("%s not present" % base.name)
            files = {"iitk-3d-map-main/" + p.relative_to(base).as_posix(): sha(p) for p in base.rglob("*") if p.is_file()}
            self.assertEqual(files, manifest, base)


if __name__ == "__main__":
    unittest.main()

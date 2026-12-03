"""CampusPath geographical preprocessing (Phase 1 Step E). Standard library only."""
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
ANALYSIS = ROOT / "preprocessing" / "analysis"
if str(ANALYSIS) not in sys.path:
    sys.path.insert(0, str(ANALYSIS))   # reuse the Step B rule implementations

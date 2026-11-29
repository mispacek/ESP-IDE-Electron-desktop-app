"""Compatibility entry point: the small library is now edited directly, not built."""
import ast
from pathlib import Path

path = Path(__file__).resolve().parent / "lib" / "espide_dashboard.py"
source = path.read_bytes()
ast.parse(source)
if len(source) >= 10000:
    raise SystemExit("Dashboard library must remain below 10,000 bytes")
print("Dashboard library:", len(source), "bytes; standalone source, no generation")

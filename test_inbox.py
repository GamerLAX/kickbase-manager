"""Selbsttest für inbox.py: python test_inbox.py"""
from datetime import datetime

from inbox import market_day, merge, uploaded_at

assert market_day(datetime(2026, 12, 21, 22, 30)) == "2026-12-21"
assert market_day(datetime(2026, 12, 22, 0, 30)) == "2026-12-21"   # nach Mitternacht noch Stand vom 21.
assert market_day(datetime(2026, 12, 22, 21, 59)) == "2026-12-21"
assert uploaded_at("2026-12-21T22-35-10_0_rec.mp4") == datetime(2026, 12, 21, 22, 35, 10)

m = {"snapshots": [{"date": "2026-12-20", "players": [{"name": "A", "mv": 1}]}]}
merge(m, {"date": "2026-12-21", "budget": 5, "players": [{"name": "A", "mv": 2, "own": True}]})
merge(m, {"date": "2026-12-21", "players": [{"name": "A", "mv": 3, "own": True}, {"name": "B", "mv": 4}]})
day = m["snapshots"][-1]
assert [s["date"] for s in m["snapshots"]] == ["2026-12-20", "2026-12-21"]
assert day["budget"] == 5 and {p["name"]: p["mv"] for p in day["players"]} == {"A": 3, "B": 4}

for bad in ({"name": "X", "mv": "1,2 Mio"}, {"name": "X", "mv": 5, "status": "müde"}, {"mv": 5}):
    try:
        merge(m, {"date": "2026-12-21", "players": [bad]})
        raise SystemExit(f"hätte abgelehnt werden müssen: {bad}")
    except AssertionError:
        pass
# Stücke werden in der richtigen Reihenfolge zusammengesetzt, andere Dateien bleiben
import tempfile
from pathlib import Path
from inbox import assemble
d = Path(tempfile.mkdtemp())
for name, data in [("v.mp4.part002", b"BB"), ("v.mp4.part001", b"AA"), ("v.mp4.part010", b"CC"), ("s.png", b"P")]:
    (d / name).write_bytes(data)
(d / "out").mkdir()
got = assemble(sorted(p for p in d.iterdir() if p.is_file()), d / "out")
assert [p.name for p in got] == ["s.png", "v.mp4"], got
assert (d / "out" / "v.mp4").read_bytes() == b"AABBCC"
print("ok")

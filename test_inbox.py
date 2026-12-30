"""Selbsttest für inbox.py: python test_inbox.py"""
import json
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

for bad in ({"name": "X", "mv": "1,2 Mio"}, {"name": "X", "mv": 5, "status": "müde"}, {"mv": 5}, {"name": "X", "mv": 5, "seller": "Nico"}, {"name": "X", "mv": 5, "arrow": "↗"}):
    try:
        merge(m, {"date": "2026-12-21", "players": [bad]})
        raise SystemExit(f"hätte abgelehnt werden müssen: {bad}")
    except AssertionError:
        pass
# Liga-Trennung: eindeutiger Name -> diese Liga; unklar -> pending; nie in eine andere Liga
from inbox import DISCARD, add_snaps, apply_answers
mk = {"leagues": {"Sunday League": {"snapshots": [], "bids": []}, "Bürojungs": {"snapshots": [], "bids": []}}, "pending": []}
day = lambda league, name, **extra: {"date": "2026-12-21", "league": league, "players": [{"name": name, "mv": 100, "own": True}], **extra}
add_snaps(mk, [day("sunday  league", "A", budget=-5, bids=[{"name": "X", "amount": 7}]),
               day("Bürojungs", "B"), day("Sunday Leag", "C"), day(None, "D")], "t")
assert [p["name"] for p in mk["leagues"]["Sunday League"]["snapshots"][0]["players"]] == ["A"]
assert mk["leagues"]["Sunday League"]["snapshots"][0]["budget"] == -5
assert mk["leagues"]["Sunday League"]["bids"] == [{"name": "X", "amount": 7}]
assert [p["name"] for p in mk["leagues"]["Bürojungs"]["snapshots"][0]["players"]] == ["B"]
assert [p["snapshot"]["players"][0]["name"] for p in mk["pending"]] == ["C", "D"]
assert "league" not in mk["leagues"]["Sunday League"]["snapshots"][0]

# lange u-Ketten und von der App abgekürzte Namen werden erkannt, mehrdeutige nicht
from inbox import resolve
lg = {"leagues": dict.fromkeys(["Serhou Guirassiuuuuuuuuuu Liga", "Buli 2027", "Liga 1", "Liga 11", "Testliga A", "Testliga B"])}
assert resolve(lg, "Serhou Guirassiuuuuu Liga") == resolve(lg, "SERHOU GUIRASSIUUU…") == "Serhou Guirassiuuuuuuuuuu Liga"
assert resolve(lg, "Buli 2027") == "Buli 2027" and resolve(lg, "Buli 2026") is None
assert resolve(lg, "Liga 1") == "Liga 1" and resolve(lg, "Liga 11") == "Liga 11"
assert resolve(lg, "Testliga…") is None and resolve(lg, "Serhou") is None and resolve(lg, "…") is None

# zweites Video am selben Tag: Verkauftes und Abgelaufenes verschwindet, Details bleiben, gleiche Nachnamen bleiben getrennt
from inbox import combine
who = lambda ps: sorted((p["name"], p.get("team"), bool(p.get("own"))) for p in ps)
old = [{"name": "Götze", "team": "SCP", "mv": 3, "own": True, "avg": 57}, {"name": "Laimer", "team": "FCB", "mv": 11, "own": True},
       {"name": "Weg", "team": "HSV", "mv": 1}, {"name": "Neu", "team": "BVB", "mv": 2, "avg": 88, "seller": "kickbase", "status": "verletzt"}]
got = combine(old, [{"name": "Götze", "team": "SCP", "mv": 3, "own": True}, {"name": "Neu", "team": "BVB", "mv": 2, "own": True}, {"name": "Götze", "team": "SGE", "mv": 2}])
assert who(got) == [("Götze", "SCP", True), ("Götze", "SGE", False), ("Neu", "BVB", True)], got   # Laimer verkauft, "Weg" abgelaufen
assert got[0]["avg"] == 57 and got[1]["avg"] == 88 and "avg" not in got[2]
assert "seller" not in got[1] and "status" not in got[1]
few = combine([{"name": f"S{i}", "mv": 1, "own": True} for i in range(10)], [{"name": "S1", "mv": 9, "own": True}])
assert len(few) == 10 and next(p for p in few if p["name"] == "S1")["mv"] == 9   # nur ein Ausschnitt: ergänzen statt ersetzen

# Gebote merken: dasselbe Gebot nur einmal, zurückgezogen nur vor Ablauf und wenn der Spieler nicht im Kader ist; Kaufpreis aus dem Gewinn
from inbox import place
lm = {"leagues": {}}
bid = lambda name, amount, exp: {"name": name, "amount": amount, "expires_at": exp}
place(lm, {"date": "2026-12-21", "uploaded": "2026-12-22T10:00:00", "players": [{"name": "K", "mv": 5, "seller": "kickbase"}, {"name": "O", "mv": 100, "own": True, "gain": -20}],
           "bids": [bid("K", 5, "2026-12-23T04:59:00"), bid("Z", 6, "2026-12-23T09:00:00"), bid("A", 7, "2026-12-22T21:00:00"), bid("W", 8, "2026-12-24T09:00:00")]}, "L")
place(lm, {"date": "2026-12-22", "uploaded": "2026-12-22T22:30:00", "players": [{"name": "W", "mv": 8, "own": True}], "bids": [bid("K", 9, "2026-12-23T04:21:00")]}, "L")
lg1 = lm["leagues"]["L"]
assert {e["name"]: (e["amount"], e.get("withdrawn", False), e.get("seller")) for e in lg1["bid_log"]} == {"K": (9, False, "kickbase"), "Z": (6, True, None), "A": (7, False, None), "W": (8, False, None)}, lg1["bid_log"]
assert [b["name"] for b in lg1["bids"]] == ["K"] and "uploaded" not in lg1["snapshots"][0]
assert lg1["snapshots"][0]["players"][1] == {"name": "O", "mv": 100, "own": True, "paid": 120}
assert lg1["seen"] == {"squad": "2026-12-22T22:30:00", "market": "2026-12-22T10:00:00", "bids": "2026-12-22T22:30:00"}   # Konto war nie zu sehen

# nur Gebote gezeigt -> Gebote ersetzt, Kader bleibt
add_snaps(mk, [{"date": "2026-12-21", "league": "Sunday League", "bids": []}], "t2")
assert mk["leagues"]["Sunday League"]["bids"] == [] and mk["leagues"]["Sunday League"]["snapshots"][0]["players"]

# ein ungültiger Stand ändert gar nichts, auch nicht die gültigen davor
before = json.dumps(mk)
try:
    add_snaps(mk, [day("Bürojungs", "E"), {"date": "2026-12-21", "league": "Bürojungs", "players": [{"name": "F", "mv": 1, "pos": "ST"}]}], "t3")
    raise SystemExit("ungültige Position hätte abgelehnt werden müssen")
except AssertionError:
    pass
assert json.dumps(mk) == before

# Antworten von der Seite: zuordnen, neue Liga anlegen, verwerfen; unbekannte IDs werden aufgeräumt
c, d = mk["pending"][0]["id"], mk["pending"][1]["id"]
mk["pending"].append({"id": "z", "league_read": None, "snapshot": day(None, "Z")})
assert sorted(apply_answers(mk, {c: "Sunday League", d: "Neue Liga", "z": DISCARD, "weg": "Sunday League"})) == sorted([c, d, "z", "weg"])
assert [p["name"] for p in mk["leagues"]["Sunday League"]["snapshots"][0]["players"]] == ["C"]   # der zugeordnete Kader ersetzt den vom selben Tag
assert mk["leagues"]["Neue Liga"]["snapshots"][0]["players"][0]["name"] == "D"
assert mk["pending"] == []

# Tipps aus einem Video-Text: nur bekannte Spieler und wörtliche Zitate, Zeitmarken im Transkript stören nicht
from inbox import VIDEO_TEXT, check_tips
text = "0:01\nKauft euch jetzt\n0:04\nunbedingt den Götze,\n1:02:03\nder steigt noch."
tip = lambda **k: {"name": "Götze", "kind": "buy", "quote": "Kauft euch jetzt unbedingt den Götze", **k}
good, bad = check_tips([tip(), tip(name="Goetze"), tip(kind="hold"), tip(quote="Verkauft den Götze"), tip(quote=""), tip(quote="x" * 161)], text, {"Götze"})
assert good == [tip()] and len(bad) == 5, (good, bad)
assert VIDEO_TEXT.search("2026-12-26T15-00-00_0_youtube_-a_b1234567.txt").group(1) == "-a_b1234567" and not VIDEO_TEXT.search("2026-12-26T15-00-00_0_rec.mp4")

# Untertitel vom PC: nur ungelesene Videos mit Text, deren Tipps noch zählen, neueste zuerst
from datetime import timezone
from inbox import open_subtitles
video = lambda tag: {"date": f"2026-12-{tag}T11:00:00+00:00"}
videos = {"alt": video(20), "a": video(27), "b": video(29), "gelesen": video(29), "ohne_tipps": video(29), "leer": video(29), "fehlt": video(29)}
subs = {v: {"text": "" if v == "leer" else "Text"} for v in videos if v != "fehlt"}
assert open_subtitles(videos, subs, {"gelesen": [tip()], "ohne_tipps": []}, datetime(2026, 12, 30, tzinfo=timezone.utc)) == ["b", "a"]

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

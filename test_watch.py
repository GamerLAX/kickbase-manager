"""Selbsttest für watch.py: python test_watch.py"""
import watch
from watch import WAIT, verdict

item = lambda title, url="https://www.youtube.com/watch?v=x", text="": {"title": title, "url": url, "text": text}
ok = {"seconds": 600, "upcoming": False}
assert verdict(item("Kickbase: Die besten Kauftipps"), ok) is None
assert verdict(item("Kickbase Tipps", "https://www.youtube.com/shorts/x"), ok) == "Short"
assert verdict(item("Kickbase Tipps"), {"seconds": 59, "upcoming": False}).startswith("zu kurz")
assert verdict(item("Kickbase Tipps"), {"seconds": 600, "upcoming": True}) == WAIT
assert verdict(item("Neuer Kickbase-Kurs: Trailer"), ok).startswith("Trailer")
assert verdict(item("Mein Urlaub in Rom"), ok) == "kein Kickbase-/Fußball-Thema"
assert verdict(item("Neues Video", text="Heute geht es um Marktwerte und Bundesliga"), ok) is None

# --seen markiert ohne Doppelte, in einer Temp-Datei statt der echten
import tempfile, pathlib
watch.SEEN = pathlib.Path(tempfile.mkdtemp()) / "seen.json"
watch.mark(["a", "b"]); watch.mark(["b", "c"])
assert watch.load()["videos"] == ["a", "b", "c"]
print("ok")

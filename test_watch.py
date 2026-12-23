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

# --store: nur ungesehene Videos aus dem Speicher, ohne Netz; Shorts werden aussortiert
import contextlib, io, json
v = lambda title, url: {"source": "Kanal", "title": title, "text": "", "url": url, "date": "2026-12-22T10:00:00+00:00"}
watch.STORE = watch.SEEN.with_name("store.json")
watch.STORE.write_text(json.dumps({"a": v("Kickbase alt", "https://youtu.be/a"), "n": v("Kickbase neu", "https://youtu.be/n"),
                                   "s": v("Kickbase", "https://www.youtube.com/shorts/s")}), "utf-8")
watch.get = None  # jeder Netzabruf würde hier abstürzen
with contextlib.redirect_stdout(io.StringIO()) as buf:
    watch.check_store()
got = json.loads(buf.getvalue())
assert [x["id"] for x in got["candidates"]] == ["n"] and [x["id"] for x in got["dropped"]] == ["s"]
assert got["ids_to_mark_seen"] == ["n", "s"]
print("ok")

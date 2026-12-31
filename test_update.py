"""Selbsttest für update.py: python test_update.py"""
from datetime import datetime, timedelta, timezone

from update import NEWS_RULES, add_checked, match_items, name_patterns, next_kickoff, phase

T = lambda s: datetime.fromisoformat(s).replace(tzinfo=timezone.utc)
# Spieltage: 14 am 18.12., Winterpause, 15 am 08.01., 16 am 15.01., LSP, 17 am 05.02.
MDS = [(14, T("2026-12-18T19:30"), T("2026-12-20T16:30")), (15, T("2027-01-08T19:30"), T("2027-01-10T16:30")),
       (16, T("2027-01-15T19:30"), T("2027-01-17T16:30")), (17, T("2027-02-05T19:30"), T("2027-02-07T16:30"))]

p = phase(MDS, T("2026-12-21T12:00"))
assert p["type"] == "pause" and p["pause"] == "winterpause" and p["days_to_restart"] == 18, p
assert phase(MDS, T("2027-01-09T12:00"))["type"] == "spielbetrieb"
p = phase(MDS, T("2027-01-16T12:00"))  # läuft gerade, danach LSP
assert p["type"] == "vor_pause" and p["pause"] == "lsp", p
assert phase(MDS, T("2027-01-25T12:00"))["pause"] == "lsp"
assert phase(MDS, T("2027-03-01T12:00"))["type"] == "saisonende"
assert next_kickoff(MDS, T("2026-12-21T12:00")) == MDS[[m[1] > T("2026-12-21T12:00") for m in MDS].index(True)][1].isoformat()
assert next_kickoff(MDS, T("2027-01-16T12:00")) > "2027-01-16T12:00" and next_kickoff(MDS, T("2027-03-01T12:00")) is None

pats = name_patterns(["Harry Kane", "Jamal Musiala", "Thomas Müller", "Gerd Müller"])
now = datetime.now(timezone.utc)
item = lambda title, text="": {"source": "x", "title": title, "text": text, "url": "u", "date": now}
hits = match_items([item("Kane trifft doppelt. Musiala fällt mit Muskelfaserriss aus")], pats, NEWS_RULES, "neutral")
assert hits["Jamal Musiala"][0]["kind"] == "injury", hits
assert hits["Harry Kane"][0]["kind"] == "neutral", hits  # Verletzung im anderen Satz zählt nicht
assert "Thomas Müller" not in match_items([item("Müller verletzt")], pats, NEWS_RULES, "neutral")  # Nachname doppelt
hits = match_items([item("Musiala jetzt verkaufen!"), item("Kane: Kauftipp der Woche")], pats, [], "mention")
assert hits["Jamal Musiala"][0]["kind"] == hits["Harry Kane"][0]["kind"] == "mention", hits  # ungeprüft ist nie ein Tipp
# Gegner: schwacher Gegner zu Hause ist leicht, starker auswärts schwer; gespielte Spiele zählen nur für die Stärke
from update import fixtures
def game(md, day, h, a, res=None):
    return {"matchDateTimeUTC": f"2027-01-{day:02}T14:30:00Z", "group": {"groupOrderID": md}, "matchIsFinished": res is not None,
            "team1": {"teamId": h, "shortName": "H"}, "team2": {"teamId": a, "shortName": "A"},
            "matchResults": [{"resultTypeID": 2, "pointsTeam1": res[0], "pointsTeam2": res[1]}] if res else []}
fx = fixtures([game(1, 1, 40, 80, (3, 0)), game(3, 20, 80, 7), game(2, 10, 7, 80), game(4, 27, 40, 7)], T("2027-01-05T00:00"))
assert [(g["md"], g["opp"], g["home"]) for g in fx["BVB"]] == [(2, "FCU", True), (3, "FCU", False), (4, "FCB", False)], fx
assert fx["BVB"][0]["ease"] == 1.2 and fx["BVB"][2]["ease"] == 0.8, fx

# Videos werden genau einmal gespeichert, alte fliegen raus, gezählt wird nur das Fenster
import json
import urllib.error
import update
from update import stored_items, transient, update_store
vid = lambda i, days_ago, title="Kane kaufen!": {"id": i, "source": "YT", "title": title, "text": "", "url": f"u{i}",
                                                 "date": now - timedelta(days=days_ago)}
store = {}
assert update_store(store, [vid("a", 1), vid("b", 6)], now) == ["a", "b"]
first = store["a"]["first_seen"]
assert update_store(store, [vid("a", 1), vid("c", 0)], now) == ["c"]        # a nicht doppelt
assert store["a"]["first_seen"] == first
assert update_store(store, [], now + timedelta(days=9)) == [] and "b" not in store   # älter als 14 Tage
assert [s["url"] for s in stored_items(store, now - timedelta(days=4))] == ["ua", "uc"]
hits = match_items(stored_items(store, now - timedelta(days=4)), pats, [], "mention")
assert len(hits["Harry Kane"]) == 2                                           # a und c, je einmal

# Geprüfte Tipps: ersetzen "erwähnt" aus demselben Video, Akzente egal, alte Videos und unbekannte Spieler zählen nicht
st = {"a": {**store["a"], "date": now.isoformat()}, "alt": {**store["a"], "url": "ualt", "date": (now - timedelta(days=8)).isoformat()}}
buy = lambda n: {"name": n, "kind": "buy", "quote": "Zitat"}
ch = add_checked({"Hložek": [{"url": "ua", "kind": "mention"}, {"url": "anderes", "kind": "mention"}]}, st,
                 {"a": [buy("Hlozek"), buy("Kane"), buy("Niemand")], "alt": [buy("Kane")], "weg": [buy("Kane")]}, ["Hložek", "Kane"], now - timedelta(days=7))
assert [(e["url"], e["kind"]) for e in ch["Hložek"]] == [("anderes", "mention"), ("ua", "buy")] and [e["url"] for e in ch["Kane"]] == ["ua"] and len(ch) == 2, ch

# Untertitel: werden an den Text gehängt, ein Beleg-Satz wird gezeigt
subs = {"a": {"text": "Kane müsst ihr kaufen. Kane auf jeden Fall kaufen!"}}
its = stored_items({"a": store["a"]}, now - timedelta(days=4), subs)
h = match_items([{**its[0], "title": "Video"}], pats, [], "mention")["Harry Kane"][0]
assert h["quote"].startswith("Kane müsst ihr kaufen"), h
# Kleingeschriebene Treffer sind normale Wörter, keine Spieler
p2 = name_patterns(["Patrik Schick", "Max Raum"])
h2 = match_items([item("Video", "Das sieht schick aus. Schick ist ein Nobrainer. RAUM würde ich gehen lassen.")],
                 p2, [], "mention")
assert h2["Patrik Schick"][0]["quote"].startswith("Schick ist") and "Max Raum" in h2, h2
assert "Patrik Schick" not in match_items([item("Das sieht schick aus")], p2, [], "mention")


# Akzente und Untertitel-Schreibweisen
p3 = name_patterns(["Díaz", "Pavlović", "Grønbæk", "Müller"])
h3 = match_items([item("Video", "Dias ist ein Nobrainer. Pavlovic verkaufen. Gronbæk läuft. Müller auch.")], p3, [], "mention")
assert set(h3) == {"Díaz", "Pavlović", "Grønbæk", "Müller"}, h3


def test_transcripts():
    import transcripts as tr
    from youtube_transcript_api import _errors as yte
    store_t = {"l": {"date": "2026-12-21T12:00:00+00:00"}, "n": {"date": "2026-12-21T10:00:00+00:00"},
               "o": {"date": "2026-12-20T10:00:00+00:00"}, "x": {"date": "2026-12-19T10:00:00+00:00"}}
    tx = {"weg": {"text": "alt"}}

    def fake(vid):
        if vid == "l":
            raise ValueError("Livestream läuft noch")        # einzelnes Video: überspringen, weitermachen
        if vid == "o":
            raise yte.TranscriptsDisabled(vid)
        if vid == "x":
            raise ConnectionError("offline")
        return f"text {vid}"
    got, _ = tr.run(store_t, tx, fetch=fake)
    assert got == 1 and tx["n"]["text"] == "text n"           # neuestes zuerst
    assert tx["o"]["error"] == "TranscriptsDisabled"           # ohne Untertitel: vermerkt, nicht erneut
    assert "x" not in tx and "weg" not in tx                   # Netzfehler: später erneut; alte Einträge raus
    assert tr.todo(store_t, tx) == ["l", "x"]                  # beide werden später erneut versucht


def test_gemini():
    """Nur frische Videos; 403 und Zeitüberschreitung überspringen ein Video, eine abgebrochene Mitschrift zählt nicht, 429 beendet den Lauf."""
    import io
    import transcripts as tr
    since = datetime(2026, 12, 20, tzinfo=timezone.utc)
    videos = {v: {"date": f"2026-12-{tag}T10:00:00+00:00"} for v, tag in [("privat", 29), ("halb", 28), ("lang", 28), ("gut", 27), ("limit", 26), ("danach", 25), ("alt", 10)]}
    asked = []

    def urlopen(req, timeout):
        v = json.loads(req.data)["contents"][0]["parts"][0]["file_data"]["file_uri"].split("=")[1]
        asked.append(v)
        if v == "lang":
            raise TimeoutError
        if v in ("privat", "limit"):
            raise urllib.error.HTTPError("u", 403 if v == "privat" else 429, "", {}, None)
        return io.BytesIO(json.dumps({"candidates": [{"finishReason": "MAX_TOKENS" if v == "halb" else "STOP",
                                                      "content": {"parts": [{"text": "Kane kaufen"}]}}]}).encode())
    old, tr.urllib.request.urlopen = tr.urllib.request.urlopen, urlopen
    try:
        tx = {}
        got, msgs = tr.run(videos, tx, tr.fetch_gemini, since=since)
    finally:
        tr.urllib.request.urlopen = old
    assert asked == ["privat", "halb", "lang", "gut", "limit"] and got == 1 and list(tx) == ["gut"] and len(msgs) == 4, (asked, tx, msgs)


test_gemini()

import importlib.util
# die Untertitel-Bibliothek gibt es nur auf dem PC (YouTube blockiert GitHub), deshalb dort ohne diesen Teil
if importlib.util.find_spec("youtube_transcript_api"):
    test_transcripts()
else:
    print("Untertitel-Test übersprungen (youtube-transcript-api fehlt)")

# Fehler: Limits/Netz werden wiederholt, 404 nicht; nach 3 Versuchen gibt get() auf
assert transient(urllib.error.HTTPError("u", 429, "", {}, None)) and transient(urllib.error.HTTPError("u", 503, "", {}, None))
assert not transient(urllib.error.HTTPError("u", 404, "", {}, None)) and transient(urllib.error.URLError("dns"))
calls = []
def flaky(req, timeout):
    calls.append(1)
    raise urllib.error.HTTPError("u", 429, "Too Many Requests", {}, None)
update.urllib.request.urlopen, orig = flaky, update.urllib.request.urlopen
try:
    update.get("https://x", sleep=lambda s: None)
    raise SystemExit("hätte aufgeben müssen")
except urllib.error.HTTPError:
    pass
finally:
    update.urllib.request.urlopen = orig
assert len(calls) == 3

# eine kaputte Quelle bricht den Lauf nicht ab, sondern landet in errors
from update import collect
errs = []
def boom():
    raise urllib.error.URLError("offline")
assert collect([("kaputt", boom), ("gut", lambda: [vid("z", 0)])], now - timedelta(days=1), errs)[0]["id"] == "z"
assert errs and errs[0].startswith("kaputt:")
print("ok")

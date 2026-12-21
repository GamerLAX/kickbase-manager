"""Selbsttest für update.py: python test_update.py"""
from datetime import datetime, timedelta, timezone

from update import CREATOR_RULES, NEWS_RULES, match_items, name_patterns, phase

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

pats = name_patterns(["Harry Kane", "Jamal Musiala", "Thomas Müller", "Gerd Müller"])
now = datetime.now(timezone.utc)
item = lambda title, text="": {"source": "x", "title": title, "text": text, "url": "u", "date": now}
hits = match_items([item("Kane trifft doppelt. Musiala fällt mit Muskelfaserriss aus")], pats, NEWS_RULES, "neutral")
assert hits["Jamal Musiala"][0]["kind"] == "injury", hits
assert hits["Harry Kane"][0]["kind"] == "neutral", hits  # Verletzung im anderen Satz zählt nicht
assert "Thomas Müller" not in match_items([item("Müller verletzt")], pats, NEWS_RULES, "neutral")  # Nachname doppelt
hits = match_items([item("Musiala jetzt verkaufen!"), item("Kane: Kauftipp der Woche")], pats, CREATOR_RULES, "mention")
assert hits["Jamal Musiala"][0]["kind"] == "sell" and hits["Harry Kane"][0]["kind"] == "buy", hits
print("ok")

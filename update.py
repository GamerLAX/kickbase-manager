"""Täglicher Datenjob: Spielplan (Pausen), News-RSS und YouTube-RSS -> data/signals.json.

Die Marktdaten (data/market.json) kommen nicht von hier, sondern aus deinen Markt-Videos.
Nur Standardbibliothek, damit der Job auf GitHub Actions ohne Installation läuft.
"""
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).parent
DATA = ROOT / "data"
OPENLIGADB = "https://api.openligadb.de/getmatchdata/bl1/{}"
BREAK_DAYS = 9  # so viele Tage ohne Spiel zwischen zwei Spieltagen = Pause
NEWS_DAYS, CREATOR_DAYS = 3, 4

A, M = "{http://www.w3.org/2005/Atom}", "{http://search.yahoo.com/mrss/}"
YT = "{http://www.youtube.com/xml/schemas/2015}"
NEWS_RULES = [
    ("injury", ("verletz", "fällt aus", "fehlt", "ausfall", "muskel", "kreuzband", "sperre", "gesperrt",
                "rote karte", "operation", "zwangspause", "angeschlagen", "fraglich", "krank", "bänder", "bruch")),
    ("lineup", ("startelf", "erste elf", "comeback", "rückkehr", "zurück im training", "stammplatz")),
]
# "verkauf" vor "kauf" prüfen, sonst ist jeder Verkaufstipp ein Kauftipp
CREATOR_RULES = [
    ("sell", ("verkauf", "sell", "loswerden", "abstoßen")),
    ("buy", ("kauf", "buy", "must have", "must-have", "schnapp", "pflicht")),
]


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (kickbase-manager)"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read()


# ---------- Spielplan / Pausen ----------

def season(now):
    return now.year if now.month >= 7 else now.year - 1


def matchdays(matches):
    """[(spieltag, erster Anstoß, letzter Anstoß)] sortiert, Zeiten in UTC."""
    days = {}
    for m in matches:
        t = datetime.fromisoformat(m["matchDateTimeUTC"].replace("Z", "+00:00"))
        days.setdefault(m["group"]["groupOrderID"], []).append(t)
    return [(md, min(ts), max(ts)) for md, ts in sorted(days.items())]


def pause_kind(last_kickoff):
    return "winterpause" if last_kickoff.month == 12 else "lsp"


def phase(mds, now):
    # ein Spieltag gilt bis ca. 3 h nach dem letzten Anstoß als laufend
    nxt = next((i for i, (_, _, end) in enumerate(mds) if end + timedelta(hours=3) > now), None)
    if nxt is None:
        return {"type": "saisonende", "label": "Saisonende"}
    md, start, end = mds[nxt]
    if now < start and (nxt == 0 or (start - mds[nxt - 1][2]).days >= BREAK_DAYS):
        kind = "sommerpause" if nxt == 0 else pause_kind(mds[nxt - 1][2])
        return {"type": "pause", "pause": kind, "days_to_restart": (start - now).days,
                "restart": start.isoformat(), "next_matchday": md}
    if nxt + 1 < len(mds) and (mds[nxt + 1][1] - end).days >= BREAK_DAYS:
        return {"type": "vor_pause", "pause": pause_kind(end), "days_to_break": max(0, (end - now).days),
                "next_matchday": md}
    return {"type": "spielbetrieb", "next_matchday": md, "days_to_matchday": max(0, (start - now).days)}


# ---------- News und Creator ----------

def rss_items(url):
    root = ET.fromstring(get(url))
    source = root.findtext("channel/title", url)
    for it in root.iter("item"):
        yield {"source": source, "title": it.findtext("title", ""), "text": it.findtext("description", ""),
               "url": it.findtext("link", ""), "date": parsedate_to_datetime(it.findtext("pubDate"))}


def youtube_id(handle):
    """Kanal-ID aus @handle, UC-ID oder beliebigem Kanal-Link."""
    m = re.search(r"(?:^|/channel/)(UC[\w-]{22})", handle)
    if m:
        return m.group(1)
    url = handle if handle.startswith("http") else f"https://www.youtube.com/@{handle.lstrip('@')}"
    html = get(url).decode("utf-8", "ignore")
    m = re.search(r'"(?:externalId|channelId)":"(UC[\w-]{22})"', html)
    if not m:
        raise ValueError(f"Kanal-ID für {handle} nicht gefunden")
    return m.group(1)


def youtube_items(handle):
    root = ET.fromstring(get(f"https://www.youtube.com/feeds/videos.xml?channel_id={youtube_id(handle)}"))
    source = root.findtext(A + "title", handle)
    for e in root.iter(A + "entry"):
        yield {"source": source, "id": e.findtext(YT + "videoId"), "title": e.findtext(A + "title", ""),
               "text": e.findtext(f"{M}group/{M}description", ""),
               "url": e.find(A + "link").get("href"), "date": datetime.fromisoformat(e.findtext(A + "published"))}


def name_patterns(names):
    # shortcut: Nachname allein zählt nur, wenn er eindeutig und >= 4 Zeichen ist; bei Fehltreffern Spitznamen-Liste ergänzen
    last = Counter(n.split()[-1].lower() for n in names)
    pats = {}
    for n in names:
        keys = [n.lower()]
        ln = n.split()[-1].lower()
        if len(ln) >= 4 and last[ln] == 1:
            keys.append(ln)
        pats[n] = re.compile(r"\b(" + "|".join(map(re.escape, keys)) + r")\b")
    return pats


def classify(text, rules, default):
    return next((k for k, words in rules if any(w in text for w in words)), default)


def match_items(items, pats, rules, default):
    """{spieler: [eintrag]} – klassifiziert nur die Sätze, in denen der Spieler vorkommt."""
    hits = {}
    for it in items:
        sentences = re.split(r"(?<=[.!?|])\s+", f"{it['title']}. {it['text']}".lower())
        for name, pat in pats.items():
            about = " ".join(s for s in sentences if pat.search(s))
            if about:
                hits.setdefault(name, []).append({"source": it["source"], "title": it["title"], "url": it["url"],
                                                  "date": it["date"].date().isoformat(),
                                                  "kind": classify(about, rules, default)})
    return hits


def collect(sources, since, errors):
    items = []
    for label, fetch in sources:
        try:
            items += [it for it in fetch() if it["date"] >= since]
        except Exception as e:  # eine kaputte Quelle soll den Lauf nicht abbrechen
            errors.append(f"{label}: {e}")
    return items


def main():
    cfg = json.loads((ROOT / "config.json").read_text("utf-8"))
    market = json.loads((DATA / "market.json").read_text("utf-8"))
    names = sorted({p["name"] for lg in market["leagues"].values() for s in lg["snapshots"][-3:] for p in s["players"]})
    now = datetime.now(timezone.utc)
    out = {"generated": now.isoformat(timespec="minutes"), "phase": None, "players": {}, "errors": []}

    try:
        out["phase"] = phase(matchdays(json.loads(get(OPENLIGADB.format(season(now))))), now)
    except Exception as e:
        out["errors"].append(f"Spielplan: {e}")

    pats = name_patterns(names)
    news = collect([(u, lambda u=u: rss_items(u)) for u in cfg["news"]], now - timedelta(days=NEWS_DAYS), out["errors"])
    vids = collect([(h, lambda h=h: youtube_items(h)) for h in cfg["youtube"]],
                   now - timedelta(days=CREATOR_DAYS), out["errors"])
    for key, hits in (("news", match_items(news, pats, NEWS_RULES, "neutral")),
                      ("creators", match_items(vids, pats, CREATOR_RULES, "mention"))):
        for name, entries in hits.items():
            out["players"].setdefault(name, {})[key] = entries

    (DATA / "signals.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
    print(f"{len(names)} Spieler, {len(news)} News, {len(vids)} Videos, Phase: {out['phase']}, Fehler: {out['errors']}")


if __name__ == "__main__":
    main()

"""Datenjob (alle 30 Minuten auf GitHub Actions): Spielplan (Pausen), News-RSS und YouTube-RSS -> data/signals.json.

YouTube-Videos werden einmal in data/creator_videos.json gespeichert (ID -> Titel, Beschreibung, Datum) und nie doppelt
gezählt; die Bewertung nutzt die gespeicherten Videos der letzten CREATOR_DAYS Tage. Fällt eine Quelle aus, bleibt der
gespeicherte Stand erhalten und der Fehler steht im Log und in signals.json.
Die Marktdaten (data/market.json) kommen nicht von hier, sondern aus deinen Markt-Videos.
Nur Standardbibliothek, damit der Job auf GitHub Actions ohne Installation läuft.
"""
import json
import re
import time
import unicodedata
import urllib.error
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
NEWS_DAYS, CREATOR_DAYS, TIP_DAYS, STORE_DAYS = 3, 4, 7, 14  # geprüfte Tipps gelten so lange wie eigene (score.js)
STORE = DATA / "creator_videos.json"
TRANSCRIPTS = DATA / "transcripts.json"
CHECKED = DATA / "checked_tips.json"
RETRIES = 3

A, M = "{http://www.w3.org/2005/Atom}", "{http://search.yahoo.com/mrss/}"
YT = "{http://www.youtube.com/xml/schemas/2015}"
NEWS_RULES = [
    ("injury", ("verletz", "fällt aus", "fehlt", "ausfall", "muskel", "kreuzband", "sperre", "gesperrt",
                "rote karte", "operation", "zwangspause", "angeschlagen", "fraglich", "krank", "bänder", "bruch")),
    ("lineup", ("startelf", "erste elf", "comeback", "rückkehr", "zurück im training", "stammplatz")),
]


def log(msg):
    print(f"[{datetime.now(timezone.utc).strftime('%H:%M:%S')}] {msg}", flush=True)


def transient(e):
    """Lohnt ein neuer Versuch? Limits (429), Serverfehler (5xx) und Netzwerkprobleme ja, 404 & Co. nicht."""
    if isinstance(e, urllib.error.HTTPError):
        return e.code == 429 or e.code >= 500
    return isinstance(e, (urllib.error.URLError, TimeoutError, ConnectionError))


def get(url, sleep=time.sleep):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (kickbase-manager)"})
    for attempt in range(1, RETRIES + 1):
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.read()
        except Exception as e:
            if attempt == RETRIES or not transient(e):
                raise
            log(f"Versuch {attempt} für {url} fehlgeschlagen ({e}), neuer Versuch")
            sleep(2 * attempt)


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


# OpenLigaDB-Vereins-ID -> Kürzel in Kickbase; nach Auf-/Abstieg ergänzen (fehlende stehen im Log)
TEAMS = {40: "FCB", 1635: "RBL", 9: "S04", 7: "BVB", 100: "HSV", 91: "SGE", 175: "TSG", 16: "VfB", 198: "SVE", 6: "B04",
         81: "M05", 65: "KOE", 134: "SVW", 31: "SCP", 112: "SCF", 95: "FCA", 87: "BMG", 80: "FCU"}


def fixtures(matches, now, n=3):
    """{Kürzel: die nächsten n Spiele mit Gegner und ease}. ease > 1 = leichter Gegner, aus dessen Punkten pro Spiel
    in dieser Saison (Durchschnittsgegner = 1) plus Heimvorteil, begrenzt auf 0,8 bis 1,2."""
    pts, games, nxt = Counter(), Counter(), {}
    for m in matches:
        final = next((r for r in m.get("matchResults", []) if r.get("resultTypeID") == 2), None)
        if m.get("matchIsFinished") and final:
            a, b = final["pointsTeam1"], final["pointsTeam2"]
            for t, d in ((m["team1"]["teamId"], a - b), (m["team2"]["teamId"], b - a)):
                games[t] += 1
                pts[t] += 3 if d > 0 else d == 0
    avg = sum(pts.values()) / sum(games.values()) if games else 0
    for m in sorted(matches, key=lambda m: m["matchDateTimeUTC"]):
        if m.get("matchIsFinished") or datetime.fromisoformat(m["matchDateTimeUTC"].replace("Z", "+00:00")) < now:
            continue
        h, a = m["team1"]["teamId"], m["team2"]["teamId"]
        for team, opp, home in ((h, a, True), (a, h, False)):
            strength = pts[opp] / games[opp] if games[opp] else avg
            ease = 1 + 0.12 * (avg - strength) + (0.04 if home else -0.04)
            nxt.setdefault(TEAMS.get(team, str(team)), []).append(
                {"md": m["group"]["groupOrderID"], "opp": TEAMS.get(opp, m["team2" if home else "team1"].get("shortName", "?")),
                 "home": home, "ease": round(min(1.2, max(0.8, ease)), 2)})
    return {t: v[:n] for t, v in nxt.items()}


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


def next_kickoff(mds, now):
    """Erster Anstoß des nächsten Spieltags, der noch nicht begonnen hat: bis dahin muss das Konto auf 0 sein."""
    return next((start.isoformat() for _, start, _ in mds if start > now), None)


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


# so schreiben die automatischen Untertitel manche Namen
ALIASES = {"Díaz": ["dias"]}


def fold(s):
    """Akzente weg ("Pavlović" -> "Pavlovic"), Länge und Großschreibung bleiben: Untertitel schreiben Namen ohne Akzente."""
    s = s.translate(str.maketrans("øØłŁđĐ", "oOlLdD"))
    return "".join((unicodedata.normalize("NFD", c)[0] if c.isalpha() else c) for c in s)


def name_patterns(names):
    # shortcut: Nachname allein zählt nur, wenn er eindeutig und >= 4 Zeichen ist; bei Fehltreffern Spitznamen-Liste ergänzen
    last = Counter(fold(n.split()[-1].lower()) for n in names)
    pats = {}
    for n in names:
        keys = [fold(n.lower()), *ALIASES.get(n, [])]
        ln = fold(n.split()[-1].lower())
        if len(ln) >= 4 and last[ln] == 1:
            keys.append(ln)
        pats[n] = re.compile(r"\b(" + "|".join(map(re.escape, keys)) + r")\b", re.IGNORECASE)
    return pats


def mentions(pat, sentence):
    """Nur großgeschriebene Treffer zählen: "Schick"/"SCHICK" ja, das Adjektiv "schick" nicht."""
    return any(m.group(0)[0].isupper() for m in pat.finditer(fold(sentence)))


def classify(text, rules, default):
    return next((k for k, words in rules if any(w in text for w in words)), default)


def match_items(items, pats, rules, default):
    """{spieler: [eintrag]} – ein Eintrag pro Quelle und Spieler, bewertet werden nur Sätze, in denen er vorkommt.
    News: ein Satz mit Ausfall-Wort reicht. Creator: ohne Regeln, also immer nur "erwähnt"; echte Tipps kommen aus
    add_checked. quote = ein Beleg-Satz für die Seite."""
    hits = {}
    for it in items:
        orig = re.split(r"(?<=[.!?|])\s+", f"{it['title']}. {it['text']}")
        low = [s.lower() for s in orig]
        for name, pat in pats.items():
            idx = [i for i, s in enumerate(orig) if mentions(pat, s)]
            if not idx:
                continue
            kind, quote = classify(" ".join(low[i] for i in idx), rules, default), orig[idx[0]]
            hits.setdefault(name, []).append({"source": it["source"], "title": it["title"], "url": it["url"],
                                              "date": it["date"].date().isoformat(), "kind": kind,
                                              "quote": quote.strip()[:160]})
    return hits


def add_checked(hits, store, checked, names, since):
    """Kauf- und Verkaufstipps, die Claude beim Lesen der Untertitel geprüft hat (data/checked_tips.json, Video-ID -> Tipps).
    Wörter wie "kaufen" im selben Satz reichen nicht: So wurden Rückblicke und Beispiele zu Tipps."""
    by = {fold(n.lower()): n for n in names}
    for vid, tips in checked.items():
        s = store.get(vid)
        if not s or datetime.fromisoformat(s["date"]) < since:
            continue
        for t in tips:
            name = by.get(fold(t["name"].lower()))
            if name:  # sonst gerade in keiner Liga zu sehen
                hits[name] = [e for e in hits.get(name, []) if e["url"] != s["url"]] + [
                    {"source": s["source"], "title": s["title"], "url": s["url"], "date": s["date"][:10], "kind": t["kind"], "quote": t["quote"]}]
    return hits


def collect(sources, since, errors):
    items = []
    for label, fetch in sources:
        try:
            items += [it for it in fetch() if it["date"] >= since]
        except Exception as e:  # eine kaputte Quelle soll den Lauf nicht abbrechen
            errors.append(f"{label}: {e}")
            log(f"FEHLER {label}: {e}")
    return items


def update_store(store, items, now):
    """Neue Videos genau einmal aufnehmen, alte (> STORE_DAYS) entfernen. Gibt die neuen IDs zurück."""
    new = []
    for it in items:
        if it["id"] and it["id"] not in store:
            store[it["id"]] = {"source": it["source"], "title": it["title"], "text": it["text"][:2000], "url": it["url"],
                               "date": it["date"].isoformat(), "first_seen": now.isoformat(timespec="minutes")}
            new.append(it["id"])
    for vid in [v for v, s in store.items() if datetime.fromisoformat(s["date"]) < now - timedelta(days=STORE_DAYS)]:
        del store[vid]
    return new


def stored_items(store, since, transcripts=None):
    """Gespeicherte Videos im Zeitfenster; vorhandene Untertitel (transcripts.py, vom PC) werden an den Text gehängt."""
    transcripts = transcripts or {}
    return [{**s, "date": datetime.fromisoformat(s["date"]),
             "text": f"{s['text']} {transcripts.get(vid, {}).get('text', '')}".strip()}
            for vid, s in store.items() if datetime.fromisoformat(s["date"]) >= since]


def write_if_changed(path, data, ignore=()):
    """Nur schreiben, wenn sich mehr als die ignorierten Felder ändern: so gibt es nicht alle 30 Minuten einen Commit."""
    if path.exists():
        old = json.loads(path.read_text("utf-8"))
        if {k: v for k, v in old.items() if k not in ignore} == {k: v for k, v in data.items() if k not in ignore}:
            return False
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    return True


def main():
    cfg = json.loads((ROOT / "config.json").read_text("utf-8"))
    market = json.loads((DATA / "market.json").read_text("utf-8"))
    store = json.loads(STORE.read_text("utf-8")) if STORE.exists() else {}
    names = sorted({p["name"] for lg in market["leagues"].values() for s in lg["snapshots"][-3:] for p in s["players"]})
    now = datetime.now(timezone.utc)
    out = {"generated": now.isoformat(timespec="minutes"), "phase": None, "fixtures": {}, "players": {}, "errors": []}

    try:
        matches = json.loads(get(OPENLIGADB.format(season(now))))
        mds = matchdays(matches)
        out["phase"] = {**phase(mds, now), "kickoff": next_kickoff(mds, now)}
        out["fixtures"] = fixtures(matches, now)
        missing = {p["team"] for lg in market["leagues"].values() for s in lg["snapshots"][-1:] for p in s["players"]
                   if p.get("team") and p["team"] not in out["fixtures"]}
        if missing:
            log(f"Ohne Spielplan (Kürzel in TEAMS ergänzen?): {sorted(missing)}")
    except Exception as e:
        out["errors"].append(f"Spielplan: {e}")
        log(f"FEHLER Spielplan: {e}")

    pats = name_patterns(names)
    news = collect([(u, lambda u=u: rss_items(u)) for u in cfg["news"]], now - timedelta(days=NEWS_DAYS), out["errors"])
    fetched = collect([(h, lambda h=h: youtube_items(h)) for h in cfg["youtube"]],
                      now - timedelta(days=STORE_DAYS), out["errors"])
    new = update_store(store, fetched, now)
    for vid in new:
        log(f"Neues Video: {store[vid]['source']} – {store[vid]['title']}")
    transcripts = json.loads(TRANSCRIPTS.read_text("utf-8")) if TRANSCRIPTS.exists() else {}
    vids = stored_items(store, now - timedelta(days=CREATOR_DAYS), transcripts)
    since = now - timedelta(days=CREATOR_DAYS)
    with_subs = sum(1 for v, s in store.items() if transcripts.get(v, {}).get("text") and datetime.fromisoformat(s["date"]) >= since)
    log(f"{with_subs} von {len(vids)} zählenden Videos mit Untertiteln")
    checked = json.loads(CHECKED.read_text("utf-8")) if CHECKED.exists() else {}
    creators = add_checked(match_items(vids, pats, [], "mention"), store, checked, names, now - timedelta(days=TIP_DAYS))
    for key, hits in (("news", match_items(news, pats, NEWS_RULES, "neutral")),
                      ("creators", creators)):
        for name, entries in hits.items():
            out["players"].setdefault(name, {})[key] = entries

    write_if_changed(STORE, store)
    changed = write_if_changed(DATA / "signals.json", out, ignore=("generated",))
    log(f"{len(names)} Spieler, {len(news)} News, {len(new)} neue Videos ({len(vids)} zählen), "
        f"Phase: {(out['phase'] or {}).get('type')}, Fehler: {len(out['errors'])}, signals.json {'geändert' if changed else 'unverändert'}")


if __name__ == "__main__":
    main()

"""Kanal-Wächter: findet neue Videos der Kanäle in channels.txt und sortiert Offensichtliches aus.

  python watch.py               neue Videos als JSON ausgeben (candidates = inhaltlich prüfen, dropped = aussortiert)
  python watch.py --store       dasselbe ohne YouTube-Abruf, aus data/creator_videos.json (für die Claude-Cloud)
  python watch.py --seen ID ... Videos als gesehen markieren, erst NACH der Meldung aufrufen

Ein neuer Kanal wird beim ersten Lauf still eingelesen, damit seine alten Videos nicht gemeldet werden.
Die inhaltliche Bewertung und die Meldung als GitHub-Issue macht die geplante Claude-Aufgabe.
"""
import json
import re
import sys

from update import DATA, ROOT, STORE, get, youtube_id, youtube_items

SEEN = DATA / "seen.json"
MIN_SECONDS = 180
TOPIC = ("kickbase", "bundesliga", "marktwert", "transfer", "aufstellung", "startelf", "spieltag", "fußball",
         "fussball", "football", "kader", "tipps", "manager", "verletz")
NOISE = ("trailer", "teaser", "ankündigung", "coming soon", "gewinnspiel", "giveaway")
WAIT = "wait"  # Premiere/Livestream noch nicht gestartet: nicht als gesehen markieren, später erneut prüfen


def channels():
    lines = (ROOT / "channels.txt").read_text("utf-8").splitlines()
    return [l.strip() for l in lines if l.strip() and not l.lstrip().startswith("#")]


def load():
    return json.loads(SEEN.read_text("utf-8")) if SEEN.exists() else {"channels": [], "videos": []}


def save(seen):
    seen["videos"] = seen["videos"][-3000:]
    SEEN.write_text(json.dumps(seen, indent=1), "utf-8")


def video_facts(vid):
    html = get(f"https://www.youtube.com/watch?v={vid}").decode("utf-8", "ignore")
    m = re.search(r'"lengthSeconds":"(\d+)"', html)
    return {"seconds": int(m.group(1)) if m else None, "upcoming": '"isUpcoming":true' in html}


def verdict(item, facts):
    """None = Kandidat, sonst Grund fürs Aussortieren."""
    title = item["title"].lower()
    if facts["upcoming"]:
        return WAIT
    if "/shorts/" in item["url"]:
        return "Short"
    if facts["seconds"] is not None and facts["seconds"] < MIN_SECONDS:
        return f"zu kurz ({facts['seconds']} s)"
    if any(w in title for w in NOISE):
        return "Trailer/Ankündigung/Gewinnspiel"
    if not any(w in f"{title} {item['text'].lower()}" for w in TOPIC):
        return "kein Kickbase-/Fußball-Thema"
    return None


def check():
    seen = load()
    known = set(seen["videos"])
    out = {"candidates": [], "dropped": [], "new_channels": [], "errors": []}
    for link in channels():
        try:
            cid = youtube_id(link)
            items = list(youtube_items(cid))
        except Exception as e:
            out["errors"].append(f"{link}: {e}")
            continue
        if cid not in seen["channels"]:
            seen["channels"].append(cid)
            seen["videos"] += [it["id"] for it in items]
            out["new_channels"].append(items[0]["source"] if items else link)
            continue
        for it in items:
            if it["id"] in known:
                continue
            try:
                facts = video_facts(it["id"])
            except Exception as e:
                out["errors"].append(f"{it['url']}: {e}")
                continue
            why = verdict(it, facts)
            if why == WAIT:
                continue
            entry = {"id": it["id"], "channel": it["source"], "title": it["title"], "url": it["url"],
                     "date": it["date"].date().isoformat(),
                     "minutes": round(facts["seconds"] / 60) if facts["seconds"] else None}
            if why:
                out["dropped"].append({**entry, "reason": why})
            else:
                out["candidates"].append({**entry, "description": it["text"][:1000]})
    save(seen)  # speichert nur neu eingelesene Kanäle; gemeldete Videos markiert erst --seen
    out["ids_to_mark_seen"] = [v["id"] for v in out["candidates"] + out["dropped"]]
    print(json.dumps(out, ensure_ascii=False, indent=1))


def check_store():
    """Die Cloud darf YouTube nicht abrufen; update.py auf GitHub sammelt die Videos aber schon alle 30 Minuten.
    shortcut: Länge und "Premiere startet erst noch" sind hier unbekannt; dafür bräuchte die Cloud Zugriff auf youtube.com"""
    known, out = set(load()["videos"]), {"candidates": [], "dropped": [], "new_channels": [], "errors": []}
    for vid, v in json.loads(STORE.read_text("utf-8")).items():
        if vid in known:
            continue
        why = verdict(v, {"seconds": None, "upcoming": False})
        entry = {"id": vid, "channel": v["source"], "title": v["title"], "url": v["url"], "date": v["date"][:10], "minutes": None}
        if why:
            out["dropped"].append({**entry, "reason": why})
        else:
            out["candidates"].append({**entry, "description": v["text"][:1000]})
    out["ids_to_mark_seen"] = [v["id"] for v in out["candidates"] + out["dropped"]]
    print(json.dumps(out, ensure_ascii=False, indent=1))


def mark(ids):
    seen = load()
    seen["videos"] += [i for i in ids if i not in set(seen["videos"])]
    save(seen)
    print(f"{len(ids)} Videos als gesehen markiert")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1:2] == ["--seen"]:
        mark(sys.argv[2:])
    else:
        check_store() if sys.argv[1:2] == ["--store"] else check()

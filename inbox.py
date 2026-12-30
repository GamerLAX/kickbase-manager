"""Eingang für Markt-Aufnahmen aus dem privaten Repo GamerLAX/kickbase-uploads (genutzt von der Claude-Aufgabe).

  python inbox.py fetch        Eingang holen, aus Videos Standbilder ziehen -> JSON {head, market_day, files, images, texts}
  python inbox.py add DATEI    ausgelesene Tagesstände (JSON, einer oder eine Liste) prüfen und der Liga zuordnen
  python inbox.py tips-add ID TEXT TIPPS  Tipps aus einem eingefügten Video-Text prüfen und in data/checked_tips.json eintragen
  python inbox.py subtitles    noch nicht ausgewertete Untertitel vom PC (transcripts.py) als Textdateien ablegen -> JSON [{id, path}]
  python inbox.py apply        Liga-Zuordnungen aus data/answers.json übernehmen (GitHub-Action nach Klick auf der Seite)
  python inbox.py clear HEAD   Eingang samt Verlauf leeren, außer es kam seit fetch etwas Neues dazu
  python inbox.py faces-missing         eigene Spieler (alle Ligen) ohne Gesicht auflisten
  python inbox.py faces-add DATEI       Gesichter ausschneiden: [{"name","team","image","box":[x,y,b,h]}]
  python inbox.py faces-drop KEY ...    falsch ausgeschnittene Gesichter wieder entfernen

Gesichter liegen nur im privaten Repo (faces.json), weil die Fotos Kickbase gehören; die Seite lädt sie mit dem Schlüssel.

Daten liegen pro Liga getrennt: market.json = {"leagues": {name: {"snapshots": [...], "bids": [...]}}, "pending": [...]}.
Ein Tagesstand landet nur in einer Liga, wenn sein gelesener Liga-Name genau einer bekannten Liga entspricht;
sonst kommt er in "pending" und die Seite fragt nach.
"""
import base64
import json
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
from datetime import datetime, timedelta, timezone
from pathlib import Path

from update import TIP_DAYS

ROOT = Path(__file__).parent
MARKET = ROOT / "data" / "market.json"
ANSWERS = ROOT / "data" / "answers.json"
CHECKED = ROOT / "data" / "checked_tips.json"
VIDEOS = ROOT / "data" / "creator_videos.json"
TRANSCRIPTS = ROOT / "data" / "transcripts.json"
DISCARD = "__verwerfen__"
START = {"sicher", "wahrscheinlich", "unsicher", "unwahrscheinlich", "ausgeschlossen"}
POS = {"TW", "ABW", "MF", "ANG"}
ARROW = {"up", "down"}  # Richtung des Marktwerts laut Pfeil in der Liste
SELLER = {"kickbase", "manager"}  # wer den Spieler anbietet; keine Namen, die Seite ist öffentlich
REPO = "https://github.com/GamerLAX/kickbase-uploads.git"
WORK = Path(tempfile.gettempdir()) / "kb-uploads"
FRAMES = Path(tempfile.gettempdir()) / "kb-frames"
SUBTITLES = Path(tempfile.gettempdir()) / "kb-untertitel"
FACES = WORK / "faces.json"
FACE_PX = 160
VIDEO = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
IMAGE = {".png", ".jpg", ".jpeg", ".webp", ".heic"}
VIDEO_TEXT = re.compile(r"_youtube_([\w-]{11})\.txt$")  # so benennt die Seite eingefügte Video-Texte
STATUS = {"fit", "angeschlagen", "fraglich", "aufbautraining", "verletzt", "gesperrt"}


def git(*args, stdin=None):
    cmd = ["git", "-C", str(WORK), "-c", "user.name=Kickbase-Manager", "-c", "user.email=noreply@users.noreply.github.com"]
    return subprocess.run(cmd + list(args), input=stdin, check=True, capture_output=True, text=True).stdout.strip()


def market_day(t):
    """Kickbase aktualisiert Marktwerte um 22 Uhr: was vor 22 Uhr zu sehen ist, ist der Stand vom Vortag."""
    return (t.date() if t.hour >= 22 else t.date() - timedelta(days=1)).isoformat()


def uploaded_at(name):
    # Die Seite benennt Uploads "2026-12-21T22-35-10_..." nach der deutschen Zeit des Hochladens
    try:
        return datetime.strptime(name[:19], "%Y-%m-%dT%H-%M-%S")
    except ValueError:
        return datetime.now()


def assemble(files, out_dir):
    """Setzt Stücke "x.mp4.part001", "x.mp4.part002" … wieder zu "x.mp4" zusammen; andere Dateien bleiben."""
    parts, whole = {}, []
    for f in files:
        m = re.match(r"(.+)\.part(\d{3})$", f.name)
        if m:
            parts.setdefault(m.group(1), []).append(f)
        else:
            whole.append(f)
    for name, pieces in parts.items():
        with open(out_dir / name, "wb") as out:
            for p in sorted(pieces, key=lambda p: p.name):
                with open(p, "rb") as src:
                    shutil.copyfileobj(src, out)
        whole.append(out_dir / name)
    return sorted(whole, key=lambda p: p.name)


def fetch():
    if not (WORK / ".git").exists():
        subprocess.run(["git", "clone", "-q", REPO, str(WORK)], check=True)
    git("fetch", "-q", "origin")
    git("checkout", "-qf", "-B", "main", "origin/main")  # setzt jeden Zustand zurück, auch nach Abbruch
    git("clean", "-fdq")
    files = sorted(p for p in (WORK / "inbox").glob("*") if p.is_file()) if (WORK / "inbox").exists() else []
    shutil.rmtree(FRAMES, ignore_errors=True)
    (FRAMES / "_joined").mkdir(parents=True)
    images = []
    for f in assemble(files, FRAMES / "_joined"):
        if f.suffix.lower() in VIDEO:
            out = FRAMES / f.stem
            out.mkdir()
            # doppelte Bilder weg, dann 1 Bild pro Sekunde, höchstens 120 pro Video
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(f), "-vf", "mpdecimate,fps=1,scale=900:-2",
                            "-frames:v", "120", str(out / "%03d.jpg")], check=True)
            images += sorted(str(p) for p in out.glob("*.jpg"))
        elif f.suffix.lower() in IMAGE:
            images.append(str(f))
    # Video-Texte zählen nicht für den Marktwert-Tag: Sie können Stunden nach der Aufnahme kommen
    texts = [{"id": m.group(1), "path": str(f)} for f in files if (m := VIDEO_TEXT.search(f.name))]
    day = market_day(max((uploaded_at(f.name) for f in files if not VIDEO_TEXT.search(f.name)), default=datetime.now()))
    print(json.dumps({"head": git("rev-parse", "HEAD"), "market_day": day, "files": [f.name for f in files],
                      "images": images, "texts": texts}, ensure_ascii=False, indent=1))


def validate(snap):
    datetime.strptime(snap["date"], "%Y-%m-%d")
    assert snap.get("budget") is None or isinstance(snap["budget"], int), "budget muss eine ganze Zahl sein"
    assert snap.get("players") or "bids" in snap, "weder Spieler noch Gebote"
    if snap.get("uploaded") is not None:
        datetime.fromisoformat(snap["uploaded"])
    assert snap.get("league") is None or isinstance(snap["league"], str), "league muss Text oder null sein"
    for p in snap.get("players", []):
        assert isinstance(p.get("name"), str) and p["name"].strip(), f"Name fehlt: {p}"
        assert isinstance(p.get("mv"), int) and p["mv"] > 0, f"Marktwert fehlt/ungültig: {p}"
        for k in ("delta", "price", "points", "gain"):
            assert p.get(k) is None or isinstance(p[k], int), f"{k} muss eine ganze Zahl sein: {p}"
        assert p.get("avg") is None or isinstance(p["avg"], (int, float)), f"avg muss eine Zahl sein: {p}"
        assert p.get("pos") is None or p["pos"] in POS, f"pos muss TW, ABW, MF oder ANG sein: {p}"
        assert p.get("status", "fit") in STATUS, f"unbekannter Status: {p}"
        assert p.get("start") is None or p["start"] in START, f"unbekannte Startelf-Angabe: {p}"
        assert isinstance(p.get("own", False), bool), f"own muss true/false sein: {p}"
        assert p.get("arrow") is None or p["arrow"] in ARROW, f"arrow muss up oder down sein: {p}"
        assert p.get("seller") is None or p["seller"] in SELLER, f"seller muss kickbase oder manager sein: {p}"
    for b in snap.get("bids", []):
        assert isinstance(b.get("name"), str) and b["name"].strip(), f"Gebot ohne Spieler: {b}"
        assert isinstance(b.get("amount"), int) and b["amount"] > 0, f"Gebotshöhe fehlt/ungültig: {b}"
        if b.get("expires_at") is not None:
            datetime.fromisoformat(b["expires_at"])


def norm(name):
    # lower() statt casefold(): muss genau wie norm() in index.html (toLowerCase) rechnen
    return re.sub(r"[^0-9a-zäöüß]", "", name.lower())


def face_key(name, team=None):
    return f"{norm(name)}|{norm(team or '')}"


def resolve(market, read):
    """Bekannte Liga zum gelesenen Namen, nur bei genau einem Treffer; sonst None (= nachfragen)."""
    # Buchstaben-Wiederholungen zählen einfach ("Guirassiuuuu"), Ziffern nicht ("Liga 1" ist nicht "Liga 11")
    squash = lambda s: re.sub(r"([a-zäöüß])\1+", r"\1", norm(s))
    if not read or not norm(read):
        return None
    key = squash(read)
    cut = read.rstrip().endswith(("…", "...")) and len(key) >= 6  # von der App abgekürzter Name
    hits = [n for n in market["leagues"] if squash(n) == key or (cut and squash(n).startswith(key))]
    return hits[0] if len(hits) == 1 else None


def place(market, snap, league):
    lg = market["leagues"].setdefault(league, {"snapshots": [], "bids": []})
    day = {k: v for k, v in snap.items() if k not in ("league", "bids", "uploaded")}
    for p in day.get("players", []):
        if p.get("gain") is not None:  # der Kaufpreis bleibt gleich, der Gewinn ändert sich täglich
            p["paid"] = p["mv"] - p["gain"]
        p.pop("gain", None)
    if day.get("players"):
        merge(lg, day)
    elif day.get("budget") is not None:
        same = next((s for s in lg["snapshots"] if s["date"] == day["date"]), None)
        if same:
            same["budget"] = day["budget"]
    if "bids" in snap:  # Gebote-Liste wurde gezeigt (auch leer): ersetzt die alte
        log_bids(lg, snap)
        lg["bids"] = snap["bids"]
    # Wann zuletzt was zu sehen war: Danach zählt der Upload mehr als ein von Hand eingetragenes Gebot (tellResults in kader.js)
    if snap.get("uploaded"):
        own = {bool(p.get("own")) for p in snap.get("players", [])}
        for k, shown in (("squad", True in own), ("market", False in own), ("budget", snap.get("budget") is not None), ("bids", "bids" in snap)):
            if shown:
                lg.setdefault("seen", {})[k] = snap["uploaded"]


def log_bids(lg, snap):
    """Merkt sich jedes Gebot dauerhaft in bid_log. Ob es gewonnen wurde, rechnet score.js aus den späteren Kadern aus."""
    log = lg.setdefault("bid_log", [])
    hours = lambda a, b: abs((datetime.fromisoformat(a) - datetime.fromisoformat(b)).total_seconds()) / 3600
    listed = {b["name"] for b in snap["bids"]}
    owned = {p["name"] for p in snap.get("players", []) if p.get("own")}
    for b in lg["bids"]:  # vor Ablauf verschwunden und nicht im Kader: zurückgezogen, das ist kein verlorenes Gebot
        if b["name"] not in listed | owned and b.get("expires_at") and b["expires_at"] > snap.get("uploaded", "9999"):
            for e in log:
                if e["name"] == b["name"] and e["expires_at"] == b["expires_at"]:
                    e["withdrawn"] = True
    for b in snap["bids"]:
        if not b.get("expires_at"):
            continue  # ohne Ablauf lässt sich der Ausgang nicht bestimmen
        seller = next((p["seller"] for p in snap.get("players", []) if p["name"] == b["name"] and p.get("seller")), None)
        # Die Restzeit ist nur ungefähr lesbar: gleicher Spieler und fast gleicher Ablauf = dasselbe Gebot, vielleicht geändert
        same = next((e for e in log if e["name"] == b["name"] and hours(e["expires_at"], b["expires_at"]) < 3), None)
        if same is None:
            log.append(same := {"name": b["name"], "date": snap["date"]})
        same.update(amount=b["amount"], expires_at=b["expires_at"], **({"seller": seller} if seller else {}))
        same.pop("withdrawn", None)


def same_player(a, b):
    """Gleicher Nachname reicht nicht (Götze/SGE und Götze/SCP); fehlt ein Verein, zählt der Name."""
    return a["name"] == b["name"] and (not a.get("team") or not b.get("team") or a["team"] == b["team"])


# Angaben, die ein kürzeres zweites Video am selben Tag oft nicht zeigt und die sich bis dahin nicht ändern
STABLE = ("team", "pos", "avg", "points", "delta", "start", "paid")


def combine(old, new):
    """Zweites Video am selben Tag: Kader bzw. Markt werden ersetzt, damit Verkauftes und Abgelaufenes verschwindet.
    Zeigt das neue Video nur einen kleinen Ausschnitt (weniger als die Hälfte), wird stattdessen ergänzt."""
    def details(p):
        prev = next((q for q in old if same_player(p, q)), {})
        return {**{k: prev[k] for k in STABLE if k in prev}, **p}
    out = [details(p) for p in new]
    for own in (True, False):
        before = [p for p in old if bool(p.get("own")) == own]
        if 2 * sum(bool(p.get("own")) == own for p in new) < len(before):
            out += [p for p in before if not any(same_player(p, q) for q in new)]
    return out


def merge(market, snap):
    """Fügt den Tagesstand ein; gibt es den Tag schon, siehe combine()."""
    validate(snap)
    same = next((s for s in market["snapshots"] if s["date"] == snap["date"]), None)
    if same is None:
        market["snapshots"].append(snap)
    else:
        same["players"] = combine(same["players"], snap["players"])
        if snap.get("budget") is not None:
            same["budget"] = snap["budget"]
    market["snapshots"].sort(key=lambda s: s["date"])
    return market


def load_json(path, empty):
    return json.loads(path.read_text("utf-8")) if path.exists() else empty


def save_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")


def add_snaps(market, snaps, stamp):
    """Ordnet Tagesstände zu; gibt pro Stand eine Zeile für die Zusammenfassung zurück."""
    for s in snaps:
        validate(s)  # alles prüfen, bevor etwas geändert wird
    out = []
    for i, s in enumerate(snaps):
        n, own = len(s.get("players", [])), sum(1 for p in s.get("players", []) if p.get("own"))
        league = resolve(market, s.get("league"))
        if league:
            place(market, s, league)
            out.append(f"{league}: {n} Spieler ({own} im Kader), {len(s.get('bids', []))} Gebote")
        else:
            market["pending"].append({"id": f"{stamp}-{i}", "league_read": s.get("league"), "snapshot": s})
            out.append(f"Liga unklar (gelesen: {s.get('league')!r}): {n} Spieler warten auf Zuordnung auf der Seite")
    return out


def add(path):
    data = json.loads(Path(path).read_text("utf-8-sig"))
    market = load_json(MARKET, {"leagues": {}, "pending": []})
    lines = add_snaps(market, data if isinstance(data, list) else [data], datetime.now().strftime("%Y%m%d%H%M%S"))
    save_json(MARKET, market)
    print("\n".join(lines))


def apply_answers(market, answers):
    """Übernimmt Klicks von der Seite: {pending-id: Liga-Name oder DISCARD}. Gibt die erledigten IDs zurück."""
    done = []
    for pid, league in answers.items():
        item = next((p for p in market["pending"] if p["id"] == pid), None)
        if item and isinstance(league, str) and league.strip() and len(league) <= 60:
            if league != DISCARD:
                place(market, item["snapshot"], league.strip())
            market["pending"].remove(item)
        done.append(pid)  # unbekannte oder ungültige Antworten ebenfalls entfernen
    return done


def apply():
    market, answers = load_json(MARKET, {"leagues": {}, "pending": []}), load_json(ANSWERS, {})
    for pid in apply_answers(market, answers):
        answers.pop(pid)
    save_json(MARKET, market)
    save_json(ANSWERS, answers)


def check_tips(tips, text, names):
    """Trennt gültige Tipps von Fehlern. Das Zitat muss wörtlich im Text stehen, damit keins erfunden ist."""
    plain = lambda s: norm(re.sub(r"\b\d{1,2}(:\d{2}){1,2}\b", " ", s))  # Zeitmarken aus dem Transkript stören sonst mitten im Satz
    good, bad, whole = [], [], plain(text)
    for t in tips:
        quote = str(t.get("quote") or "").strip()
        why = ("Name steht nicht in market.json" if t.get("name") not in names else "kind muss buy oder sell sein" if t.get("kind") not in ("buy", "sell")
               else "Zitat fehlt oder ist länger als 160 Zeichen" if not plain(quote) or len(quote) > 160
               else "Zitat steht so nicht im Text" if plain(quote) not in whole else None)
        if why:
            bad.append(f"{t.get('name')}: {why}")
        else:
            good.append({"name": t["name"], "kind": t["kind"], "quote": quote})
    return good, bad


def tips_add(vid, text_file, tips_file):
    if vid not in load_json(VIDEOS, {}):
        sys.exit(f"Video {vid} ist nicht in data/creator_videos.json, seine Tipps würden nicht zählen")
    names = {p["name"] for lg in load_json(MARKET, {"leagues": {}})["leagues"].values() for s in lg["snapshots"] for p in s["players"]}
    good, bad = check_tips(json.loads(Path(tips_file).read_text("utf-8-sig")), Path(text_file).read_text("utf-8-sig"), names)
    checked = load_json(CHECKED, {})
    old = checked.get(vid, [])
    checked[vid] = old + [t for t in good if not any((t["name"], t["kind"]) == (o["name"], o["kind"]) for o in old)]
    save_json(CHECKED, checked)
    print(f"{vid}: {len(checked[vid]) - len(old)} neue Tipps, {len(checked[vid])} insgesamt")
    for b in bad:
        print(f"ABGELEHNT {b}")


def open_subtitles(videos, transcripts, checked, now):
    """Videos mit Untertiteln, deren Tipps noch zählen und die noch niemand gelesen hat, neueste zuerst.
    Ein leerer Eintrag in checked heißt: gelesen, keine Tipps."""
    since = now - timedelta(days=TIP_DAYS)
    return sorted((v for v, s in videos.items() if v not in checked and transcripts.get(v, {}).get("text")
                   and datetime.fromisoformat(s["date"]) >= since), key=lambda v: videos[v]["date"], reverse=True)


def subtitles():
    transcripts = load_json(TRANSCRIPTS, {})
    SUBTITLES.mkdir(exist_ok=True)
    out = []
    for vid in open_subtitles(load_json(VIDEOS, {}), transcripts, load_json(CHECKED, {}), datetime.now(timezone.utc)):
        path = SUBTITLES / f"{vid}.txt"
        # kurze Zeilen: Untertitel sind sonst eine einzige Zeile, die sich nicht in Teilen lesen lässt
        path.write_text(textwrap.fill(transcripts[vid]["text"], 200), "utf-8")
        out.append({"id": vid, "path": str(path)})
    print(json.dumps(out, indent=1))


def faces_missing():
    market, faces = load_json(MARKET, {"leagues": {}}), load_json(FACES, {})
    seen, out = set(), []
    for lg in market["leagues"].values():
        for p in (lg["snapshots"][-1]["players"] if lg["snapshots"] else []):
            k = face_key(p["name"], p.get("team"))
            if p.get("own") and k not in faces and k not in seen:
                seen.add(k)
                out.append({"name": p["name"], "team": p.get("team")})
    print(json.dumps(out, ensure_ascii=False))


def crop_face(image, box, out):
    x, y, w, h = (int(v) for v in box)
    size = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", str(image)],
                          check=True, capture_output=True, text=True).stdout.strip().split(",")
    iw, ih = int(size[0]), int(size[1])
    # ffmpeg verschiebt eine Box außerhalb des Bildes stillschweigend; das wäre ein falsches Gesicht
    assert w > 10 and h > 10 and x >= 0 and y >= 0 and x + w <= iw and y + h <= ih, f"Box {box} passt nicht ins Bild {iw}x{ih}"
    # Box ausschneiden, dann quadratisch füllen und mittig zuschneiden
    vf = f"crop={w}:{h}:{x}:{y},scale={FACE_PX}:{FACE_PX}:force_original_aspect_ratio=increase,crop={FACE_PX}:{FACE_PX}"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(image), "-vf", vf, "-q:v", "4", str(out)], check=True)


def faces_add(path):
    faces = load_json(FACES, {})
    out_dir = FRAMES / "_faces"
    out_dir.mkdir(parents=True, exist_ok=True)
    for item in json.loads(Path(path).read_text("utf-8-sig")):
        key = face_key(item["name"], item.get("team"))
        out = out_dir / (re.sub(r"\W", "_", key) + ".jpg")
        try:
            crop_face(item["image"], item["box"], out)
        except (AssertionError, subprocess.CalledProcessError, ValueError, KeyError) as e:
            print(f"FEHLER {item.get('name')}: {e}")
            continue
        faces[key] = "data:image/jpeg;base64," + base64.b64encode(out.read_bytes()).decode()
        print(f"{key}\t{out}")  # Pfad zum Nachprüfen
    save_json(FACES, faces)


def faces_drop(*keys):
    faces = load_json(FACES, {})
    for k in keys:
        faces.pop(k, None)
    save_json(FACES, faces)
    print(f"{len(keys)} entfernt")


def clear(head):
    """Neuer Verlauf nur mit README und Gesichtern, damit Videos nicht im Verlauf liegen bleiben und das Repo wächst."""
    # -z mit NUL-Ende: ein "\n" würde unter Windows zu "\r\n" und landet sonst im Dateinamen
    entries = f"100644 blob {git('rev-parse', f'{head}:README.md')}\tREADME.md\0"
    if FACES.exists():
        entries += f"100644 blob {git('hash-object', '-w', str(FACES))}\tfaces.json\0"
    tree = git("mktree", "-z", stdin=entries)
    commit = git("commit-tree", tree, "-m", "Eingang geleert")
    try:
        # nur überschreiben, wenn main noch auf dem verarbeiteten Stand ist, sonst ginge ein neuer Upload verloren
        git("push", "-q", f"--force-with-lease=main:{head}", "origin", f"{commit}:refs/heads/main")
        print("Eingang geleert")
    except subprocess.CalledProcessError:
        print("Seit dem Abholen kam ein neuer Upload dazu: Eingang bleibt, der nächste Lauf verarbeitet alles erneut")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd, *args = sys.argv[1:]
    {"fetch": fetch, "add": add, "tips-add": tips_add, "subtitles": subtitles, "apply": apply, "clear": clear,
     "faces-missing": faces_missing, "faces-add": faces_add, "faces-drop": faces_drop}[cmd](*args)

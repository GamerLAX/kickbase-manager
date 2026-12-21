"""Eingang für Markt-Aufnahmen aus dem privaten Repo GamerLAX/kickbase-uploads (genutzt von der Claude-Aufgabe).

  python inbox.py fetch        Eingang holen, aus Videos Standbilder ziehen -> JSON {head, market_day, files, images}
  python inbox.py add DATEI    ausgelesenen Tagesstand (JSON) prüfen und in data/market.json einfügen
  python inbox.py clear HEAD   Eingang samt Verlauf leeren, außer es kam seit fetch etwas Neues dazu
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).parent
MARKET = ROOT / "data" / "market.json"
REPO = "https://github.com/GamerLAX/kickbase-uploads.git"
WORK = Path(tempfile.gettempdir()) / "kb-uploads"
FRAMES = Path(tempfile.gettempdir()) / "kb-frames"
VIDEO = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
IMAGE = {".png", ".jpg", ".jpeg", ".webp", ".heic"}
STATUS = {"fit", "angeschlagen", "fraglich", "aufbautraining", "verletzt", "gesperrt"}


def git(*args, stdin=None):
    cmd = ["git", "-C", str(WORK), "-c", "user.name=Kickbase-Manager", "-c", "user.email=noreply@users.noreply.github.com"]
    return subprocess.run(cmd + list(args), input=stdin, check=True, capture_output=True, text=True).stdout.strip()


def market_day(t):
    """Kickbase aktualisiert Marktwerte um 22 Uhr: was vor 22 Uhr zu sehen ist, ist der Stand vom Vortag."""
    return (t.date() if t.hour >= 22 else t.date() - timedelta(days=1)).isoformat()


def uploaded_at(name):
    # Die Seite benennt Uploads "2026-12-21T22-35-10_..." nach der Ortszeit des Hochladens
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
    day = market_day(max((uploaded_at(f.name) for f in files), default=datetime.now()))
    print(json.dumps({"head": git("rev-parse", "HEAD"), "market_day": day, "files": [f.name for f in files],
                      "images": images}, ensure_ascii=False, indent=1))


def validate(snap):
    datetime.strptime(snap["date"], "%Y-%m-%d")
    assert snap.get("budget") is None or isinstance(snap["budget"], int), "budget muss eine ganze Zahl sein"
    assert snap["players"], "keine Spieler"
    for p in snap["players"]:
        assert isinstance(p.get("name"), str) and p["name"].strip(), f"Name fehlt: {p}"
        assert isinstance(p.get("mv"), int) and p["mv"] > 0, f"Marktwert fehlt/ungültig: {p}"
        for k in ("delta", "price"):
            assert p.get(k) is None or isinstance(p[k], int), f"{k} muss eine ganze Zahl sein: {p}"
        assert p.get("status", "fit") in STATUS, f"unbekannter Status: {p}"
        assert isinstance(p.get("own", False), bool), f"own muss true/false sein: {p}"


def merge(market, snap):
    """Fügt den Tagesstand ein; gibt es den Tag schon, werden Spieler per Name ergänzt bzw. ersetzt."""
    validate(snap)
    same = next((s for s in market["snapshots"] if s["date"] == snap["date"]), None)
    if same is None:
        market["snapshots"].append(snap)
    else:
        players = {p["name"]: p for p in same["players"]}
        players.update({p["name"]: p for p in snap["players"]})
        same["players"] = list(players.values())
        if snap.get("budget") is not None:
            same["budget"] = snap["budget"]
    market["snapshots"].sort(key=lambda s: s["date"])
    return market


def add(path):
    snap = json.loads(Path(path).read_text("utf-8"))
    market = merge(json.loads(MARKET.read_text("utf-8")), snap)
    MARKET.write_text(json.dumps(market, ensure_ascii=False, indent=1), "utf-8")
    own = sum(1 for p in snap["players"] if p.get("own"))
    print(f"{snap['date']}: {len(snap['players'])} Spieler eingetragen ({own} im Kader)")


def clear(head):
    """Neuer Verlauf mit nur der README, damit Videos nicht im Verlauf liegen bleiben und das Repo wächst."""
    # -z mit NUL-Ende: ein "\n" würde unter Windows zu "\r\n" und landet sonst im Dateinamen
    tree = git("mktree", "-z", stdin=f"100644 blob {git('rev-parse', f'{head}:README.md')}\tREADME.md\0")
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
    {"fetch": fetch, "add": add, "clear": clear}[cmd](*args)

"""Holt die automatischen YouTube-Untertitel der gespeicherten Creator-Videos (data/creator_videos.json).

Läuft auf deinem PC (Schritt der Auswerte-Aufgabe), weil YouTube Abrufe von GitHub-Servern blockiert.
Jedes Video wird nur einmal geholt und in data/transcripts.json gespeichert; update.py auf GitHub liest sie von dort.
Videos ohne Untertitel werden vermerkt und nicht erneut versucht. Bei Sperre oder Netzfehler: Abbruch dieses Laufs,
der nächste Lauf versucht es wieder.

  python transcripts.py          holen und speichern
  python transcripts.py --push   zusätzlich committen und pushen, wenn sich etwas geändert hat
"""
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).parent
STORE = ROOT / "data" / "creator_videos.json"
TRANSCRIPTS = ROOT / "data" / "transcripts.json"
MAX_PER_RUN = 6          # schont YouTube und hält den Lauf kurz
MAX_CHARS = 60000        # Livestreams sind stundenlang; der Anfang reicht für die Tipps


def todo(store, transcripts):
    """Videos ohne Untertitel-Eintrag, neueste zuerst."""
    return sorted((v for v in store if v not in transcripts), key=lambda v: store[v]["date"], reverse=True)


def fetch_text(vid):
    from youtube_transcript_api import YouTubeTranscriptApi
    return " ".join(s.text for s in YouTubeTranscriptApi().fetch(vid, languages=["de", "en"]))[:MAX_CHARS]


def run(store, transcripts, fetch=fetch_text, now=None):
    """Holt bis zu MAX_PER_RUN fehlende Untertitel. Gibt (geholt, Meldungen) zurück."""
    from youtube_transcript_api import _errors as yte
    final = (yte.TranscriptsDisabled, yte.NoTranscriptFound, yte.VideoUnavailable, yte.InvalidVideoId)
    blocked = (yte.RequestBlocked, yte.IpBlocked, yte.YouTubeRequestFailed, ConnectionError, TimeoutError, OSError)
    now = (now or datetime.now(timezone.utc)).isoformat(timespec="minutes")
    got, msgs = 0, []
    for vid in todo(store, transcripts)[:MAX_PER_RUN]:
        try:
            transcripts[vid] = {"text": fetch(vid), "fetched": now}
            got += 1
        except final as e:  # gibt es nicht: merken, nicht ständig neu versuchen
            transcripts[vid] = {"text": "", "fetched": now, "error": type(e).__name__}
            msgs.append(f"{vid}: keine Untertitel ({type(e).__name__})")
        except blocked as e:  # Sperre, Limit, Netz: Lauf beenden, nächster Lauf versucht es wieder
            msgs.append(f"{vid}: Abruf gesperrt/fehlgeschlagen ({type(e).__name__}), Lauf beendet, später erneut")
            break
        except Exception as e:  # z. B. laufender Livestream: dieses Video überspringen, später erneut
            msgs.append(f"{vid}: gerade nicht abrufbar ({type(e).__name__}), später erneut")
    for vid in [v for v in transcripts if v not in store]:  # alte Videos sind aus dem Speicher gefallen
        del transcripts[vid]
    return got, msgs


def main():
    store = json.loads(STORE.read_text("utf-8")) if STORE.exists() else {}
    transcripts = json.loads(TRANSCRIPTS.read_text("utf-8")) if TRANSCRIPTS.exists() else {}
    before = json.dumps(transcripts, sort_keys=True)
    got, msgs = run(store, transcripts)
    for m in msgs:
        print(m)
    changed = json.dumps(transcripts, sort_keys=True) != before
    if changed:
        TRANSCRIPTS.write_text(json.dumps(transcripts, ensure_ascii=False, indent=1), "utf-8")
    print(f"{got} Untertitel geholt, {len(todo(store, transcripts))} offen, {'gespeichert' if changed else 'nichts Neues'}")
    if changed and "--push" in sys.argv:
        git = ["git", "-C", str(ROOT), "-c", "user.name=GamerLAX", "-c", "user.email=noreply@users.noreply.github.com"]
        subprocess.run(git + ["add", str(TRANSCRIPTS)], check=True)
        subprocess.run(git + ["commit", "-qm", f"Untertitel: {got} Videos"], check=True)
        subprocess.run(git + ["pull", "-q", "--rebase"], check=True)
        subprocess.run(git + ["push", "-q"], check=True)
        print("gepusht")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()

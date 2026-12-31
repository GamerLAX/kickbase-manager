"""Holt die Texte der gespeicherten Creator-Videos (data/creator_videos.json): in der Cloud über Gemini, auf dem PC die YouTube-Untertitel.

YouTube blockiert Untertitel-Abrufe von Cloud- und GitHub-Servern. Gemini (Google, kostenloses Kontingent) schreibt den Ton stattdessen mit.
Der Gemini-Schlüssel steht nie hier: Die Cloud-Umgebung hängt ihn selbst an die Anfrage an (Network secret).
Jedes Video wird nur einmal geholt und in data/transcripts.json gespeichert; update.py auf GitHub liest sie von dort.
Videos ohne Untertitel werden vermerkt und nicht erneut versucht. Bei Sperre oder Netzfehler: Abbruch dieses Laufs,
der nächste Lauf versucht es wieder.

  python transcripts.py --gemini in der Cloud: über Gemini holen und speichern, nur Videos, deren Tipps noch zählen
  python transcripts.py          auf dem PC: Untertitel holen und speichern
  python transcripts.py --push   zusätzlich committen und pushen, wenn sich etwas geändert hat
"""
import json
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from update import TIP_DAYS

ROOT = Path(__file__).parent
STORE = ROOT / "data" / "creator_videos.json"
TRANSCRIPTS = ROOT / "data" / "transcripts.json"
MAX_PER_RUN = 6          # schont YouTube und hält den Lauf kurz
MAX_CHARS = 60000        # Livestreams sind stundenlang; der Anfang reicht für die Tipps
GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
MAX_VIDEO = "3600s"      # wie MAX_CHARS: von Livestreams nur die erste Stunde
PROMPT = ("Schreibe den gesprochenen Text dieses Videos vollständig und wörtlich auf Deutsch mit. Nichts zusammenfassen, nichts auslassen, "
          "nichts ergänzen, keine Zeitmarken, keine Überschriften. Spielernamen der Fußball-Bundesliga richtig schreiben. Gib nur den Text aus.")


def todo(store, transcripts, since=None):
    """Videos ohne Untertitel-Eintrag, neueste zuerst."""
    return sorted((v for v in store if v not in transcripts and (not since or datetime.fromisoformat(store[v]["date"]) >= since)), key=lambda v: store[v]["date"], reverse=True)


def fetch_text(vid):
    from youtube_transcript_api import YouTubeTranscriptApi
    return " ".join(s.text for s in YouTubeTranscriptApi().fetch(vid, languages=["de", "en"]))[:MAX_CHARS]


def fetch_gemini(vid):
    body = {"contents": [{"parts": [{"file_data": {"file_uri": f"https://www.youtube.com/watch?v={vid}"},
                                     "video_metadata": {"end_offset": MAX_VIDEO}}, {"text": PROMPT}]}],
            "generationConfig": {"mediaResolution": "MEDIA_RESOLUTION_LOW", "temperature": 0}}
    req = urllib.request.Request(GEMINI, json.dumps(body).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=95) as r:
            answer = json.load(r)["candidates"][0]
    except TimeoutError as e:  # shortcut: sehr lange Videos fallen aus, damit 6 Videos in 10 Minuten passen; in Abschnitten holen, falls sie wichtig werden
        raise ValueError("Gemini braucht zu lange") from e
    except urllib.error.HTTPError as e:
        if e.code == 429 or e.code >= 500:  # Tageslimit oder überlastet: Lauf beenden
            raise
        raise ValueError(f"Gemini HTTP {e.code}") from e  # z. B. privates Video: nur dieses überspringen
    text = "".join(p.get("text", "") for p in answer.get("content", {}).get("parts", []))
    if answer.get("finishReason") != "STOP" or not text.strip():  # abgebrochene Mitschrift nicht als ganzes Video speichern
        raise ValueError(f"Gemini-Antwort unvollständig: {answer.get('finishReason')}")
    return text[:MAX_CHARS]


def run(store, transcripts, fetch=fetch_text, now=None, since=None):
    """Holt bis zu MAX_PER_RUN fehlende Untertitel. Gibt (geholt, Meldungen) zurück."""
    final, blocked = (), (ConnectionError, TimeoutError, OSError)
    if fetch is not fetch_gemini:  # die Bibliothek gibt es nur auf dem PC
        from youtube_transcript_api import _errors as yte
        final = (yte.TranscriptsDisabled, yte.NoTranscriptFound, yte.VideoUnavailable, yte.InvalidVideoId)
        blocked += (yte.RequestBlocked, yte.IpBlocked, yte.YouTubeRequestFailed)
    now = (now or datetime.now(timezone.utc)).isoformat(timespec="minutes")
    got, msgs = 0, []
    for vid in todo(store, transcripts, since)[:MAX_PER_RUN]:
        try:
            transcripts[vid] = {"text": fetch(vid), "fetched": now}
            got += 1
        except final as e:  # gibt es nicht: merken, nicht ständig neu versuchen
            transcripts[vid] = {"text": "", "fetched": now, "error": type(e).__name__}
            msgs.append(f"{vid}: keine Untertitel ({type(e).__name__})")
        except blocked as e:  # Sperre, Limit, Netz: Lauf beenden, nächster Lauf versucht es wieder
            msgs.append(f"{vid}: Abruf gesperrt/fehlgeschlagen ({type(e).__name__}: {e}), Lauf beendet, später erneut")
            break
        except Exception as e:  # z. B. laufender Livestream: dieses Video überspringen, später erneut
            msgs.append(f"{vid}: gerade nicht abrufbar ({type(e).__name__}: {e}), später erneut")
    for vid in [v for v in transcripts if v not in store]:  # alte Videos sind aus dem Speicher gefallen
        del transcripts[vid]
    return got, msgs


def main():
    store = json.loads(STORE.read_text("utf-8")) if STORE.exists() else {}
    transcripts = json.loads(TRANSCRIPTS.read_text("utf-8")) if TRANSCRIPTS.exists() else {}
    before = json.dumps(transcripts, sort_keys=True)
    gemini = "--gemini" in sys.argv
    since = datetime.now(timezone.utc) - timedelta(days=TIP_DAYS) if gemini else None  # schont das Tageslimit
    got, msgs = run(store, transcripts, fetch_gemini if gemini else fetch_text, since=since)
    for m in msgs:
        print(m)
    changed = json.dumps(transcripts, sort_keys=True) != before
    if changed:
        TRANSCRIPTS.write_text(json.dumps(transcripts, ensure_ascii=False, indent=1), "utf-8")
    print(f"{got} Untertitel geholt, {len(todo(store, transcripts, since))} offen, {'gespeichert' if changed else 'nichts Neues'}")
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

# Kickbase-Manager

Tägliche Kauf- und Verkaufsempfehlungen. Jede Empfehlung zeigt als Chips, welche Signale sie ausgelöst haben.

| Signal | Woher | Wann |
|---|---|---|
| Marktwerttrend, Status, Kader, Budget | Dein Markt-Video bzw. Screenshots → Claude trägt sie in `data/market.json` ein | Wenn du sie schickst |
| Winterpause / Länderspielpause | Spielplan von OpenLigaDB | Täglich 22:30 per GitHub Actions |
| News, Ausfälle, Startelf | RSS von kicker und Sportschau (`config.json`) | Täglich 22:30 |
| YouTube-Creator | RSS der Kanäle in `config.json` → `youtube` (`@handle`) | Täglich 22:30 |
| TikTok und andere Tipps | Eingabefeld auf der Seite (nur im Browser gespeichert) | Sofort |

## Tagesablauf
1. Nach 22 Uhr auf der Seite unter „Markt & Kader hochladen“ eine Bildschirmaufnahme oder Screenshots hochladen.
   Sie landen im privaten Repo `kickbase-uploads` (Ordner `inbox/`).
2. Eine geplante Claude-Aufgabe prüft jede Stunde den Eingang:
   1. `inbox.py fetch` zieht Standbilder aus den Videos.
   2. Claude liest die Werte ab.
   3. `inbox.py add` prüft sie und trägt sie in `data/market.json` ein.
   4. `inbox.py clear` leert den Eingang samt Verlauf.
3. Die Seite zeigt die neuen Empfehlungen.

## Format eines Tagesstands in `data/market.json`
```json
{"date": "2026-12-21", "budget": 3500000, "players": [
  {"name": "Harry Kane", "team": "FCB", "pos": "ST", "mv": 45000000, "delta": -120000, "status": "fit", "own": true},
  {"name": "Jamal Musiala", "team": "FCB", "pos": "MF", "mv": 38000000, "delta": 350000, "price": 38500000, "status": "angeschlagen"}
]}
```
`own: true` = dein Kader, sonst Transfermarkt. `status`: fit, angeschlagen, fraglich, aufbautraining, verletzt, gesperrt.

## Kanal-Wächter (neue YouTube-Videos)
- Kanäle stehen in `channels.txt`, ein Link pro Zeile. Ein neuer Kanal wird beim ersten Lauf nur eingelesen, seine alten Videos werden nicht gemeldet.
- Alle 3 Stunden läuft eine geplante Aufgabe in der Claude-App:
  1. `watch.py` findet neue Uploads und sortiert Shorts, Videos unter 3 Minuten, Premieren, Trailer und Videos ohne Fußball-Thema aus.
  2. Claude bewertet die übrigen Videos inhaltlich und meldet relevante als GitHub-Issue.
  3. Danach wird der Stand in `data/seen.json` gespeichert.
- Die Aufgabe läuft nur, wenn der PC und die Claude-App an sind. Verpasste Läufe holt sie beim nächsten Start nach.

## Lokal ansehen und testen
```
python -m http.server 8000      # dann http://127.0.0.1:8000
python test_update.py && node test_score.js
```

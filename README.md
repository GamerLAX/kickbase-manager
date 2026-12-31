# Kickbase-Manager

Tägliche Kauf- und Verkaufsempfehlungen. Jede Empfehlung zeigt unter „Begründung“, welche Signale sie ausgelöst haben.

| Signal | Woher | Wann |
|---|---|---|
| Marktwerttrend, Status, Kader, Budget | Dein Markt-Video bzw. Screenshots → Claude trägt sie in `data/market.json` ein | Wenn du sie schickst |
| Winterpause / Länderspielpause | Spielplan von OpenLigaDB | Alle 30 Minuten per GitHub Actions |
| News, Ausfälle, Startelf | RSS von kicker und Sportschau (`config.json`) | Alle 30 Minuten |
| YouTube-Creator | RSS der Kanäle in `config.json` → `youtube`, jedes Video einmal in `data/creator_videos.json` | Alle 30 Minuten |
| Texte der Creator-Videos | Gemini schreibt sie in der Cloud mit (`transcripts.py --gemini`, kostenloser Schlüssel als Network secret der Cloud-Umgebung), einmal pro Video in `data/transcripts.json`. Er kann sich verhören. Ersatzweg: `transcripts.py` auf dem PC holt die YouTube-Untertitel | Stündlich, höchstens 6 Videos pro Lauf |
| Geprüfte Kauf- und Verkaufstipps der Creator | Claude liest die Untertitel und trägt echte Tipps mit wörtlichem Zitat in `data/checked_tips.json` ein. Alles andere zählt nur als „erwähnt“ | stündlich in der Cloud, sobald neue Texte da sind (`inbox.py subtitles`), oder über „Ganzes Video auswerten lassen“ auf der Seite; Tipps gelten 7 Tage ab Video |
| Spielergesichter | aus deinen Aufnahmen ausgeschnitten, nur im privaten Repo (`faces.json`) | mit jeder Auswertung |
| TikTok und andere Tipps | Eingabefeld auf der Seite, gilt auf allen Geräten mit Schlüssel | Sofort |

## Tagesablauf
1. Nach 22 Uhr deutscher Zeit auf der Seite unter „Markt und Kader hochladen“ eine Bildschirmaufnahme oder Screenshots hochladen.
   Sie landen im privaten Repo `kickbase-uploads` (Ordner `inbox/`).
2. Eine Aufgabe in der Claude-Cloud startet bei jedem Upload und prüft zusätzlich jede Stunde den Eingang (Auftrag: `cloud/auswerten.md`), auch bei ausgeschaltetem PC:
   1. `inbox.py fetch` zieht Standbilder aus den Videos.
   2. Claude liest die Werte ab.
   3. `inbox.py add` prüft sie und trägt sie in `data/market.json` ein.
   4. `inbox.py clear` leert den Eingang samt Verlauf.
3. Die Seite zeigt die neuen Empfehlungen.

## Daten pro Liga (`data/market.json`)
```json
{"leagues": {"Sunday League": {
   "snapshots": [{"date": "2026-12-21", "budget": -17047974, "players": [
     {"name": "Kane", "team": "FCB", "pos": "ANG", "mv": 45000000, "delta": -120000, "avg": 130, "points": 1820,
      "status": "fit", "start": "sicher", "own": true}]}],
   "bids": [{"name": "Assignon", "amount": 1710006, "expires_at": "2026-12-21T19:28:00"}]}},
 "pending": [{"id": "…", "league_read": "Sunday Leag", "snapshot": {…}}]}
```
- `own: true` bedeutet dein Kader, sonst Transfermarkt.
- `pos`: TW, ABW, MF oder ANG.
- `arrow`: up oder down, Richtung des Marktwerts laut Pfeil in der Liste.
- `seller`: kickbase (Stern-Symbol, mit Restzeit) oder manager (Profilbild, ohne Restzeit). Keine Namen, die Seite ist öffentlich.
- `status`: fit, angeschlagen, fraglich, aufbautraining, verletzt oder gesperrt.
- `start`: sicher, wahrscheinlich, unsicher, unwahrscheinlich oder ausgeschlossen.
- Ein Upload landet nur dann in einer Liga, wenn der gelesene Liga-Name genau zu einer bekannten Liga passt. Sonst kommt er in `pending`, und die Seite fragt nach.
- Die Antwort schreibt die Seite in `data/answers.json`. Die Action `apply.yml` ordnet den Upload dann mit `inbox.py apply` zu.

## Ganzes Video auswerten lassen (`index.html`, `videoForm`; `inbox.py`, `tips-add`)
Link und Text eines YouTube-Videos einfügen, den Rest macht die Cloud-Auswertung. Der Text landet im privaten Eingang und wird danach gelöscht, öffentlich werden nur kurze Zitate.
- Es zählen nur Videos der eingetragenen Kanäle, die höchstens 7 Tage alt sind.
- `tips-add` lehnt jeden Tipp ab, dessen Zitat nicht wörtlich im Text steht oder dessen Spieler in keiner Liga vorkommt.

## Alle Ligen auf einen Blick (`kader.js`, `leagueStatus`)
Oben steht pro Liga eine Kachel: Konto, einsatzfähige Startelf und Datenstand. Ein Tipp darauf öffnet die Liga.
Darunter steht „Heute zu tun“ für alle Ligen (`tasksOf` in `index.html`): neu hochladen, Gebotsergebnis eintragen, Gebot zurückziehen, jetzt verkaufen, bieten, bester Tausch, bestes Trading. Ein Tipp darauf springt zum passenden Bereich. Häkchen ändern die Liste nicht.
„Neue Marktwerte da“ heißt: Seit deinem Stand gab es mindestens ein Update um 22 Uhr deutscher Zeit (`dataAge`).

## Team-Vorschau (`kader.js`, `teamPreview` und `teamDiff`)
Gebote, Käufe und Verkäufe lassen sich an- und abhaken. Das Spielfeld zeigt sofort die beste Elf mit dieser Auswahl.
- Laufende Gebote sind von selbst angehakt, Käufe und Verkäufe erst durch dich oder mit „Plan im Team ansehen“.
- Über dem Feld stehen einsatzfähige Spieler, erwartete Punkte und Konto, jeweils mit dem Wert von heute.
- Darunter steht, was der letzte Klick verändert hat: Zahlen, wer in die Startelf kommt und wer herausfällt.
- „Heute“ zeigt den Kader ohne Auswahl. Die Auswahl bleibt gespeichert und ändert nichts in Kickbase.

## Tipps und Häkchen auf allen Geräten (`index.html`, `sync`; `kader.js`, `mergeState`)
Eigene Tipps und Häkchen bleiben im Browser gespeichert. Auf Geräten mit GitHub-Schlüssel werden sie zusätzlich abgeglichen: beim Öffnen, beim Zurückkehren zur Seite und kurz nach jeder Änderung.
- Sie liegen in `settings.json` im Zweig `einstellungen` des privaten Repos `kickbase-uploads`. `inbox.py clear` leert nur `main`, dort würden sie gelöscht.
- Änderungen von zwei Geräten werden zusammengeführt. Bei demselben Häkchen gilt die letzte Änderung.
- Häkchen für Spieler und Gebote, die nach einem neuen Upload fehlen, verschwinden von selbst.

## Gebot gewonnen oder nicht, Spieler verkauft, ohne neuen Upload (`kader.js`, `tellResults`)
Bei jedem laufenden oder abgelaufenen Gebot stehen die Knöpfe „Gewonnen“ und „Nicht bekommen“. Für Gebote, die kein Upload gezeigt hat, stehen sie unter „Kaufen“ beim Spieler („Schon geboten? Ergebnis eintragen“).
- Gewonnen: Der Spieler kommt in den Kader, der Betrag geht vom Konto ab. Nicht bekommen: Der Spieler fällt vom erfassten Markt weg, das Geld ist wieder frei. Beides lässt sich rückgängig machen.
- Verkauft: Unter „Verkaufen oder halten“ steht bei jedem Spieler „Schon verkauft? Eintragen“. Er geht aus dem Kader, der Betrag (vorgeschlagen ist der Marktwert) kommt aufs Konto.
- Das gilt bis zum nächsten Upload. Zeigt er Kader, Markt, Konto oder Gebote, zählt dafür wieder der Upload (`seen` pro Liga in `data/market.json`, geschrieben von `inbox.py`).
- Die Bietpreise lernen dauerhaft aus den eingetragenen Ergebnissen.
- Die Ergebnisse liegen wie Tipps und Häkchen nur im Browser und im privaten Repo. Spieltag-Alarm und Trefferquote laufen in der Cloud und kennen nur die Uploads.

## Plan bis zum Spieltag (`kader.js`, `matchdayPlan`)
Ziel ist beides zugleich: 11 einsatzfähige Spieler in einer erlaubten Formation und ein Konto von mindestens 0 €.
- Einsatzfähig heißt: nicht verletzt, gesperrt oder ausgeschlossen, und die Startelf-Chance ist nicht „unwahrscheinlich“.
- Der Plan sagt, welche Gebote du behältst oder zurückziehst, wen du zusätzlich kaufst und wen du verkaufst (höchstens 4).
- Würde der Kader über die erlaubte Spieleranzahl wachsen, nennt der Plan Spieler zum Aussortieren, die ohnehin nicht spielen. Ist der Kauf erst nach einem Verkauf erlaubt, steht der Verkauf zuerst.
- Reihenfolge: wenigste Lücken, dann möglichst viele deiner Gebote behalten, dann meiste Punkte, dann meistes Geld.
- Kaufempfehlungen, die eine Lücke schließen, bekommen +25. Der Verkaufsvorschlag unter „Konto“ verkauft niemanden aus einer vollen Elf, solange es anders geht.

## Wann verkaufen? (`kader.js`, `sellTimes`)
Kickbase zahlt genau den Marktwert, deshalb lohnt Warten, solange er steigt.
- **Jetzt verkaufen:** Verkäufe aus dem Plan, deren Marktwert fällt oder stillsteht, und Bankspieler mit fallendem Marktwert.
- **Noch halten:** Verkäufe aus dem Plan, deren Marktwert steigt. Bester Zeitpunkt ist der Abend vor dem ersten Spiel nach 22 Uhr, weil danach kein Update mehr kommt.
- Der Anpfiff kommt aus dem Spielplan (`phase.kickoff` in `data/signals.json`). Wie lange ein Anstieg anhält, sagt die Seite nicht voraus.

## Kaufempfehlungen (`kader.js`, `buyPicks`)
Jede Liga zeigt immer die 5 sinnvollsten Spieler ihres erfassten Transfermarkts. Der Score ist die Summe aus:
- Markt-Score: Marktwerttrend, Status, News, Creator, eigene Tipps
- Startelf: 0,3 Punkte je erwartetem Punkt, um den der Spieler deine beste Elf verstärkt, höchstens 30
- Preis-Leistung: erwartete Punkte gegen das Übliche für diesen Marktwert, ±20
- Gegner: Stärke der übernächsten 2 Gegner (deren Punkte pro Spiel) und Heimvorteil, ±15. Der nächste steckt schon in den erwarteten Punkten
- Mitmanager: Abzug in Höhe des Overpays in Prozent, höchstens −20, weil Kickbase beim Verkauf nur den Marktwert zahlt
- −10, wenn das Gebot über deinem freien Geld liegt (Kontostand − Gebote)

„Ganzer Markt“ zeigt alle bewerteten Spieler mit Filter nach Position und Preis (`filterMarket`). Die Auswahl gilt auch beim Wechsel der Liga.

Nicht dabei sind Verletzte, Gesperrte, Spieler ohne Einsatzchance und Spieler, auf die du schon bietest. Die Gewichte sind geschätzt.

## Tauschen (`kader.js`, `swapPicks`)
Schlägt vor, wen du kaufst und wer dafür geht. Der Plan bis zum Spieltag ist eingerechnet.
- **Auslöser:** Der Neue bringt der Startelf mindestens 10 erwartete Punkte oder schließt eine Lücke, oder er wird empfohlen: mehr Kauf- als Verkaufstipps von YouTubern und eigenen Tipps. „Erwähnt“ reicht nicht.
- **Wer geht:** wer die Startelf am wenigsten Punkte kostet, bei Gleichstand der mit dem schlechteren Markt-Score. Zwei gehen nur, wenn der Erlös von einem nicht reicht.
- **Nie:** BIGBOYS abgeben, eine neue Lücke reißen oder das Konto unter 0 bringen.
- Gezeigt werden die 3 besten Tausche und immer alle empfohlenen Spieler. Jeder Tausch gilt für sich allein.

## Trading (`kader.js`, `tradePicks`)
Hier geht es nur um Marktwertgewinn bis zum Spieltag: einen Spieler, der laut Plan ohnehin geht, früher verkaufen und dafür einen halten, der schneller steigt.
- Gewinn = halber bisheriger Anstieg des Neuen bis zum letzten Update vor dem Anpfiff − Overpay − voller Anstieg, den der Alte noch gebracht hätte. Das erste Update zählt nicht mit, weil das Gebot erst gewonnen sein muss.
- Gezeigt werden höchstens 3 Vorschläge ab 250.000 €. Ist Platz und Geld da, muss niemand gehen. Kader- und 33-%-Grenze gelten auch hier.
- Nicht dabei: Angebote von Mitmanagern, nur geschätzte Trends (Pfeil), Bigboys als Abgang, Spieler, die schon unter „Tauschen“ stehen, und alles, wenn weniger als 2 volle Tage bis zum letzten Update bleiben.
- Die Hälfte ist vorsichtig geschätzt: Vom 21. bis 29.12.2026 hielten Anstiege in den erfassten Daten meist zu 70 bis 100 % an. Das waren wenige Spieler und nur Winterpause.

## Bietpreis (`score.js`, `bidPrice`)
Jede Kaufempfehlung bekommt in jeder Liga einen Bietpreis:
- Marktwert + Grundaufschlag: 1 %, wenn Kickbase verkauft, 8 %, wenn ein Mitmanager verkauft (`seller`); bei fallendem Marktwert nur 0 % bzw. 5 %
- + die Hälfte des erwarteten Marktwertgewinns der nächsten 3 Tage
- + 2 % je Creator-Kauftipp oder eigenem Tipp, höchstens 4 %
- insgesamt höchstens 15 % (Mitmanager: 25 %), nie unter dem geforderten Preis, auf volle 1.000 € aufgerundet

**BIGBOYS** (`isBigboy`): sehr beliebt und sehr punktstark. Beliebtheit misst der Marktwert, Leistung die Ø-Punkte:
- ab 40 Mio Marktwert und Ø 120, oder ab 30 Mio und Ø 150
- Olise, Kimmich, Kane und Díaz zählen immer (`BIGBOY_NAMES`)
- Grundaufschlag 10 % (Mitmanager: 15 %), bei fallendem Marktwert 8 % (12 %), höchstens 25 % (35 %)
- +15 im Score, und vom Mitmanager-Overpay zählen höchstens 8 als Abzug
- eigene BIGBOYS bleiben immer auf „Halten“; Plan und Budget-Rechner verkaufen sie nur, wenn das Minus sonst nicht wegzubekommen ist

Woher der Anstieg pro Tag kommt, in dieser Reihenfolge: frühere Tagesstände der Liga, „Seit gestern“, Marktwerte desselben Spielers aus
deinen anderen Ligen (sie sind überall gleich, übernommen wird nur der Verlauf), sonst der Pfeil in der Liste (`arrow`). Zum Pfeil nach oben
wird die Höhe geschätzt: mittlerer Anstieg der 5 ähnlich teuersten Spieler, die gerade steigen.

Die Prozentsätze sind geschätzt. Dazu kommt, was die Seite aus deinen Geboten lernt (`bidResults`, `learnPremium`):
- `inbox.py` merkt sich jedes Gebot pro Liga in `bid_log`. Gewonnen heißt: Der Spieler steht im ersten Kader nach dem Ablauf. Zurückgezogene Gebote zählen nicht, wenn der Upload das zeigt.
- Ab 8 Ergebnissen in einer Liga sucht die Seite den Aufschlag, ab dem du dort meistens gewonnen hast. Bietpreise bei Kickbase gehen dann nicht mehr darunter. Ligen lernen getrennt.
- Bigboys und Mitmanager haben eigene Regeln und zählen nicht mit. Gesenkt wird ein Bietpreis dadurch nie.

## Bietgrenzen (`kader.js`, `bidRoom`, `bidBlock`)
Ein Kauf lässt sich nicht anhaken, sobald eine der beiden Grenzen greift. Jede gilt für sich allein.
- **33-%-Grenze:** Konto minus offene Gebote, angehakte Käufe und das neue Gebot darf höchstens 33 % des Mannschaftswerts im Minus sein. Mannschaftswert = Summe der Marktwerte der eigenen Spieler ohne angehakte Verkäufe.
- **Spieleranzahl:** Spieler im Kader, offene Gebote und angehakte Käufe zählen zusammen. Erlaubt sind 16 (`SQUAD_LIMIT`). Weicht eine Liga ab, steht ihr Wert als `squad_limit` bei der Liga in `data/market.json` (Sunday League: 20).
- Die Kaufempfehlungen bleiben sichtbar und nennen den Grund. Wer Verkäufe anhakt, sieht sofort, was danach möglich ist.
- Fehlt Kader oder Kontostand, sperrt die betroffene Grenze nicht, die Seite sagt dann, dass sie nicht prüfen kann.
- In Kickbase selbst kann die Seite kein Gebot verhindern.

## Kaufpreis und Gewinn (`score.js`, `paidFor`)
Der Kaufpreis kommt aus der Kader-Ansicht „Marktwert“ (Marktwert minus Gewinn) oder aus dem gewonnenen Gebot. Sonst bleibt er unbekannt.

## Angebote von Mitmanagern (`score.js`, `realMv`)
Die Marktliste zeigt bei Mitmanagern den geforderten Preis. Der bleibt stehen, auch wenn der Marktwert steigt. Er zählt deshalb nie als Marktwert, weder für Trend noch für Kurve.
Den echten Marktwert nimmt die Seite aus anderen Aufnahmen der letzten 3 Tage. Gibt es keine, rechnet sie mit dem geforderten Preis und dem Pfeil. Genauer wird es, wenn du beim Aufnehmen die Spielerseite öffnest.

## Marktwert-Kurve (`score.js`, `mvCurve`)
Ab drei Tagesständen zeigt jeder Spieler unter „Kaufen“ und „Verkaufen oder halten“ den Verlauf aller bekannten Tage, auch aus deinen anderen Ligen.
Die Linie nutzt immer die volle Höhe, entscheidend ist die Prozentzahl daneben. „Anstieg lässt nach“ heißt: Der letzte Tag brachte weniger als halb so viel wie die Tage davor im Schnitt.

## Aufstellung und Budget-Rechner (`kader.js`)
- **Erwartete Punkte** = Ø-Punkte × Status × Startelf-Chance × News × nächster Gegner (0,8 bis 1,2, aus dessen Punkten pro Spiel und Heimvorteil).
- **Verein von Marktspielern:** Kickbase zeigt ihn auf dem Transfermarkt nicht. Er wird aus deinen anderen Ständen ergänzt, wenn der Name nur bei einem Verein vorkommt und der Marktwert passt (`teamOf` in `score.js`). Sonst bleibt der Gegner neutral.
- **Aufstellung:** Aus 3-4-3, 3-5-2, 4-2-4, 4-3-3, 4-4-2, 4-5-1, 5-3-2 und 5-4-1 gewinnt die Formation mit den meisten erwarteten Punkten.
- **Budget-Rechner:**
  - Saldo = Kontostand − angehakte Gebote.
  - Ist der Saldo negativ, sucht der Rechner bis zu 4 Verkäufe zum Marktwert.
  - Gewählt wird die Kombination mit dem kleinsten Verlust an Startelf-Punkten, bei Gleichstand die mit dem kleinsten Überschuss.

## Kanal-Wächter (neue YouTube-Videos)
- Kanäle stehen in `channels.txt`, ein Link pro Zeile. Ein neuer Kanal wird beim ersten Lauf nur eingelesen, seine alten Videos werden nicht gemeldet.
- Um 12, 17 und 21 Uhr läuft eine Aufgabe in der Claude-Cloud (Auftrag: `cloud/waechter.md`):
  1. `watch.py --store` liest die neuen Uploads aus `data/creator_videos.json` und sortiert Shorts, Videos unter 3 Minuten, Premieren, Trailer und Videos ohne Fußball-Thema aus.
  2. Claude bewertet die übrigen Videos inhaltlich und meldet relevante als GitHub-Issue.
  3. Danach wird der Stand in `data/seen.json` gespeichert.
- Der PC muss dafür nicht an sein. Die frühere Aufgabe in der Claude-App ist pausiert.

## Trefferquote (`bilanz.js` → `data/bilanz.json`)
Das Daten-Update merkt sich zu jedem Tagesstand die Empfehlungen jeder Liga und vergleicht sie später mit den Marktwerten (bis zu 7 Tage danach).
- **Treffer** heißt: Der Spieler stieg stärker als ein mittlerer Spieler in derselben Zeit. Im Winter steigt fast alles, „gestiegen“ allein sagt wenig.
- Geprüft werden kann nur, wessen Marktwert später noch einmal in einer Aufnahme zu sehen war. Derselbe Spieler zählt höchstens einmal in 7 Tagen.
- Bei Creatorn zählen die geprüften Tipps ab dem Marktwert am Tag des Videos.
- Die Kaufempfehlungen vom 21. bis 25.12.2026 stammen aus dem Git-Verlauf, berechnet mit den Regeln und Daten von damals.

## Spieltag-Alarm aufs Handy (`alarm.js`)
Der Video-Wächter prüft bei jedem Lauf, ob vor dem nächsten Anpfiff noch eine Liga im Minus ist oder die Startelf Lücken hat, und schickt dann eine Push-Nachricht.
- Ab 3 Tagen vorher einmal täglich um 17 Uhr, in den letzten 30 Stunden bei jedem Lauf (12, 17 und 21 Uhr deutscher Zeit). Am letzten Abend erinnert er an den Verkauf nach 22 Uhr.
- Ist alles bereit, kommt nichts. Der Alarm kennt nur deinen letzten Upload.

## Upload-Erinnerung aufs Handy (`alarm.js upload`)
Die stündliche Auswertung prüft im Lauf nach 23 Uhr deutscher Zeit, ob in einer Liga die Marktwerte von 22 Uhr noch fehlen, und schickt dann eine Push-Nachricht. Höchstens einmal am Tag.

## Lokal ansehen und testen
```
python -m http.server 8000      # dann http://127.0.0.1:8000
python test_update.py && python test_watch.py && python test_inbox.py && node test_score.js && node test_kader.js && node test_alarm.js && node test_bilanz.js
```

Cloud-Test vom Tablet: OK

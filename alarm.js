// Spieltag-Alarm: node alarm.js  -> Text für die Push-Nachricht, oder nichts, wenn gerade kein Alarm nötig ist.
// Upload-Erinnerung: node alarm.js upload, läuft in der stündlichen Auswertung mit (cloud/auswerten.md).
// Läuft im Video-Wächter mit (cloud/waechter.md, 12, 17 und 21 Uhr deutscher Zeit).
const { scorePlayers } = require("./score.js");
const { leagueStatus, kickoffOf, berlinTime, dataAge } = require("./kader.js");
const HOUR = 36e5;

// Ab 3 Tagen vor dem Anpfiff einmal am Tag (17-Uhr-Lauf), in den letzten 30 Stunden bei jedem Lauf
function alarmText(market, signals, now = Date.now()) {
  const kickoff = Date.parse(kickoffOf(signals) || ""), left = kickoff - now, hour = +berlinTime(now).slice(11, 13);
  if (!(left > 0 && left <= 72 * HOUR) || (left > 30 * HOUR && (hour < 16 || hour > 19))) return "";
  const minus = [], open = [], unknown = [];
  let evening = false;
  for (const [name, league] of Object.entries(market.leagues)) {
    const s = leagueStatus(scorePlayers(league, signals, [], now, market.leagues), league, signals, now);
    if (s.budget < 0) minus.push(`${name} (${(s.budget / 1e6).toFixed(1).replace(".", ",").replace("-", "−")} Mio)`);
    if (s.gaps) open.push(`${name} (${11 - s.gaps} von 11)`);
    if (s.budget == null || s.gaps == null) unknown.push(name);
    if (s.times && s.times.wait.length && s.times.last > now && s.times.last - now < 4 * HOUR) evening = true;
  }
  if (!minus.length && !open.length && !unknown.length) return "";
  const t = berlinTime(kickoff), day = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(t.slice(0, 10) + "T12:00:00Z").getUTCDay()];
  return [`Kickbase: Anpfiff ${day} ${t.slice(8, 10)}.${t.slice(5, 7)}. um ${t.slice(11, 16)} Uhr deutscher Zeit.`,
    minus.length && `Im Minus: ${minus.join(", ")}.`, open.length && `Startelf nicht voll: ${open.join(", ")}.`,
    unknown.length && `Stand unbekannt: ${unknown.join(", ")}.`, evening && "Heute nach 22 Uhr verkaufen, danach steigt kein Marktwert mehr.",
    "Schon erledigt? Dann lade neu hoch."].filter(Boolean).join(" ");
}

// Einmal am Tag im Lauf nach 23 Uhr deutscher Zeit: Die neuen Marktwerte sind seit einer Stunde da, aber noch nicht hochgeladen
function uploadText(market, now = Date.now()) {
  if (berlinTime(now).slice(11, 13) !== "23") return "";
  const old = Object.entries(market.leagues).filter(([, l]) => !l.snapshots.length || dataAge(l.snapshots.at(-1).date, now)).map(([name]) => name);
  return old.length ? `Kickbase: Neue Marktwerte sind da. Lade noch hoch: ${old.join(", ")}.` : "";
}

if (require.main === module) {
  const read = (f) => JSON.parse(require("node:fs").readFileSync(`${__dirname}/data/${f}`, "utf8"));
  const text = process.argv[2] === "upload" ? uploadText(read("market.json")) : alarmText(read("market.json"), read("signals.json"));
  if (text) console.log(text);
}
module.exports = { alarmText, uploadText };

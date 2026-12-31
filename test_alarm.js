// Selbsttest für alarm.js: node test_alarm.js
const assert = require("node:assert");
const { alarmText, uploadText } = require("./alarm.js"), { berlinMs } = require("./kader.js");
const P = (name, pos, mv, delta = 1e5) => ({ name, pos, mv: mv * 1e6, avg: 50, own: true, status: "fit", start: "sicher", delta });
const eleven = [P("T", "TW", 5), ...[1, 2, 3, 4].map((i) => P("A" + i, "ABW", i)), ...[1, 2, 3, 4].map((i) => P("M" + i, "MF", i)), P("S1", "ANG", 9), P("S2", "ANG", 8), P("S3", "ANG", 7)];
const L = (budget, players = eleven) => ({ snapshots: [{ date: "2027-01-05", ...(budget == null ? {} : { budget }), players }], bids: [] });
const sig = { phase: { type: "pause", pause: "winterpause", kickoff: "2027-01-08T19:30:00+00:00", next_matchday: 15 } };
const at = (iso, leagues) => alarmText({ leagues }, sig, berlinMs(iso));
const bad = { Eins: L(-2.5e6), Zwei: L(1e6, eleven.slice(1)), Drei: L(1e6) };

assert.strictEqual(at("2027-01-05T17:12:00", bad), "");                 // noch mehr als 3 Tage
assert.strictEqual(at("2027-01-06T12:12:00", bad), "");                 // früh nur einmal am Tag
const text = at("2027-01-06T17:12:00", bad);
assert.ok(text.includes("Fr 08.01. um 20:30 Uhr deutscher Zeit") && text.includes("Im Minus: Eins (−2,5 Mio).") && text.includes("Startelf nicht voll: Zwei (10 von 11).") && !text.includes("Drei"), text);
assert.ok(!text.includes("Heute nach 22 Uhr"));
assert.ok(at("2027-01-07T21:12:00", bad).includes("Heute nach 22 Uhr"));  // letzter Abend: jetzt verkaufen
assert.ok(at("2027-01-08T12:12:00", bad) && !at("2027-01-08T12:12:00", bad).includes("Heute nach 22 Uhr"));
assert.strictEqual(at("2027-01-08T20:31:00", bad), "");                 // Anpfiff vorbei
assert.strictEqual(at("2027-01-08T17:12:00", { Drei: L(1e6) }), "");    // alles bereit: kein Alarm
assert.ok(at("2027-01-08T17:12:00", { Drei: L(null) }).includes("Stand unbekannt: Drei"));
assert.strictEqual(alarmText({ leagues: bad }, {}, 0), "");             // kein Spielplan
// Upload-Erinnerung: nur im Lauf nach 23 Uhr und nur für Ligen ohne die neuen Marktwerte
const day = (date) => ({ snapshots: [{ date, players: [] }] }), up = (iso, leagues) => uploadText({ leagues }, berlinMs(iso));
assert.ok(up("2026-12-30T23:10:00", { Alt: day("2026-12-29"), Neu: day("2026-12-30"), Leer: { snapshots: [] } }).endsWith("Lade noch hoch: Alt, Leer."));
assert.strictEqual(up("2026-12-30T22:10:00", { Alt: day("2026-12-29") }), "");
assert.strictEqual(up("2026-12-30T23:10:00", { Neu: day("2026-12-30") }), "");
console.log("ok");

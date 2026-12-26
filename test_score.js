// Selbsttest für score.js: node test_score.js
const assert = require("node:assert");
const { scorePlayers } = require("./score.js");

const market = { snapshots: [
  { date: "2026-12-18", players: [{ name: "A", mv: 10e6 }, { name: "B", mv: 5e6, own: true }] },
  { date: "2026-12-21", players: [
    { name: "A", mv: 10.6e6, status: "fit" },                         // +6 % in 3 Tagen
    { name: "B", mv: 4.9e6, own: true, status: "verletzt" },
    { name: "C", mv: 2e6, delta: 40000 },                             // neu, nur Tages-Delta
  ] },
] };
const signals = {
  phase: { type: "pause", pause: "winterpause", days_to_restart: 3 },
  players: { A: { creators: [{ kind: "buy", source: "YT", title: "A kaufen!", url: "u" }] } },
};
const tips = [{ name: "C", kind: "sell", source: "TikTok", date: "2026-12-20" }, { name: "C", kind: "buy", source: "alt", date: "2026-11-01" }];
const r = Object.fromEntries(scorePlayers(market, signals, tips, Date.parse("2026-12-21")).map((p) => [p.name, p]));

assert.strictEqual(r.A.rec, null);                                      // Auswahl macht buyPicks (test_kader.js)
assert.deepStrictEqual(r.A.signals.map((s) => s.pts), [24, 15, 10]);   // Trend 2 %/T * 12, Creator (Winterpause 15), Neustart naht

// Winterpause weit vor Neustart: kein Abzug, Creator-Kauf zählt 15; Länderspielpause weiter -6 und Creator 10
const at = (phase) => Object.fromEntries(scorePlayers(market, { ...signals, phase }, [], Date.parse("2026-12-21")).map((p) => [p.name, p]));
const w = at({ type: "pause", pause: "winterpause", days_to_restart: 18 }).A;
assert.deepStrictEqual(w.signals.map((s) => s.pts), [24, 15]);
assert.strictEqual(w.signals[1].label, "Creator: Kauf, Winterpause (1)");
assert.deepStrictEqual(at({ type: "pause", pause: "lsp", days_to_restart: 12 }).A.signals.map((s) => s.pts), [24, 10, -6]);
assert.strictEqual(r.B.rec, "Verkaufen");
// Empfohlen ist nur, wer mehr Kauf- als Verkaufstipps hat
assert.deepStrictEqual([r.A.tippedBy.map((t) => t.source), r.C.tippedBy], [["YT"], []]);
// BIGBOYS bleiben im Kader, auch mit demselben schlechten Score
const kept = scorePlayers({ snapshots: [{ date: "2026-12-21", players: [{ name: "Kane", mv: 45e6, own: true, status: "verletzt" }] }] }, {}, [], Date.parse("2026-12-21"))[0];
assert.ok(kept.score <= -10 && kept.rec === "Halten", kept.score);
assert.ok(r.B.signals.some((s) => s.label === "Status: verletzt"));
assert.deepStrictEqual(r.C.signals.map((s) => s.label), ["MW heute +2,0 %", "Tipp: Verkauf (1)", "Neustart in 3 T"]); // alter Tipp ignoriert
assert.strictEqual(r.C.score, 19);                                      // 24 - 15 + 10
// Bietpreis: an jedem Marktspieler, nicht am eigenen Kader
const { bidPrice } = require("./score.js");
for (const p of Object.values(r)) assert.strictEqual(!!p.bid, !p.own, p.name);
assert.strictEqual(r.A.bid.amount, 11236000);                           // 10,6 Mio + 1 % + 3 % (2 %/T) + 2 % Creator
assert.strictEqual(bidPrice({ mv: 1000500 }, null, 0).amount, 1011000);  // Trend unbekannt: 1 %, auf 1.000 aufgerundet
assert.strictEqual(bidPrice({ mv: 1e6 }, -3, 0).amount, 1000000);        // fallender Wert: nur der Marktwert
assert.strictEqual(bidPrice({ mv: 1e6 }, 20, 5).amount, 1150000);        // Deckel 15 %
assert.strictEqual(bidPrice({ mv: 1e6, price: 1500000 }, 0, 0).amount, 1500000); // nie unter dem geforderten Preis
// Mitmanager: höherer Grundaufschlag und Deckel als bei Kickbase; unbekannter Anbieter wird genannt
const from = (seller, daily = 0, tips = 0, extra = {}) => bidPrice({ mv: 1e6, seller, ...extra }, daily, tips);
assert.strictEqual(from("kickbase").amount, 1010000); assert.strictEqual(from("manager").amount, 1080000);
assert.strictEqual(from("manager", 2, 1).amount, 1130000);               // 8 + 3 + 2 %
assert.strictEqual(from("manager", 20, 5).amount, 1250000);              // Deckel 25 %
assert.strictEqual(from("manager", -1).amount, 1050000);                 // fallend: 5 %
const rising = [0.2, 1, 3, 6].map((d) => from("kickbase", d).amount);     // je steiler, desto höher das Gebot
assert.deepStrictEqual(rising, [1013000, 1025000, 1055000, 1100000]);
assert.strictEqual(from("manager", 0, 0, { price: 1400000 }).amount, 1400000);
assert.ok(from("manager").why.includes("Mitmanager verkauft") && from(undefined).why.includes("noch nicht erfasst"));
// Trend aus einer anderen Liga (gleicher Name UND Verein), aus "Seit gestern" dort, oder geschätzt aus dem Pfeil
const X = { snapshots: [{ date: "2026-12-21", players: [{ name: "K", team: "FCB", mv: 1.1e6 }, { name: "K", team: "S04", mv: 1.1e6 },
  { name: "G", team: "RBL", mv: 1.02e6 }, { name: "Auf", team: "HSV", mv: 1e6, arrow: "up" }, { name: "Ab", team: "HSV", mv: 1e6, arrow: "down" }] }] };
const Y = { snapshots: [{ date: "2026-12-19", players: [{ name: "K", team: "FCB", mv: 1e6 }] }, { date: "2026-12-21", players: [{ name: "G", team: "RBL", mv: 1.02e6, delta: 20000, own: true }] }] };
const t = scorePlayers(X, {}, [], Date.parse("2026-12-21"), { X, Y });
const labels = t.map((p) => p.signals.map((s) => s.label).join());
assert.deepStrictEqual(labels, ["MW +10,0 % (2 T)", "", "MW +2,0 % (1 T)", "MW steigt ↗ (ca. +5,0 %/T)", "MW fällt ↘"]);
assert.deepStrictEqual([t[3], t[1], t[4]].map((p) => p.bid.pct.toFixed(1)), ["8.5", "1.0", "0.0"]);  // steigt, unbekannt, fällt
assert.ok(t[3].bid.why.includes("geschätzt"));
assert.ok(!t.some((p) => p.own));                                        // aus der anderen Liga kommt nur der Verlauf, kein Spieler
// Verein eines Marktspielers: nur bei genau einem bekannten Verein und passendem Marktwert ergänzen
{
  const known = { snapshots: [{ date: "2026-12-20", players: [{ name: "Ein", team: "FCB", mv: 1e6 }, { name: "Zwei", team: "SGE", mv: 1e6 }, { name: "Zwei", team: "SCP", mv: 1e6 }, { name: "Vetter", team: "KOE", mv: 9e6 }] }] };
  const here = { snapshots: [{ date: "2026-12-21", players: ["Ein", "Zwei", "Vetter", "Neu"].map((name) => ({ name, mv: 1.1e6 })) }] };
  const got = scorePlayers(here, {}, [], Date.parse("2026-12-21"), { here, known });
  assert.deepStrictEqual(got.map((p) => p.team), ["FCB", undefined, undefined, undefined]);
  assert.deepStrictEqual(got.map((p) => p.signals.length), [1, 0, 0, 0]);  // nur beim sicheren zählt auch der Verlauf
}
// Aus Geboten lernen: Ausgang, Grenze, Kaufpreis
{
  const { bidResults, learnPremium, mvHistory, clubsByName, scorePlayers } = require("./score.js");
  const own = (name, extra) => ({ name, team: "FCB", mv: 1e6, own: true, ...extra }), mk = (name) => ({ name, team: "FCB", mv: 1e6, own: false });
  const day = (date, ...players) => ({ date, players: [...players, mk("X1"), mk("X2"), mk("X3")] });
  const b = (name, pct, expires_at, extra) => ({ name, amount: 1e6 * (1 + pct / 100), expires_at, date: "2026-12-20", ...extra });
  const lg = { bids: [], snapshots: [day("2026-12-20", own("Alt", { paid: 8e5 }), mk("Neu"), mk("Spaet"), mk("Offen"), mk("Weg")), day("2026-12-21", own("Alt"), own("Neu"), mk("Weg")), day("2026-12-22", own("Alt"), own("Neu"), own("Spaet"))],
    bid_log: [b("Neu", 5, "2026-12-21T23:30:00"), b("Spaet", 6, "2026-12-22T21:30:00"), b("Weg", 0, "2026-12-21T12:00:00"), b("Offen", 1, "2026-12-23T23:00:00"), b("X1", 0, "2026-12-21T12:00:00", { withdrawn: true }), b("Neu", 3, "2026-12-21T12:00:00", { withdrawn: true })] };
  const h = mvHistory({ lg }), res = bidResults(lg, h, clubsByName(h));
  assert.deepStrictEqual(res.map((r) => [r.name, r.won, Math.round(r.pct)]), [["Neu", true, 5], ["Spaet", true, 6], ["Weg", false, 0], ["Offen", null, 1], ["Neu", true, 3]]);
  const squad = scorePlayers(lg, {}, [], Date.parse("2026-12-23"), { lg }).filter((p) => p.own);
  assert.deepStrictEqual(squad.map((p) => [p.name, p.paid]), [["Alt", 8e5], ["Neu", 1.03e6], ["Spaet", 1.06e6]]);
  const r = (pct, won, extra) => ({ name: "N", mv: 1e6, pct, won, ...extra }), low = [r(-1, false), r(0, false), r(0, false), r(1, false)];
  assert.deepStrictEqual(learnPremium([...low, r(4, true), r(6, true), r(9, true)]), { n: 7, won: 3, from: null });      // zu wenige
  assert.strictEqual(learnPremium([...low, r(4, true), r(6, true), r(9, true), r(27, false)]).from, 4);                 // ein Ausreißer verschiebt die Grenze nicht
  assert.strictEqual(learnPremium([...low, r(4, true), r(6, true), r(9, true), r(2, true, { seller: "manager" }), r(2, true, { big: true }), r(2, null)]).n, 7);
  assert.deepStrictEqual([bidPrice({ mv: 1e6 }, null, 0, false, 4).amount, bidPrice({ mv: 1e6 }, 10, 0, false, 4).amount, bidPrice({ mv: 1e6, seller: "manager" }, 0, 0, false, 10).amount, bidPrice({ mv: 1e6 }, 0, 0, false, 30).amount],
    [1040000, 1150000, 1080000, 1150000]);  // hebt an, senkt nie, nicht bei Mitmanagern, Deckel gilt
}
// Mitmanager: Der Betrag in der Liste ist der geforderte Preis und bleibt stehen. Er zählt nie als Marktwert.
{
  const { scorePlayers } = require("./score.js");
  const mm = (extra) => ({ name: "Mo", team: "B04", seller: "manager", arrow: "up", mv: 100e5, own: false, ...extra }), kb = (mv, d) => ({ name: "Mo", team: "B04", mv, own: false, ...d });
  const lg = (...days) => ({ snapshots: days.map((players, i) => ({ date: `2026-12-2${i + 1}`, players })), bids: [] });
  const one = (a, ...others) => scorePlayers(a, {}, [], Date.parse("2026-12-24"), Object.fromEntries([a, ...others].map((l, i) => [i, l]))).find((p) => p.name === "Mo");
  const alone = one(lg([mm()], [mm()], [mm()], [mm()]));
  assert.ok(alone.daily == null && alone.curve == null && alone.signals.some((x) => x.label.startsWith("MW steigt ↗")), JSON.stringify(alone));
  const known = one(lg([mm()], [mm()], [mm()], [mm()]), lg([kb(100e5)], [kb(102e5)], [kb(104e5)], [kb(106e5)]));
  assert.deepStrictEqual([known.mv, known.price, known.curve.points.length], [106e5, 100e5, 4]);
  assert.ok(known.daily > 1.9 && known.bid.amount > 106e5 * 1.08);
  assert.strictEqual(one(lg([mm()], [mm({ team: undefined })])).team, "B04");  // der Verein bleibt bekannt
  assert.strictEqual(one(lg([mm()], [mm({ team: undefined, mv: 5e5 })])).team, undefined);  // Namensvetter
  assert.strictEqual(one(lg([mm()], [mm({ mv: 103e5, price: 120e5 })])).mv, 103e5);  // Spielerseite gesehen: echter Marktwert
}
// Marktwert-Kurve: sortiert, ab drei Tagen, erkennt einen nachlassenden Anstieg (auch mit fehlenden Tagen)
{
  const { mvCurve } = require("./score.js");
  assert.strictEqual(mvCurve({ "2026-12-20": 1, "2026-12-21": 2 }), null);
  assert.deepStrictEqual(mvCurve({ "2026-12-22": 121, "2026-12-20": 100, "2026-12-21": 110 }), { points: [["2026-12-20", 100], ["2026-12-21", 110], ["2026-12-22", 121]], slowing: false });
  assert.strictEqual(mvCurve({ "2026-12-20": 100, "2026-12-21": 110, "2026-12-22": 112 }).slowing, true);
  assert.strictEqual(mvCurve({ "2026-12-20": 100, "2026-12-21": 110, "2026-12-24": 143 }).slowing, false);
  assert.strictEqual(mvCurve({ "2026-12-20": 100, "2026-12-21": 90, "2026-12-22": 80 }).slowing, false);
}
// BIGBOYS: beliebt (Marktwert) UND punktstark (Ø), genannte Namen immer; deutlich höherer Aufschlag
const { isBigboy } = require("./score.js");
const big = (mv, avg, name = "X") => isBigboy({ name, mv: mv * 1e6, avg });
assert.deepStrictEqual([big(45, 155), big(36.5, 168), big(53, undefined), big(20, 90, "Kane")], [true, true, true, true]);
assert.deepStrictEqual([big(36, 109), big(33.9, 141), big(9.6, 160), big(42, 80), big(33, undefined)], [false, false, false, false, false]);
const bb = (seller, daily = 0, tips = 0) => bidPrice({ name: "Kane", mv: 50e6, seller }, daily, tips).amount / 50e6;
assert.deepStrictEqual([bb("kickbase"), bb("manager"), bb("kickbase", -1), bb("kickbase", 2, 1), bb("manager", 20, 5)], [1.1, 1.15, 1.08, 1.15, 1.35]);
assert.deepStrictEqual(scorePlayers({ snapshots: [] }, {}, []), []);

// Viele Erwähnungen ersetzen keinen Kauftipp
{
  const creators = Array(8).fill({ kind: "mention", source: "x", title: "t", url: "" });
  const [p] = scorePlayers({ snapshots: [{ date: "2026-12-25", players: [{ name: "Viel", pos: "MF", mv: 5e6 }] }] }, { players: { Viel: { creators } } }, []);
  if (p.signals.find((x) => x.label.startsWith("Creator: erwähnt")).pts !== 6) throw new Error("Erwähnungen nicht begrenzt");
}
console.log("ok");
